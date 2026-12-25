import asyncio
import base64
import email.parser
import email.policy
import os
import quopri
from contextlib import suppress
from datetime import timedelta
from email.headerregistry import Address
from email.message import EmailMessage, MIMEPart
from smtplib import SMTPException, SMTPSenderRefused
from unittest import mock

import orjson
import time_machine
from aiosmtpd.smtp import SMTP
from asgiref.sync import sync_to_async
from django.conf import settings
from django.core import mail
from django.core.mail.backends.locmem import EmailBackend
from django.test import override_settings
from django.utils.timezone import now as timezone_now

from zerver.actions.realm_settings import do_deactivate_realm
from zerver.actions.streams import do_change_stream_group_based_setting, do_deactivate_stream
from zerver.actions.users import change_user_is_active, do_deactivate_user
from zerver.lib.email_mirror import (
    RateLimitedRealmMirror,
    create_missed_message_address,
    filter_footer,
    generate_missed_message_token,
    get_message_part_by_type,
    get_missed_message_token_from_address,
    is_forwarded,
    is_missed_message_address,
    log_error,
    process_message,
    process_missed_message,
    redact_email_address,
    silence_email_gateway_wildcards,
    strip_from_subject,
)
from zerver.lib.email_mirror_helpers import (
    ZulipEmailForwardError,
    decode_email_address,
    encode_email_address,
    get_channel_email_token,
    get_email_gateway_message_string_from_address,
)
from zerver.lib.email_mirror_server import (
    ZulipMessageHandler,
    parse_listen_address,
    send_to_postmaster,
)
from zerver.lib.markdown.from_html import convert_html_to_markdown
from zerver.lib.message import truncate_topic
from zerver.lib.send_email import FromAddress
from zerver.lib.streams import ensure_stream
from zerver.lib.test_classes import ZulipTestCase
from zerver.lib.test_helpers import most_recent_message, most_recent_usermessage
from zerver.models import Attachment, Realm, Recipient, Stream, UserProfile
from zerver.models.constants import MAX_TOPIC_NAME_LENGTH
from zerver.models.groups import NamedUserGroup, SystemGroups
from zerver.models.messages import Message
from zerver.models.realms import get_realm
from zerver.models.recipients import get_or_create_direct_message_group
from zerver.models.streams import StreamTopicsPolicyEnum, get_stream
from zerver.models.users import get_system_bot

logger_name = "zerver.lib.email_mirror"


class TestEncodeDecode(ZulipTestCase):
    def _assert_options(
        self,
        options: dict[str, bool],
        show_sender: bool = False,
        include_footer: bool = False,
        include_quotes: bool = False,
        prefer_text: bool = True,
    ) -> None:
        self.assertEqual(show_sender, ("show_sender" in options) and options["show_sender"])
        self.assertEqual(
            include_footer, ("include_footer" in options) and options["include_footer"]
        )
        self.assertEqual(
            include_quotes, ("include_quotes" in options) and options["include_quotes"]
        )
        self.assertEqual(prefer_text, options.get("prefer_text", True))

    def test_encode_decode(self) -> None:
        realm = get_realm("zulip")
        stream_name = "dev. help"
        stream = ensure_stream(realm, stream_name, acting_user=None)
        hamlet = self.example_user("hamlet")
        email_token = get_channel_email_token(stream, creator=hamlet, sender=hamlet)
        email_address = encode_email_address(stream.name, email_token)
        self.assertEqual(email_address, f"dev-help.{email_token}@testserver")

        # The default form of the email address (with an option - "include-footer"):
        token, options = decode_email_address(f"dev-help.{email_token}.include-footer@testserver")
        self._assert_options(options, include_footer=True)
        self.assertEqual(token, email_token)

        # Using + instead of . as the separator is also supported for backwards compatibility,
        # since that was the original form of addresses that we used:
        token, options = decode_email_address(f"dev-help+{email_token}+include-footer@testserver")
        self._assert_options(options, include_footer=True)
        self.assertEqual(token, email_token)

        token, options = decode_email_address(email_address)
        self._assert_options(options)
        self.assertEqual(token, email_token)

        # We also handle mixing + and . but it shouldn't be recommended to users.
        email_address_all_options = (
            "dev-help.{}+include-footer.show-sender+include-quotes@testserver"
        )
        email_address_all_options = email_address_all_options.format(email_token)
        token, options = decode_email_address(email_address_all_options)
        self._assert_options(options, show_sender=True, include_footer=True, include_quotes=True)
        self.assertEqual(token, email_token)

        email_address = email_address.replace("@testserver", "@zulip.org")
        email_address_all_options = email_address_all_options.replace("@testserver", "@zulip.org")
        with self.assertRaises(ZulipEmailForwardError):
            decode_email_address(email_address)

        with self.assertRaises(ZulipEmailForwardError):
            decode_email_address(email_address_all_options)

        with self.settings(EMAIL_GATEWAY_EXTRA_PATTERN_HACK="@zulip.org"):
            token, options = decode_email_address(email_address)
            self._assert_options(options)
            self.assertEqual(token, email_token)

            token, options = decode_email_address(email_address_all_options)
            self._assert_options(
                options, show_sender=True, include_footer=True, include_quotes=True
            )
            self.assertEqual(token, email_token)

        with self.assertRaises(ZulipEmailForwardError):
            decode_email_address("bogus")

    # Test stream name encoding changes introduced due to
    # https://github.com/zulip/zulip/issues/9840
    def test_encode_decode_nonlatin_alphabet_stream_name(self) -> None:
        realm = get_realm("zulip")
        stream_name = "Тестовы some ascii letters"
        stream = ensure_stream(realm, stream_name, acting_user=None)
        hamlet = self.example_user("hamlet")
        email_token = get_channel_email_token(stream, creator=hamlet, sender=hamlet)
        email_address = encode_email_address(stream.name, email_token)

        msg_string = get_email_gateway_message_string_from_address(email_address)
        parts = msg_string.split("+")
        # Stream name should be completely stripped to '', so msg_string
        # should only have the email_token in it.
        self.assert_length(parts, 1)

        # Correctly decode the resulting address that doesn't have the stream name:
        token, show_sender = decode_email_address(email_address)
        self.assertFalse(show_sender)
        self.assertEqual(token, email_token)

        asciiable_stream_name = "ąężć"
        stream = ensure_stream(realm, asciiable_stream_name, acting_user=None)
        email_token = get_channel_email_token(stream, creator=hamlet, sender=hamlet)
        email_address = encode_email_address(stream.name, email_token)
        self.assertTrue(email_address.startswith("aezc."))

    def test_decode_ignores_stream_name(self) -> None:
        stream = get_stream("Denmark", get_realm("zulip"))
        hamlet = self.example_user("hamlet")
        email_token = get_channel_email_token(stream, creator=hamlet, sender=hamlet)
        stream_to_address = encode_email_address(stream.name, email_token)
        stream_to_address = stream_to_address.replace("denmark", "Some_name")

        # get the email_token:
        token = decode_email_address(stream_to_address)[0]
        self.assertEqual(token, email_token)

    def test_encode_with_show_sender(self) -> None:
        stream = get_stream("Denmark", get_realm("zulip"))
        hamlet = self.example_user("hamlet")
        email_token = get_channel_email_token(stream, creator=hamlet, sender=hamlet)
        stream_to_address = encode_email_address(stream.name, email_token, show_sender=True)

        token, options = decode_email_address(stream_to_address)
        self._assert_options(options, show_sender=True)
        self.assertEqual(token, email_token)

    def test_decode_prefer_text_options(self) -> None:
        stream = get_stream("Denmark", get_realm("zulip"))
        hamlet = self.example_user("hamlet")
        email_token = get_channel_email_token(stream, creator=hamlet, sender=hamlet)
        encode_email_address(stream.name, email_token)
        address_prefer_text = f"Denmark.{email_token}.prefer-text@testserver"
        address_prefer_html = f"Denmark.{email_token}.prefer-html@testserver"

        _token, options = decode_email_address(address_prefer_text)
        self._assert_options(options, prefer_text=True)

        _token, options = decode_email_address(address_prefer_html)
        self._assert_options(options, prefer_text=False)


class TestGetMissedMessageToken(ZulipTestCase):
    def test_get_missed_message_token(self) -> None:
        with self.settings(EMAIL_GATEWAY_PATTERN="%s@example.com"):
            address = "mm" + ("x" * 32) + "@example.com"
            self.assertTrue(is_missed_message_address(address))
            token = get_missed_message_token_from_address(address)
            self.assertEqual(token, "mm" + "x" * 32)

            # This next section was a bug at one point--we'd treat ordinary
            # user addresses that happened to begin with "mm" as being
            # the special mm+32chars tokens.
            address = "mmathers@example.com"
            self.assertFalse(is_missed_message_address(address))
            with self.assertRaises(ZulipEmailForwardError):
                get_missed_message_token_from_address(address)

            # Now test the case where we our address does not match the
            # EMAIL_GATEWAY_PATTERN.
            # This used to crash in an ugly way; we want to throw a proper
            # exception.
            address = "alice@not-the-domain-we-were-expecting.com"
            self.assertFalse(is_missed_message_address(address))
            with self.assertRaises(ZulipEmailForwardError):
                get_missed_message_token_from_address(address)


class TestFilterFooter(ZulipTestCase):
    def test_filter_footer(self) -> None:
        text = """Test message
        --Not a delimiter--
        More message
        --
        Footer"""
        expected_output = """Test message
        --Not a delimiter--
        More message"""
        result = filter_footer(text)
        self.assertEqual(result, expected_output)

    def test_filter_footer_many_parts(self) -> None:
        text = """Test message
        --
        Part1
        --
        Part2"""
        result = filter_footer(text)
        # Multiple possible footers, don't strip
        self.assertEqual(result, text)

    def test_filter_footer_many_blank_lines(self) -> None:
        # Filtering out the footer takes time linear in the text's
        # length, even when the text has a long run of blank lines.
        body = "Test message" + "\n" * 100000 + "More message"
        self.assertEqual(filter_footer(body + "\n \n--\nFooter"), body)


class TestStreamEmailMessages(ZulipTestCase):
    def create_incoming_valid_message(
        self, msgtext: str, stream: Stream, include_quotes: bool
    ) -> EmailMessage:
        hamlet = self.example_user("hamlet")
        email_token = get_channel_email_token(stream, creator=hamlet, sender=hamlet)
        address = Address(addr_spec=encode_email_address(stream.name, email_token))
        email_username = address.username + "+show-sender"
        if include_quotes:
            email_username += "+include-quotes"
        stream_to_address = Address(username=email_username, domain=address.domain).addr_spec

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content(msgtext)
        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")
        return incoming_valid_message

    def test_receive_stream_email_messages_success(self) -> None:
        # build dummy messages for stream
        # test valid incoming stream message is processed properly
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("TestStreamEmailMessages body")

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)

        # Hamlet is subscribed to this stream so should see the email message from Othello.
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "TestStreamEmailMessages body")
        self.assert_message_stream_name(message, stream.name)
        self.assertEqual(message.topic_name(), incoming_valid_message["Subject"])

    # Test receiving an email with the address on an UnstructuredHeader
    # (e.g. Envelope-To) instead of an AddressHeader (e.g. To).
    # https://github.com/zulip/zulip/issues/15864
    def test_receive_stream_email_messages_other_header_success(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        for header_name, header_value in [
            ("Delivered-To", stream_to_address),
            ("Envelope-To", f"<{stream_to_address}>"),
        ]:
            with self.subTest(header_name):
                incoming_valid_message = EmailMessage()
                incoming_valid_message.set_content(f"{header_name} body")

                incoming_valid_message["Subject"] = f"{header_name} subject"
                incoming_valid_message["From"] = self.example_email("hamlet")
                incoming_valid_message["To"] = "foo-mailinglist@example.com"
                incoming_valid_message["Reply-to"] = self.example_email("othello")
                incoming_valid_message[header_name] = header_value

                process_message(incoming_valid_message)

                # Hamlet is subscribed to this stream so should see the email message from Othello.
                message = most_recent_message(user_profile)
                self.assertEqual(message.content, f"{header_name} body")
                self.assert_message_stream_name(message, stream.name)
                self.assertEqual(message.topic_name(), incoming_valid_message["Subject"])

    def test_receive_stream_email_messages_blank_subject_success(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("TestStreamEmailMessages body")

        incoming_valid_message["Subject"] = ""
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)

        # Hamlet is subscribed to this stream so should see the email message from Othello.
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "TestStreamEmailMessages body")
        self.assert_message_stream_name(message, stream.name)
        self.assertEqual(message.topic_name(), "Email with no subject")

    def test_receive_stream_email_messages_subject_with_nonprintable_chars(
        self,
    ) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("TestStreamEmailMessages body")

        incoming_valid_message["Subject"] = "Test \u0000 subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)

        message = most_recent_message(user_profile)

        self.assertEqual(message.topic_name(), "Test  subject")

        # Now check that a subject that will be stripped to the empty string
        # is handled correctly.
        incoming_valid_message.replace_header("Subject", "\u0000")
        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.topic_name(), "Email with no subject")

    def test_receive_stream_email_messages_subject_channel_no_topics(
        self,
    ) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        stream.topics_policy = StreamTopicsPolicyEnum.empty_topic_only.value
        stream.save()

        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("TestStreamEmailMessages body")

        incoming_valid_message["Subject"] = "Test subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)

        message = most_recent_message(user_profile)

        self.assertEqual(message.topic_name(), "")
        self.assertEqual(
            message.content, "**Subject:** Test subject\n\nTestStreamEmailMessages body"
        )

    def test_receive_private_stream_email_messages_success(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.make_stream("private_stream", invite_only=True)
        self.subscribe(user_profile, "private_stream")
        stream = get_stream("private_stream", user_profile.realm)

        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("TestStreamEmailMessages body")

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)

        # Hamlet is subscribed to this stream so should see the email message from Othello.
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "TestStreamEmailMessages body")
        self.assert_message_stream_name(message, stream.name)
        self.assertEqual(message.topic_name(), incoming_valid_message["Subject"])

    def test_receive_stream_email_multiple_recipient_success(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        # stream address is angle-addr within multiple addresses
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_addresses = [
            "A.N. Other <another@example.org>",
            f"Denmark <{encode_email_address(stream.name, email_token)}>",
        ]

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("TestStreamEmailMessages body")

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = ", ".join(stream_to_addresses)
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)

        # Hamlet is subscribed to this stream so should see the email message from Othello.
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "TestStreamEmailMessages body")
        self.assert_message_stream_name(message, stream.name)
        self.assertEqual(message.topic_name(), incoming_valid_message["Subject"])

    def test_receive_stream_email_deactivated_stream(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        msgtext = "TestStreamEmailMessages Body"
        incoming_valid_message = self.create_incoming_valid_message(
            msgtext, stream, include_quotes=False
        )

        do_deactivate_stream(stream, acting_user=None)
        last_message_id = Message.objects.latest("id").id

        with self.assertLogs(logger_name, level="INFO") as m:
            process_message(incoming_valid_message)
        self.assertEqual(
            m.output,
            [
                (
                    f"INFO:{logger_name}:Failed to process email to {stream.name} ({stream.realm.string_id}): "
                    f"Not authorized to send to channel '{stream.name}'"
                )
            ],
        )
        self.assertEqual(Message.objects.latest("id").id, last_message_id)

    def test_receive_stream_email_show_sender_success(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        msgtext = "TestStreamEmailMessages Body"
        incoming_valid_message = self.create_incoming_valid_message(
            msgtext, stream, include_quotes=False
        )
        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(
            message.content,
            "**From:** {}\n\n{}".format(self.example_email("hamlet"), msgtext),
        )
        self.assert_message_stream_name(message, stream.name)
        self.assertEqual(message.topic_name(), incoming_valid_message["Subject"])

    def test_receive_stream_email_forwarded_success(self) -> None:
        msgtext = """
Hello! Here is a message I am forwarding to this list.
I hope you enjoy reading it!
-Glen

From: John Doe johndoe@wherever
To: A Zulip-subscribed mailing list somelist@elsewhere
Subject: Some subject

Here is the original email. It is full of text
and other things
-John
"""
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        def send_and_check_contents(
            msgtext: str, stream: Stream, include_quotes: bool, expected_body: str
        ) -> None:
            incoming_valid_message = self.create_incoming_valid_message(
                msgtext, stream, include_quotes
            )
            process_message(incoming_valid_message)
            message = most_recent_message(user_profile)
            expected = "**From:** {}\n\n{}".format(self.example_email("hamlet"), expected_body)
            self.assertEqual(message.content, expected.strip())
            self.assert_message_stream_name(message, stream.name)
            self.assertEqual(message.topic_name(), incoming_valid_message["Subject"])

        # include_quotes=True: expect the From:... to be preserved
        send_and_check_contents(msgtext, stream, include_quotes=True, expected_body=msgtext)

        # include_quotes=False: expect the From:... to be stripped
        send_and_check_contents(
            msgtext,
            stream,
            include_quotes=False,
            expected_body="Hello! Here is a message I am forwarding to this list.\nI hope you enjoy reading it!\n-Glen",
        )

    def test_receive_stream_email_show_sender_utf8_encoded_sender(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        address = Address(addr_spec=encode_email_address(stream.name, email_token))
        email_username = address.username + "+show-sender"
        stream_to_address = Address(username=email_username, domain=address.domain).addr_spec

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("TestStreamEmailMessages body")
        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = (
            "Test =?utf-8?b?VXNlcsOzxIXEmQ==?= <=?utf-8?q?hamlet=5F=C4=99?=@zulip.com>"
        )
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(
            message.content,
            "**From:** {}\n\n{}".format(
                "Test Useróąę <hamlet_ę@zulip.com>", "TestStreamEmailMessages body"
            ),
        )
        self.assert_message_stream_name(message, stream.name)
        self.assertEqual(message.topic_name(), incoming_valid_message["Subject"])

    def test_receive_stream_email_include_footer_success(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        address = Address(addr_spec=encode_email_address(stream.name, email_token))
        email_username = address.username + "+include-footer"
        stream_to_address = Address(username=email_username, domain=address.domain).addr_spec

        text = """Test message
        --
        Footer"""

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content(text)
        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, text)
        self.assert_message_stream_name(message, stream.name)
        self.assertEqual(message.topic_name(), incoming_valid_message["Subject"])

    def test_receive_stream_email_include_quotes_success(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        address = Address(addr_spec=encode_email_address(stream.name, email_token))
        email_username = address.username + "+include-quotes"
        stream_to_address = Address(username=email_username, domain=address.domain).addr_spec

        text = """Reply

        -----Original Message-----

        Quote"""

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content(text)
        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, text)
        self.assert_message_stream_name(message, stream.name)
        self.assertEqual(message.topic_name(), incoming_valid_message["Subject"])


class TestChannelEmailMessagesPermissions(ZulipTestCase):
    def create_incoming_valid_message(self, channel_email_address: str) -> EmailMessage:
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("message body")
        incoming_valid_message["Subject"] = "test subject"
        incoming_valid_message["To"] = channel_email_address
        return incoming_valid_message

    def test_valid_sender_id(self) -> None:
        hamlet = self.example_user("hamlet")
        realm = get_realm("zulip")
        channel = get_stream("Denmark", realm)
        self.login("hamlet")

        # Sender is the current user itself.
        result = self.client_get(
            f"/json/streams/{channel.id}/email_address", {"sender_id": hamlet.id}
        )
        self.assert_json_success(result)

        # Sender is the Email gateway bot.
        email_gateway_bot = get_system_bot(settings.EMAIL_GATEWAY_BOT, realm.id)
        result = self.client_get(
            f"/json/streams/{channel.id}/email_address", {"sender_id": email_gateway_bot.id}
        )
        self.assert_json_success(result)

        # Sender is a bot owned by the current user.
        bot = self.create_test_bot("test2", hamlet, full_name="Test bot")
        assert bot.bot_owner is not None
        self.assertEqual(bot.bot_owner.id, hamlet.id)
        result = self.client_get(f"/json/streams/{channel.id}/email_address", {"sender_id": bot.id})
        self.assert_json_success(result)

        # Sender is a random user ID. (None of the above three cases)
        othello = self.example_user("othello")
        result = self.client_get(
            f"/json/streams/{channel.id}/email_address", {"sender_id": othello.id}
        )
        self.assert_json_error(result, "No such bot")

    def test_creator_with_send_message_permission(self) -> None:
        hamlet = self.example_user("hamlet")
        realm = get_realm("zulip")
        channel = get_stream("Denmark", realm)

        self.set_user_role(hamlet, UserProfile.ROLE_MODERATOR)
        moderators_group = NamedUserGroup.objects.get(
            name=SystemGroups.MODERATORS, realm_for_sharding=realm, is_system_group=True
        )
        do_change_stream_group_based_setting(
            channel, "can_send_message_group", moderators_group, acting_user=hamlet
        )

        # Sender is the current user itself.
        email_token = get_channel_email_token(channel, creator=hamlet, sender=hamlet)
        channel_email_address = encode_email_address(channel.name, email_token)
        incoming_valid_message = self.create_incoming_valid_message(channel_email_address)

        with self.assertLogs(logger_name, level="INFO") as m:
            process_message(incoming_valid_message)
        self.assertEqual(
            m.output,
            [
                f"INFO:{logger_name}:Successfully processed email to {channel.name} ({realm.string_id})"
            ],
        )

        # Sender is the Email gateway bot.
        email_gateway_bot = get_system_bot(settings.EMAIL_GATEWAY_BOT, realm.id)
        email_token = get_channel_email_token(channel, creator=hamlet, sender=email_gateway_bot)
        channel_email_address = encode_email_address(channel.name, email_token)
        incoming_valid_message = self.create_incoming_valid_message(channel_email_address)

        with self.assertLogs(logger_name, level="INFO") as m:
            process_message(incoming_valid_message)
        self.assertEqual(
            m.output,
            [
                f"INFO:{logger_name}:Successfully processed email to {channel.name} ({realm.string_id})"
            ],
        )

        # Sender is a bot owned by the current user + has NO post permission.
        bot = self.create_test_bot("test2", hamlet, full_name="Test bot")
        assert bot.bot_owner is not None
        self.assertEqual(bot.bot_owner.id, hamlet.id)
        email_token = get_channel_email_token(channel, creator=hamlet, sender=bot)
        channel_email_address = encode_email_address(channel.name, email_token)
        incoming_valid_message = self.create_incoming_valid_message(channel_email_address)

        with self.assertLogs(logger_name, level="INFO") as m:
            process_message(incoming_valid_message)
        self.assertEqual(
            m.output,
            [
                f"INFO:{logger_name}:Successfully processed email to {channel.name} ({realm.string_id})"
            ],
        )

        # Sender is a bot owned by the current user + has the post permission.
        self.set_user_role(bot, UserProfile.ROLE_MODERATOR)
        incoming_valid_message = self.create_incoming_valid_message(channel_email_address)

        with self.assertLogs(logger_name, level="INFO") as m:
            process_message(incoming_valid_message)
        self.assertEqual(
            m.output,
            [
                f"INFO:{logger_name}:Successfully processed email to {channel.name} ({realm.string_id})"
            ],
        )

    def test_creator_without_send_message_permission(self) -> None:
        hamlet = self.example_user("hamlet")
        realm = get_realm("zulip")
        channel = get_stream("Denmark", realm)

        self.set_user_role(hamlet, UserProfile.ROLE_MODERATOR)
        admins_group = NamedUserGroup.objects.get(
            name=SystemGroups.ADMINISTRATORS, realm_for_sharding=realm, is_system_group=True
        )
        do_change_stream_group_based_setting(
            channel, "can_send_message_group", admins_group, acting_user=hamlet
        )

        # Sender is the current user itself.
        email_token = get_channel_email_token(channel, creator=hamlet, sender=hamlet)
        channel_email_address = encode_email_address(channel.name, email_token)
        incoming_valid_message = self.create_incoming_valid_message(channel_email_address)

        with self.assertLogs(logger_name, level="INFO") as m:
            process_message(incoming_valid_message)
        self.assertEqual(
            m.output,
            [
                f"INFO:{logger_name}:Failed to process email to {channel.name} ({realm.string_id}): You do not have permission to post in this channel."
            ],
        )

        # Sender is the Email gateway bot.
        email_gateway_bot = get_system_bot(settings.EMAIL_GATEWAY_BOT, realm.id)
        email_token = get_channel_email_token(channel, creator=hamlet, sender=email_gateway_bot)
        channel_email_address = encode_email_address(channel.name, email_token)
        incoming_valid_message = self.create_incoming_valid_message(channel_email_address)

        with self.assertLogs(logger_name, level="INFO") as m:
            process_message(incoming_valid_message)
        self.assertEqual(
            m.output,
            [
                f"INFO:{logger_name}:Failed to process email to {channel.name} ({realm.string_id}): You do not have permission to post in this channel."
            ],
        )

        # Sender is a bot owned by the current user + has NO post permission.
        bot = self.create_test_bot("test2", hamlet, full_name="Test bot")
        assert bot.bot_owner is not None
        self.assertEqual(bot.bot_owner.id, hamlet.id)
        email_token = get_channel_email_token(channel, creator=hamlet, sender=bot)
        channel_email_address = encode_email_address(channel.name, email_token)
        incoming_valid_message = self.create_incoming_valid_message(channel_email_address)

        with self.assertLogs(logger_name, level="INFO") as m:
            process_message(incoming_valid_message)
        self.assertEqual(
            m.output,
            [
                f"INFO:{logger_name}:Failed to process email to {channel.name} ({realm.string_id}): You do not have permission to post in this channel."
            ],
        )

        # Sender is a bot owned by the current user + has the post permission.
        self.set_user_role(bot, UserProfile.ROLE_REALM_ADMINISTRATOR)
        incoming_valid_message = self.create_incoming_valid_message(channel_email_address)

        with self.assertLogs(logger_name, level="INFO") as m:
            process_message(incoming_valid_message)
        self.assertEqual(
            m.output,
            [
                f"INFO:{logger_name}:Successfully processed email to {channel.name} ({realm.string_id})"
            ],
        )

    def test_deactivated_sender_or_creator(self) -> None:
        hamlet = self.example_user("hamlet")
        realm = get_realm("zulip")
        channel = get_stream("Denmark", realm)
        email_gateway_bot = get_system_bot(settings.EMAIL_GATEWAY_BOT, realm.id)
        bot = self.create_test_bot("test2", hamlet, full_name="Test bot")

        channel_email_addresses = [
            encode_email_address(
                channel.name, get_channel_email_token(channel, creator=hamlet, sender=sender)
            )
            for sender in (hamlet, email_gateway_bot, bot)
        ]

        # Deactivating a user also deactivates their bots.
        do_deactivate_user(hamlet, acting_user=None)
        bot.refresh_from_db()
        self.assertFalse(bot.is_active)

        initial_last_message = self.get_last_message()
        for channel_email_address in channel_email_addresses:
            incoming_valid_message = self.create_incoming_valid_message(channel_email_address)
            with self.assertLogs(logger_name, level="INFO") as m:
                process_message(incoming_valid_message)
            self.assertEqual(
                m.output,
                [
                    f"INFO:{logger_name}:Failed to process email to {channel.name} ({realm.string_id}): Sending user is not active. Ignoring this channel message email."
                ],
            )
        self.assertEqual(initial_last_message, self.get_last_message())


class TestEmailMirrorMessagesWithAttachments(ZulipTestCase):
    def test_message_with_valid_attachment(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("Test body")
        with open(
            os.path.join(settings.DEPLOY_ROOT, "static/images/default-avatar.png"), "rb"
        ) as f:
            image_bytes = f.read()

        incoming_valid_message.add_attachment(
            image_bytes,
            maintype="image",
            subtype="png",
            filename="image.png",
        )

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        with mock.patch(
            "zerver.lib.email_mirror.upload_message_attachment",
            return_value=("https://test_url", "image.png"),
        ) as upload_message_attachment:
            process_message(incoming_valid_message)
            upload_message_attachment.assert_called_with(
                "image.png",
                "image/png",
                image_bytes,
                user_profile,
                target_realm=user_profile.realm,
            )

        message = most_recent_message(user_profile)
        self.assertEqual(message.content, "Test body\n\n[image.png](https://test_url)")

    def test_message_with_valid_attachment_model_attributes_set_correctly(self) -> None:
        """
        Verifies that the Attachment attributes are set correctly.
        """
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("Test body")
        with open(
            os.path.join(settings.DEPLOY_ROOT, "static/images/default-avatar.png"), "rb"
        ) as f:
            image_bytes = f.read()

        incoming_valid_message.add_attachment(
            image_bytes,
            maintype="image",
            subtype="png",
            filename="image.png",
        )

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)

        message = most_recent_message(user_profile)
        attachment = Attachment.objects.last()
        assert attachment is not None
        self.assertEqual(list(attachment.messages.values_list("id", flat=True)), [message.id])
        self.assertEqual(message.sender, user_profile)
        self.assertEqual(attachment.realm, stream.realm)
        self.assertEqual(attachment.is_realm_public, True)

    def test_message_with_attachment_long_body(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("a" * settings.MAX_MESSAGE_LENGTH)
        with open(
            os.path.join(settings.DEPLOY_ROOT, "static/images/default-avatar.png"), "rb"
        ) as f:
            image_bytes = f.read()

        incoming_valid_message.add_attachment(
            image_bytes,
            maintype="image",
            subtype="png",
            filename="image.png",
        )

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)

        message = most_recent_message(user_profile)
        attachment = Attachment.objects.last()
        assert attachment is not None
        self.assertEqual(list(attachment.messages.values_list("id", flat=True)), [message.id])
        self.assertEqual(message.sender, user_profile)
        self.assertEqual(attachment.realm, stream.realm)
        self.assertEqual(attachment.is_realm_public, True)

        assert message.content.endswith(
            f"aaaaaa\n[message truncated]\n[image.png](/user_uploads/{attachment.path_id})"
        )

    def test_message_with_attachment_unclosed_code_block(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("```\ncode")
        incoming_valid_message.add_attachment(
            b"Attachment text", maintype="text", subtype="plain", filename="attachment.txt"
        )

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)

        message = most_recent_message(user_profile)
        attachment = Attachment.objects.last()
        assert attachment is not None
        self.assertEqual(
            message.content,
            f"```\ncode\n```\n\n[attachment.txt](/user_uploads/{attachment.path_id})",
        )

    def test_message_with_attachment_long_code_block(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("```\n" + "a" * settings.MAX_MESSAGE_LENGTH + "\n```")
        incoming_valid_message.add_attachment(
            b"Attachment text", maintype="text", subtype="plain", filename="attachment.txt"
        )

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)

        message = most_recent_message(user_profile)
        attachment = Attachment.objects.last()
        assert attachment is not None
        self.assert_length(message.content, settings.MAX_MESSAGE_LENGTH)
        assert message.content.endswith(
            "aaaaaa\n```\n[message truncated]\n"
            f"[attachment.txt](/user_uploads/{attachment.path_id})"
        )

    def test_message_with_attachment_utf8_filename(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("Test body")
        with open(
            os.path.join(settings.DEPLOY_ROOT, "static/images/default-avatar.png"), "rb"
        ) as f:
            image_bytes = f.read()

        utf8_filename = "image_ąęó.png"
        incoming_valid_message.add_attachment(
            image_bytes,
            maintype="image",
            subtype="png",
            filename=utf8_filename,
        )

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        with mock.patch(
            "zerver.lib.email_mirror.upload_message_attachment",
            return_value=("https://test_url", utf8_filename),
        ) as upload_message_attachment:
            process_message(incoming_valid_message)
            upload_message_attachment.assert_called_with(
                utf8_filename,
                "image/png",
                image_bytes,
                user_profile,
                target_realm=user_profile.realm,
            )

        message = most_recent_message(user_profile)
        self.assertEqual(message.content, f"Test body\n\n[{utf8_filename}](https://test_url)")

    def test_message_with_valid_nested_attachment(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("Test body")

        nested_multipart = EmailMessage()
        nested_multipart.set_content("Nested text that should get skipped.")
        with open(
            os.path.join(settings.DEPLOY_ROOT, "static/images/default-avatar.png"), "rb"
        ) as f:
            image_bytes = f.read()

        nested_multipart.add_attachment(
            image_bytes,
            maintype="image",
            subtype="png",
            filename="image.png",
        )
        incoming_valid_message.make_mixed()
        incoming_valid_message.attach(nested_multipart)

        incoming_valid_message["Subject"] = "Subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        with mock.patch(
            "zerver.lib.email_mirror.upload_message_attachment",
            return_value=("https://test_url", "image.png"),
        ) as upload_message_attachment:
            process_message(incoming_valid_message)
            upload_message_attachment.assert_called_with(
                "image.png",
                "image/png",
                image_bytes,
                user_profile,
                target_realm=user_profile.realm,
            )

        message = most_recent_message(user_profile)
        self.assertEqual(message.content, "Test body\n\n[image.png](https://test_url)")

    def test_message_with_invalid_attachment(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("Test body")
        # Create an invalid attachment:
        attachment_msg = MIMEPart()
        attachment_msg.add_header("Content-Disposition", "attachment", filename="some_attachment")
        incoming_valid_message.add_attachment(attachment_msg)

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        with self.assertLogs(logger_name, level="WARNING") as m:
            process_message(incoming_valid_message)
        self.assertEqual(
            m.output,
            [
                "WARNING:{}:Payload is not bytes (invalid attachment {} in message from {}).".format(
                    logger_name, "some_attachment", self.example_email("hamlet")
                )
            ],
        )

    def test_receive_plaintext_and_html_prefer_text_html_options(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        encode_email_address(stream.name, email_token)
        stream_address = f"Denmark.{email_token}@testserver"
        stream_address_prefer_html = f"Denmark.{email_token}.prefer-html@testserver"

        text = "Test message"
        html = "<html><body><b>Test html message</b></body></html>"

        incoming_valid_message = EmailMessage()
        incoming_valid_message.add_alternative(text)
        incoming_valid_message.add_alternative(html, subtype="html")

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "Test message")

        del incoming_valid_message["To"]
        incoming_valid_message["To"] = stream_address_prefer_html

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "**Test html message**")

    def test_receive_only_plaintext_with_prefer_html_option(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        encode_email_address(stream.name, email_token)
        stream_address_prefer_html = f"Denmark.{email_token}.prefer-html@testserver"

        text = "Test message"
        # This should be correctly identified as empty html body:
        html = "<html><body></body></html>"

        incoming_valid_message = EmailMessage()
        incoming_valid_message.add_alternative(text)
        incoming_valid_message.add_alternative(html, subtype="html")

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_address_prefer_html
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        # HTML body is empty, so the plaintext content should be picked, despite prefer-html option.
        self.assertEqual(message.content, "Test message")

    def test_receive_only_html_with_plaintext_attachment(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        for disposition, filename in [
            ("attachment", "server.log.txt"),
            ("inline", "build.log.txt"),
        ]:
            incoming_valid_message = EmailMessage()
            incoming_valid_message.set_content(
                "<html><body><b>Test html message</b></body></html>", subtype="html"
            )
            incoming_valid_message.add_attachment(
                "Attached log", filename=filename, disposition=disposition
            )

            incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
            incoming_valid_message["From"] = self.example_email("hamlet")
            incoming_valid_message["To"] = stream_to_address
            incoming_valid_message["Reply-to"] = self.example_email("othello")

            with mock.patch(
                "zerver.lib.email_mirror.upload_message_attachment",
                return_value=("https://test_url", filename),
            ):
                process_message(incoming_valid_message)
            message = most_recent_message(user_profile)

            self.assertEqual(
                message.content, f"**Test html message**\n\n[{filename}](https://test_url)"
            )

    def test_receive_only_plaintext_with_html_attachment_prefer_html_option(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_address_prefer_html = f"Denmark.{email_token}.prefer-html@testserver"

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("Test message")
        incoming_valid_message.add_attachment(
            "<html><body><b>Attached report</b></body></html>",
            subtype="html",
            filename="report.html",
        )

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_address_prefer_html
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        with mock.patch(
            "zerver.lib.email_mirror.upload_message_attachment",
            return_value=("https://test_url", "report.html"),
        ):
            process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "Test message\n\n[report.html](https://test_url)")

    def test_receive_only_html_with_attached_email(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content(
            "<html><body><b>Test html message</b></body></html>", subtype="html"
        )

        attached_email = EmailMessage()
        attached_email.set_content("Attached email text")
        incoming_valid_message.add_attachment(attached_email)

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(
            message.content, "**Test html message**\n\n```quote\nAttached email text\n```"
        )

    def test_receive_attached_email(self) -> None:
        """An email attached as a file, like a forwarded email, is quoted
        after the body, with its From and Subject headers."""
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        attached_email = EmailMessage()
        attached_email["From"] = "alice@example.com"
        attached_email["Subject"] = "Attached email subject"
        attached_email.set_content("Attached email text")
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("Test body")
        incoming_valid_message.add_attachment(attached_email, filename="Attached email.eml")

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        with self.assertNoLogs(logger_name, level="WARNING"):
            process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(
            message.content,
            "Test body\n\n"
            "```quote\n"
            "**From:** alice@example.com\n"
            "**Subject:** Attached email subject\n\n"
            "Attached email text\n"
            "```",
        )

    def test_receive_nested_attached_emails(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        inner_email = EmailMessage()
        inner_email["Subject"] = "Inner email subject"
        inner_email.set_content("Inner email text")
        outer_email = EmailMessage()
        outer_email["Subject"] = "Outer email subject"
        outer_email.set_content("Outer email text")
        outer_email.add_attachment(inner_email)
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("Test body")
        incoming_valid_message.add_attachment(outer_email)

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(
            message.content,
            "Test body\n\n"
            "````quote\n"
            "**Subject:** Outer email subject\n\n"
            "Outer email text\n\n"
            "```quote\n"
            "**Subject:** Inner email subject\n\n"
            "Inner email text\n"
            "```\n"
            "````",
        )

    def test_receive_attached_email_with_attachment(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        attached_email = EmailMessage()
        attached_email["Subject"] = "Attached email subject"
        attached_email.set_content("Attached email text")
        attached_email.add_attachment(
            b"Attachment text", maintype="text", subtype="plain", filename="attachment.txt"
        )
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("Test body")
        incoming_valid_message.add_attachment(attached_email)

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)
        attachment = Attachment.objects.last()
        assert attachment is not None

        self.assertEqual(
            message.content,
            "Test body\n\n"
            "```quote\n"
            "**Subject:** Attached email subject\n\n"
            "Attached email text\n"
            "```\n\n"
            f"[attachment.txt](/user_uploads/{attachment.path_id})",
        )

    def test_receive_attached_email_options(self) -> None:
        """The channel email address's options apply to attached emails too."""
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)

        attached_email_text = (
            "Attached email text\n--\nAttached email footer\n\n"
            "-----Original Message-----\n\nQuoted text"
        )
        attached_email = EmailMessage()
        attached_email.set_content(attached_email_text)
        attached_email.add_alternative(
            "<html><body><b>Attached email html</b></body></html>", subtype="html"
        )
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("Test body\n--\nFooter")
        incoming_valid_message.add_attachment(attached_email, disposition="inline")

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        for options, expected_content in [
            ("", "Test body\n\n```quote\nAttached email text\n```"),
            (
                ".include-footer.include-quotes",
                f"Test body\n--\nFooter\n\n```quote\n{attached_email_text}\n```",
            ),
            (".prefer-html", "Test body\n\n```quote\n**Attached email html**\n```"),
        ]:
            del incoming_valid_message["To"]
            incoming_valid_message["To"] = f"Denmark.{email_token}{options}@testserver"

            process_message(incoming_valid_message)
            message = most_recent_message(user_profile)

            self.assertEqual(message.content, expected_content)

    def test_receive_attached_email_headers(self) -> None:
        """An attached email's headers are matched case-insensitively,
        decoded and kept on one line without null characters, a
        malformed From header is shown as is, and a header that's empty
        once decoded is left out."""
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        message_as_string = "\n".join(
            [
                f"From: {self.example_email('hamlet')}",
                f"To: {stream_to_address}",
                "Subject: TestStreamEmailMessages subject",
                'Content-Type: multipart/mixed; boundary="boundary"',
                "",
                "--boundary",
                "Content-Type: text/plain",
                "",
                "Test body",
                "--boundary",
                "Content-Type: message/rfc822",
                "",
                "from: <",
                "SUBJECT: =?utf-8?q?Gr=C3=BC=C3=9Fe=0A=0A=23_Heading=00?=",
                "",
                "Attached email text",
                "--boundary",
                "Content-Type: message/rfc822",
                "",
                "From: =?utf-8?q?=00?=",
                "Subject: Second attached email subject",
                "",
                "Second attached email text",
                "--boundary--",
            ]
        )
        incoming_message = email.parser.Parser(
            _class=EmailMessage, policy=email.policy.default
        ).parsestr(message_as_string)

        process_message(incoming_message)
        message = most_recent_message(user_profile)

        self.assertEqual(
            message.content,
            "Test body\n\n"
            "```quote\n"
            "**From:** <\n"
            "**Subject:** Grüße # Heading\n\n"
            "Attached email text\n"
            "```\n\n"
            "```quote\n"
            "**Subject:** Second attached email subject\n\n"
            "Second attached email text\n"
            "```",
        )

    def test_receive_mailing_list_digest(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        quoted_posts = (
            "```quote\n**Subject:** First post\n\nFirst post text\n```\n\n"
            "```quote\n**Subject:** Second post\n\nSecond post text\n```"
        )
        for table_of_contents, expected_content in [
            (
                [
                    "Content-Type: text/plain",
                    "",
                    "Today's topics: First post, Second post",
                    "--boundary",
                ],
                f"Today's topics: First post, Second post\n\n{quoted_posts}",
            ),
            # Without a table of contents, the posts are still quoted, since
            # only a single inline attached email is taken as a wrapped
            # mailing list post.
            ([], quoted_posts),
        ]:
            message_as_string = "\n".join(
                [
                    f"From: {self.example_email('hamlet')}",
                    f"To: {stream_to_address}",
                    "Subject: Mailing list digest",
                    'Content-Type: multipart/mixed; boundary="boundary"',
                    "",
                    "--boundary",
                    *table_of_contents,
                    'Content-Type: multipart/digest; boundary="digest"',
                    "",
                    "--digest",
                    "",
                    "Subject: First post",
                    "",
                    "First post text",
                    "--digest",
                    "",
                    "Subject: Second post",
                    "",
                    "Second post text",
                    "--digest--",
                    "--boundary--",
                ]
            )
            incoming_message = email.parser.Parser(
                _class=EmailMessage, policy=email.policy.default
            ).parsestr(message_as_string)

            process_message(incoming_message)
            message = most_recent_message(user_profile)

            self.assertEqual(message.content, expected_content)

    def test_receive_attached_email_after_unclosed_code_block(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        attached_email = EmailMessage()
        attached_email.set_content("Attached email text")
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("```\ncode")
        incoming_valid_message.add_attachment(attached_email, disposition="inline")

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "```\ncode\n```\n\n```quote\nAttached email text\n```")

    def test_receive_only_plaintext_attachment(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.add_attachment("Attached log", filename="server.log.txt")

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        with mock.patch(
            "zerver.lib.email_mirror.upload_message_attachment",
            return_value=("https://test_url", "server.log.txt"),
        ):
            process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "(No email body)\n\n[server.log.txt](https://test_url)")

    def test_receive_only_attached_email(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        # Mailman's DMARC mitigation can send a mailing list post as an
        # email that consists only of the wrapped post.
        wrapped_post = EmailMessage()
        wrapped_post.set_content("Mailing list post\n--\nPoster's signature")
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content(wrapped_post, disposition="inline")

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "Mailing list post")

        # Mailman adds the list's footer after the wrapped post.
        incoming_valid_message.add_attachment("Mailing list footer", disposition="inline")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "Mailing list post\n\nMailing list footer")

        # An email attached as a file is quoted, even when the email has
        # no body of its own.
        forwarded_email = EmailMessage()
        forwarded_email.set_content("Forwarded email text")
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("")
        incoming_valid_message.add_attachment(forwarded_email)

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "```quote\nForwarded email text\n```")

        # A body of only a footer counts as no body.
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("--\nFooter")
        incoming_valid_message.add_attachment(forwarded_email, disposition="inline")

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "Forwarded email text")

        # A blank body counts as no body even with a "Fwd:" subject,
        # which keeps quoted text, so the blank lines aren't stripped.
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("\n\n")
        incoming_valid_message.add_attachment(wrapped_post, disposition="inline")

        incoming_valid_message["Subject"] = "Fwd: TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "Mailing list post")

        # An inline attached email with a filename counts as attached as a
        # file, so it's quoted.
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("")
        incoming_valid_message.add_attachment(
            forwarded_email, disposition="inline", filename="Forwarded email.eml"
        )

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "```quote\nForwarded email text\n```")

    def test_receive_empty_attached_emails(self) -> None:
        """An attached email with nothing in it is left out, and the
        attached emails after it are still posted."""
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        empty_email = EmailMessage()
        empty_email.set_content("")
        attached_email = EmailMessage()
        attached_email.set_content("Attached email text")
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("Test body")
        incoming_valid_message.add_attachment(empty_email)
        incoming_valid_message.add_attachment(attached_email)

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "Test body\n\n```quote\nAttached email text\n```")

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("")
        incoming_valid_message.add_attachment(empty_email, disposition="inline")
        incoming_valid_message.add_attachment(attached_email)

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "```quote\nAttached email text\n```")

    def test_receive_encoded_attached_email(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        for content_type, content_transfer_encoding in [
            ("message/rfc822", "base64"),
            ("message/global", "base64"),
            ("message/global", "quoted-printable"),
            ("message/global", "8bit"),
        ]:
            attached_email_text = f"Attached {content_type} email, {content_transfer_encoding} é"
            attached_email = EmailMessage()
            # Longer than a quoted-printable line, so it gets a soft line
            # break.
            attached_email["Received"] = (
                "from mail.example.com (mail.example.com [192.0.2.1]) by mx.example.org"
            )
            attached_email.set_content(attached_email_text)
            attached_email.add_attachment(
                b"Report", maintype="text", subtype="plain", filename="report.txt"
            )
            attached_email_bytes = attached_email.as_bytes(
                policy=email.policy.default.clone(max_line_length=None)
            )
            encoded_email = {
                "base64": base64.encodebytes(attached_email_bytes),
                "quoted-printable": quopri.encodestring(attached_email_bytes),
                "8bit": attached_email_bytes,
            }[content_transfer_encoding]
            incoming_message = email.parser.BytesParser(
                _class=EmailMessage, policy=email.policy.default
            ).parsebytes(
                "\n".join(
                    [
                        f"From: {self.example_email('hamlet')}",
                        f"To: {stream_to_address}",
                        "Subject: TestStreamEmailMessages subject",
                        'Content-Type: multipart/mixed; boundary="boundary"',
                        "",
                        "--boundary",
                        f"Content-Type: {content_type}",
                        f"Content-Transfer-Encoding: {content_transfer_encoding}",
                        "",
                        "",
                    ]
                ).encode()
                + encoded_email
                + b"\n--boundary--\n"
            )

            process_message(incoming_message)
            message = most_recent_message(user_profile)
            attachment = Attachment.objects.last()
            assert attachment is not None

            self.assertEqual(
                message.content,
                f"{attached_email_text}\n\n[report.txt](/user_uploads/{attachment.path_id})",
            )

    def test_receive_nested_encoded_attached_emails(self) -> None:
        """An encoded attached email in an encoded attached email is
        decoded too."""
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        inner_email = EmailMessage()
        inner_email.set_content("Inner email text")
        outer_email = b"Content-Type: message/rfc822\nContent-Transfer-Encoding: base64\n\n"
        outer_email += base64.encodebytes(inner_email.as_bytes())
        incoming_message = email.parser.BytesParser(
            _class=EmailMessage, policy=email.policy.default
        ).parsebytes(
            f"From: {self.example_email('hamlet')}\n".encode()
            + f"To: {stream_to_address}\n".encode()
            + b"Subject: TestStreamEmailMessages subject\n"
            + b"Content-Type: message/rfc822\n"
            + b"Content-Transfer-Encoding: base64\n\n"
            + base64.encodebytes(outer_email)
        )

        process_message(incoming_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "Inner email text")

    def test_receive_attached_email_labeled_base64(self) -> None:
        """An attached email labeled as base64 is decoded even with
        trailing spaces on its lines, which aren't valid base64, and is
        used as is if it isn't encoded at all."""
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        for attached_email_text, encoded in [
            ("Encoded attached email text", True),
            ("Unencoded attached email text", False),
        ]:
            attached_email = f"Subject: Attached email subject\n\n{attached_email_text}\n"
            if encoded:
                attached_email = (
                    base64.encodebytes(attached_email.encode()).decode().replace("\n", "  \n")
                )
            incoming_message = email.parser.Parser(
                _class=EmailMessage, policy=email.policy.default
            ).parsestr(
                "\n".join(
                    [
                        f"From: {self.example_email('hamlet')}",
                        f"To: {stream_to_address}",
                        "Subject: TestStreamEmailMessages subject",
                        'Content-Type: multipart/mixed; boundary="boundary"',
                        "",
                        "--boundary",
                        "Content-Type: message/rfc822",
                        "Content-Transfer-Encoding: base64",
                        "",
                        attached_email,
                        "--boundary--",
                    ]
                )
            )

            process_message(incoming_message)
            message = most_recent_message(user_profile)

            self.assertEqual(message.content, attached_email_text)

    def test_message_with_valid_attachment_missed_message(self) -> None:
        user_profile = self.example_user("othello")
        usermessage = most_recent_usermessage(user_profile)
        mm_address = create_missed_message_address(user_profile, usermessage.message)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("Test body")
        with open(
            os.path.join(settings.DEPLOY_ROOT, "static/images/default-avatar.png"), "rb"
        ) as f:
            image_bytes = f.read()

        incoming_valid_message.add_attachment(
            image_bytes,
            maintype="image",
            subtype="png",
            filename="image.png",
        )

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("othello")
        incoming_valid_message["To"] = mm_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)

        message = most_recent_message(user_profile)
        self.assertEqual(message.sender, user_profile)
        self.assertTrue(message.has_attachment)

        attachment = Attachment.objects.last()
        assert attachment is not None
        self.assertEqual(attachment.realm, user_profile.realm)
        self.assertEqual(attachment.owner, user_profile)
        self.assertEqual(attachment.is_realm_public, True)
        self.assertEqual(list(attachment.messages.values_list("id", flat=True)), [message.id])


class TestStreamEmailMessagesEmptyBody(ZulipTestCase):
    def test_receive_stream_email_messages_empty_body(self) -> None:
        # build dummy messages for stream
        # test message with empty body is not sent
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        # empty body
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("")

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        with self.assertLogs(logger_name, level="INFO") as m:
            process_message(incoming_valid_message)
        self.assertEqual(
            m.output,
            [f"INFO:{logger_name}:Email has no nonempty body sections; ignoring."],
        )

        # empty body, with an attached email that has an empty body
        attached_email = EmailMessage()
        attached_email.set_content("")
        for disposition in ["attachment", "inline"]:
            incoming_valid_message = EmailMessage()
            incoming_valid_message.set_content("")
            incoming_valid_message.add_attachment(attached_email, disposition=disposition)

            incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
            incoming_valid_message["From"] = self.example_email("hamlet")
            incoming_valid_message["To"] = stream_to_address
            incoming_valid_message["Reply-to"] = self.example_email("othello")

            with self.assertLogs(logger_name, level="INFO") as m:
                process_message(incoming_valid_message)
            self.assertEqual(
                m.output,
                [f"INFO:{logger_name}:Email has no nonempty body sections; ignoring."],
            )

    def test_receive_stream_email_messages_no_textual_body(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)
        # No textual body
        incoming_valid_message = EmailMessage()
        with open(
            os.path.join(settings.DEPLOY_ROOT, "static/images/default-avatar.png"), "rb"
        ) as f:
            incoming_valid_message.add_attachment(
                f.read(),
                maintype="image",
                subtype="png",
            )

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        with self.assertLogs(logger_name, level="INFO") as m:
            process_message(incoming_valid_message)
        self.assertEqual(
            m.output,
            [
                f"WARNING:{logger_name}:Content types: ['multipart/mixed', 'image/png']",
                f"INFO:{logger_name}:Unable to find plaintext or HTML message body",
            ],
        )

    def test_receive_stream_email_messages_attachment_without_body(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)
        with open(
            os.path.join(settings.DEPLOY_ROOT, "static/images/default-avatar.png"), "rb"
        ) as f:
            image_bytes = f.read()

        # One email has no body part, and the other has an empty one.
        for body, filename in [(None, "image1.png"), ("", "image2.png")]:
            incoming_valid_message = EmailMessage()
            if body is not None:
                incoming_valid_message.set_content(body)
            incoming_valid_message.add_attachment(
                image_bytes, maintype="image", subtype="png", filename=filename
            )

            incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
            incoming_valid_message["From"] = self.example_email("hamlet")
            incoming_valid_message["To"] = stream_to_address
            incoming_valid_message["Reply-to"] = self.example_email("othello")

            with mock.patch(
                "zerver.lib.email_mirror.upload_message_attachment",
                return_value=("https://test_url", filename),
            ):
                process_message(incoming_valid_message)
            message = most_recent_message(user_profile)

            self.assertEqual(message.content, f"(No email body)\n\n[{filename}](https://test_url)")

    def test_receive_stream_email_messages_empty_body_after_stripping(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)
        headers = {}
        headers["Reply-To"] = self.example_email("othello")

        # empty body
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("-- \nFooter")

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "(No email body)")


class TestMissedMessageEmailMessages(ZulipTestCase):
    def send_dm_and_get_reply_address(
        self,
        sender: UserProfile,
        recipients: list[UserProfile],
        *,
        reply_sender: UserProfile,
        content: str = "original direct message",
    ) -> str:
        # Send a direct message from `sender` to `recipients` (a group
        # DM, or a 1:1 when there is a single recipient), and return a
        # missed-message reply address for `reply_sender`.
        self.login_user(sender)
        result = self.client_post(
            "/json/messages",
            {
                "type": "private",
                "content": content,
                "to": orjson.dumps([user.id for user in recipients]).decode(),
            },
        )
        self.assert_json_success(result)

        usermessage = most_recent_usermessage(reply_sender)
        # We don't want to send actual emails, but we do need to
        # create and store the token for looking up who did reply.
        return create_missed_message_address(reply_sender, usermessage.message)

    def build_missed_message_reply_email(
        self, sender: UserProfile, mm_address: str, body: str
    ) -> EmailMessage:
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content(body)
        incoming_valid_message["Subject"] = "reply subject"
        incoming_valid_message["From"] = sender.delivery_email
        incoming_valid_message["To"] = mm_address
        incoming_valid_message["Reply-to"] = sender.delivery_email
        return incoming_valid_message

    def test_receive_missed_personal_message_email_messages(self) -> None:
        # Build dummy messages for message notification email reply.
        # Have Hamlet send Othello a direct message. Othello will
        # reply via email Hamlet will receive the message.
        othello = self.example_user("othello")
        hamlet = self.example_user("hamlet")
        mm_address = self.send_dm_and_get_reply_address(hamlet, [othello], reply_sender=othello)

        incoming_valid_message = self.build_missed_message_reply_email(
            othello, mm_address, "TestMissedMessageEmailMessages body"
        )

        with self.assert_database_query_count(18):
            process_message(incoming_valid_message)

        # confirm that Hamlet got the message
        message = most_recent_message(hamlet)

        direct_group_message = get_or_create_direct_message_group(id_list=[hamlet.id, othello.id])
        self.assertEqual(message.content, "TestMissedMessageEmailMessages body")
        self.assertEqual(message.sender, othello)
        self.assertEqual(message.recipient.type_id, direct_group_message.id)
        self.assertEqual(message.recipient.type, Recipient.DIRECT_MESSAGE_GROUP)

    def test_receive_missed_group_direct_message_email_messages(self) -> None:
        # Build dummy messages for message notification email reply.
        # Have Othello send Iago and Cordelia a group direct message.
        # Cordelia will reply via email Iago and Othello will receive
        # the message.
        othello = self.example_user("othello")
        cordelia = self.example_user("cordelia")
        iago = self.example_user("iago")
        mm_address = self.send_dm_and_get_reply_address(
            othello, [cordelia, iago], reply_sender=cordelia
        )

        incoming_valid_message = self.build_missed_message_reply_email(
            cordelia, mm_address, "TestMissedGroupDirectMessageEmailMessages body"
        )

        with self.assert_database_query_count(18):
            process_message(incoming_valid_message)

        # Confirm Iago and Othello received the message.
        for user_profile in [iago, othello]:
            message = most_recent_message(user_profile)
            self.assertEqual(message.content, "TestMissedGroupDirectMessageEmailMessages body")
            self.assertEqual(message.sender, cordelia)
            self.assertEqual(message.recipient.type, Recipient.DIRECT_MESSAGE_GROUP)

    def test_receive_missed_group_direct_message_email_with_deactivated_user(self) -> None:
        # A reply to a message notification email for a group direct
        # message is delivered to the remaining active members when a
        # member of the group has since been deactivated, and the
        # conversation remains a group direct message.
        othello = self.example_user("othello")
        cordelia = self.example_user("cordelia")
        iago = self.example_user("iago")
        hamlet = self.example_user("hamlet")
        mm_address = self.send_dm_and_get_reply_address(
            othello, [cordelia, iago, hamlet], reply_sender=cordelia
        )

        iago_message_before = most_recent_message(iago)
        do_deactivate_user(iago, acting_user=None)

        incoming_valid_message = self.build_missed_message_reply_email(
            cordelia, mm_address, "Reply with deactivated group member body"
        )
        process_message(incoming_valid_message)

        # The remaining active members received the message, in the
        # direct message group of just the active members.
        direct_message_group = get_or_create_direct_message_group(
            id_list=[othello.id, cordelia.id, hamlet.id]
        )
        for user_profile in [othello, hamlet]:
            message = most_recent_message(user_profile)
            self.assertEqual(message.content, "Reply with deactivated group member body")
            self.assertEqual(message.sender, cordelia)
            self.assertEqual(message.recipient.type, Recipient.DIRECT_MESSAGE_GROUP)
            self.assertEqual(message.recipient.type_id, direct_message_group.id)

        # The deactivated user did not receive the message.
        self.assertEqual(most_recent_message(iago).id, iago_message_before.id)

    def test_receive_missed_group_direct_message_email_keeps_mirror_dummy_user(self) -> None:
        # A mirror-dummy user is inactive but a valid recipient; unlike a
        # deactivated user, it must be kept in the group when delivering
        # the reply.
        othello = self.example_user("othello")
        cordelia = self.example_user("cordelia")
        iago = self.example_user("iago")
        mm_address = self.send_dm_and_get_reply_address(
            othello, [cordelia, iago], reply_sender=cordelia
        )

        iago.is_mirror_dummy = True
        iago.save(update_fields=["is_mirror_dummy"])
        change_user_is_active(iago, False)

        incoming_valid_message = self.build_missed_message_reply_email(
            cordelia, mm_address, "Reply with mirror-dummy group member body"
        )
        process_message(incoming_valid_message)

        # The reply reaches the full three-person group (the mirror-dummy
        # user was kept), not a reduced group.
        direct_message_group = get_or_create_direct_message_group(
            id_list=[othello.id, cordelia.id, iago.id]
        )
        message = most_recent_message(othello)
        self.assertEqual(message.content, "Reply with mirror-dummy group member body")
        self.assertEqual(message.sender, cordelia)
        self.assertEqual(message.recipient.type, Recipient.DIRECT_MESSAGE_GROUP)
        self.assertEqual(message.recipient.type_id, direct_message_group.id)

    def test_receive_missed_group_direct_message_email_all_recipients_deactivated(self) -> None:
        # If every member other than the sender has been deactivated,
        # the reply is dropped with a log message rather than an
        # exception.
        othello = self.example_user("othello")
        cordelia = self.example_user("cordelia")
        iago = self.example_user("iago")
        mm_address = self.send_dm_and_get_reply_address(
            othello, [cordelia, iago], reply_sender=cordelia
        )

        do_deactivate_user(othello, acting_user=None)
        do_deactivate_user(iago, acting_user=None)

        incoming_valid_message = self.build_missed_message_reply_email(
            cordelia, mm_address, "Reply with no active recipients body"
        )
        initial_last_message = self.get_last_message()
        with self.assertLogs("zerver.lib.email_mirror", level="INFO") as info_logs:
            process_message(incoming_valid_message)
        self.assertIn(
            f"INFO:zerver.lib.email_mirror:Dropping message notification email reply from user {cordelia.id} to a group direct message with no active recipients",
            info_logs.output,
        )
        self.assertEqual(initial_last_message, self.get_last_message())

    def test_receive_missed_stream_message_email_messages(self) -> None:
        # build dummy messages for message notification email reply
        # have Hamlet send a message to stream Denmark, that Othello
        # will receive a message notification email about.
        # Othello will reply via email.
        # Hamlet will see the message in the stream.
        self.subscribe(self.example_user("hamlet"), "Denmark")
        self.subscribe(self.example_user("othello"), "Denmark")
        self.login("hamlet")
        result = self.client_post(
            "/json/messages",
            {
                "type": "stream",
                "topic": "test topic",
                "content": "test_receive_missed_stream_message_email_messages",
                "to": orjson.dumps("Denmark").decode(),
            },
        )
        self.assert_json_success(result)

        user_profile = self.example_user("othello")
        usermessage = most_recent_usermessage(user_profile)

        mm_address = create_missed_message_address(user_profile, usermessage.message)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("TestMissedMessageEmailMessages body")

        incoming_valid_message["Subject"] = "TestMissedMessageEmailMessages subject"
        incoming_valid_message["From"] = user_profile.delivery_email
        incoming_valid_message["To"] = mm_address
        incoming_valid_message["Reply-to"] = user_profile.delivery_email

        with self.assert_database_query_count(16):
            process_message(incoming_valid_message)

        # confirm that Hamlet got the message
        user_profile = self.example_user("hamlet")
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "TestMissedMessageEmailMessages body")
        self.assertEqual(message.sender, self.example_user("othello"))
        self.assertEqual(message.recipient.type, Recipient.STREAM)
        self.assertEqual(message.recipient.id, usermessage.message.recipient.id)

    def test_receive_email_response_for_auth_failures(self) -> None:
        user_profile = self.example_user("hamlet")
        self.subscribe(user_profile, "announce")
        self.login("hamlet")
        result = self.client_post(
            "/json/messages",
            {
                "type": "stream",
                "topic": "test topic",
                "content": "test_receive_email_response_for_auth_failures",
                "to": orjson.dumps("announce").decode(),
            },
        )
        self.assert_json_success(result)

        stream = get_stream("announce", user_profile.realm)
        admins_group = NamedUserGroup.objects.get(
            name=SystemGroups.ADMINISTRATORS,
            realm_for_sharding=user_profile.realm,
            is_system_group=True,
        )
        do_change_stream_group_based_setting(
            stream, "can_send_message_group", admins_group, acting_user=user_profile
        )

        usermessage = most_recent_usermessage(user_profile)

        mm_address = create_missed_message_address(user_profile, usermessage.message)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("TestMissedMessageEmailMessages body")

        incoming_valid_message["Subject"] = "TestMissedMessageEmailMessages subject"
        incoming_valid_message["From"] = user_profile.delivery_email
        incoming_valid_message["To"] = mm_address
        incoming_valid_message["Reply-to"] = user_profile.delivery_email

        process_message(incoming_valid_message)

        message = most_recent_message(user_profile)

        self.assertEqual(
            message.content,
            "Error sending message to channel announce via message notification email reply:\nYou do not have permission to post in this channel.",
        )
        self.assertEqual(
            message.sender,
            get_system_bot(settings.NOTIFICATION_BOT, user_profile.realm_id),
        )

    def test_missed_stream_message_email_response_tracks_topic_change(self) -> None:
        self.subscribe(self.example_user("hamlet"), "Denmark")
        self.subscribe(self.example_user("othello"), "Denmark")
        self.login("hamlet")
        result = self.client_post(
            "/json/messages",
            {
                "type": "stream",
                "topic": "test topic",
                "content": "test_receive_missed_stream_message_email_messages",
                "to": orjson.dumps("Denmark").decode(),
            },
        )
        self.assert_json_success(result)

        user_profile = self.example_user("othello")
        usermessage = most_recent_usermessage(user_profile)

        mm_address = create_missed_message_address(user_profile, usermessage.message)

        # The mm address has been generated, now we change the topic of the message and see
        # if the response to the mm address will be correctly posted with the updated topic.
        usermessage.message.subject = "updated topic"
        usermessage.message.save(update_fields=["subject"])

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("TestMissedMessageEmailMessages body")

        incoming_valid_message["Subject"] = "TestMissedMessageEmailMessages subject"
        incoming_valid_message["From"] = user_profile.delivery_email
        incoming_valid_message["To"] = mm_address
        incoming_valid_message["Reply-to"] = user_profile.delivery_email

        process_message(incoming_valid_message)

        # confirm that Hamlet got the message
        user_profile = self.example_user("hamlet")
        message = most_recent_message(user_profile)

        self.assertEqual(message.subject, "updated topic")
        self.assertEqual(message.content, "TestMissedMessageEmailMessages body")
        self.assertEqual(message.sender, self.example_user("othello"))
        self.assertEqual(message.recipient.type, Recipient.STREAM)
        self.assertEqual(message.recipient.id, usermessage.message.recipient.id)

    def test_missed_message_email_response_from_deactivated_user(self) -> None:
        self.subscribe(self.example_user("hamlet"), "Denmark")
        self.subscribe(self.example_user("othello"), "Denmark")
        self.login("hamlet")
        result = self.client_post(
            "/json/messages",
            {
                "type": "stream",
                "topic": "test topic",
                "content": "test_receive_missed_stream_message_email_messages",
                "to": orjson.dumps("Denmark").decode(),
            },
        )
        self.assert_json_success(result)

        user_profile = self.example_user("othello")
        message = most_recent_message(user_profile)

        mm_address = create_missed_message_address(user_profile, message)

        do_deactivate_user(user_profile, acting_user=None)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("TestMissedMessageEmailMessages body")

        incoming_valid_message["Subject"] = "TestMissedMessageEmailMessages subject"
        incoming_valid_message["From"] = user_profile.delivery_email
        incoming_valid_message["To"] = mm_address
        incoming_valid_message["Reply-to"] = user_profile.delivery_email

        initial_last_message = self.get_last_message()
        process_message(incoming_valid_message)

        # Since othello is deactivated, his message shouldn't be posted:
        self.assertEqual(initial_last_message, self.get_last_message())

    def test_missed_message_email_response_from_deactivated_realm(self) -> None:
        self.subscribe(self.example_user("hamlet"), "Denmark")
        self.subscribe(self.example_user("othello"), "Denmark")
        self.login("hamlet")
        result = self.client_post(
            "/json/messages",
            {
                "type": "stream",
                "topic": "test topic",
                "content": "test_receive_missed_stream_message_email_messages",
                "to": orjson.dumps("Denmark").decode(),
            },
        )
        self.assert_json_success(result)

        user_profile = self.example_user("othello")
        message = most_recent_message(user_profile)

        mm_address = create_missed_message_address(user_profile, message)

        do_deactivate_realm(
            user_profile.realm,
            acting_user=None,
            deactivation_reason="owner_request",
            email_owners=False,
        )

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("TestMissedMessageEmailMessages body")

        incoming_valid_message["Subject"] = "TestMissedMessageEmailMessages subject"
        incoming_valid_message["From"] = user_profile.delivery_email
        incoming_valid_message["To"] = mm_address
        incoming_valid_message["Reply-to"] = user_profile.delivery_email

        initial_last_message = self.get_last_message()
        process_message(incoming_valid_message)

        # Since othello's realm is deactivated, his message shouldn't be posted:
        self.assertEqual(initial_last_message, self.get_last_message())

    def test_missed_message_email_multiple_responses(self) -> None:
        self.subscribe(self.example_user("hamlet"), "Denmark")
        self.subscribe(self.example_user("othello"), "Denmark")
        self.login("hamlet")

        result = self.client_post(
            "/json/messages",
            {
                "type": "stream",
                "topic": "test topic",
                "content": "test_receive_missed_stream_message_email_messages",
                "to": orjson.dumps("Denmark").decode(),
            },
        )
        self.assert_json_success(result)

        user_profile = self.example_user("othello")
        message = most_recent_message(user_profile)

        mm_address = create_missed_message_address(user_profile, message)
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("TestMissedMessageEmailMessages body")

        incoming_valid_message["Subject"] = "TestMissedMessageEmailMessages subject"
        incoming_valid_message["From"] = user_profile.delivery_email
        incoming_valid_message["To"] = mm_address
        incoming_valid_message["Reply-to"] = user_profile.delivery_email

        # there is no longer a usage limit.  Ensure we can send multiple times.
        for i in range(5):
            process_missed_message(mm_address, incoming_valid_message)

    def test_autoreply(self) -> None:
        self.login("hamlet")
        othello = self.example_user("othello")
        result = self.client_post(
            "/json/messages",
            {
                "type": "private",
                "content": "test_receive_missed_message_email_messages",
                "to": orjson.dumps([othello.id]).decode(),
            },
        )
        self.assert_json_success(result)

        usermessage = most_recent_usermessage(othello)

        mm_address = create_missed_message_address(othello, usermessage.message)

        incoming_autoreply = EmailMessage()
        incoming_autoreply.set_content("An auto-reply")
        incoming_autoreply["Subject"] = "TestMissedMessageEmailMessages subject"
        incoming_autoreply["From"] = self.example_email("othello")
        incoming_autoreply["To"] = mm_address
        incoming_autoreply["Reply-to"] = self.example_email("othello")
        incoming_autoreply["Auto-Submitted"] = "auto-replied"

        hamlet = self.example_user("hamlet")
        message = most_recent_message(hamlet)
        with self.assert_database_query_count(0), self.assertLogs(logger_name, level="INFO") as m:
            process_message(incoming_autoreply)
        self.assertEqual(
            m.output,
            [f"INFO:{logger_name}:Dropping auto-replied message from othello@zulip.com"],
        )

        # It should get dropped, so the most recent message is unchanged
        self.assertEqual(message, most_recent_message(hamlet))


class TestEmptyGatewaySetting(ZulipTestCase):
    def test_missed_message(self) -> None:
        self.login("othello")
        cordelia = self.example_user("cordelia")
        iago = self.example_user("iago")
        payload = dict(
            type="private",
            content="test_receive_missed_message_email_messages",
            to=orjson.dumps([cordelia.id, iago.id]).decode(),
        )
        result = self.client_post("/json/messages", payload)
        self.assert_json_success(result)

        user_profile = self.example_user("cordelia")
        usermessage = most_recent_usermessage(user_profile)
        with self.settings(EMAIL_GATEWAY_PATTERN=""):
            mm_address = create_missed_message_address(user_profile, usermessage.message)
            self.assertEqual(mm_address, FromAddress.NOREPLY)

    def test_encode_email_addr(self) -> None:
        user_profile = self.example_user("hamlet")
        stream = get_stream("Denmark", get_realm("zulip"))

        with self.settings(EMAIL_GATEWAY_PATTERN=""):
            email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
            test_address = encode_email_address(stream.name, email_token)
            self.assertEqual(test_address, "")


class TestReplyExtraction(ZulipTestCase):
    def test_is_forwarded(self) -> None:
        self.assertTrue(is_forwarded("FWD: hey"))
        self.assertTrue(is_forwarded("fwd: hi"))
        self.assertTrue(is_forwarded("[fwd] subject"))

        self.assertTrue(is_forwarded("FWD: RE:"))
        self.assertTrue(is_forwarded("Fwd: RE: fwd: re: subject"))

        self.assertFalse(is_forwarded("subject"))
        self.assertFalse(is_forwarded("RE: FWD: hi"))
        self.assertFalse(is_forwarded("AW: FWD: hi"))
        self.assertFalse(is_forwarded("SV: FWD: hi"))

    def test_reply_is_extracted_from_plain(self) -> None:
        # build dummy messages for stream
        # test valid incoming stream message is processed properly
        self.login("hamlet")
        user_profile = self.example_user("hamlet")
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)
        text = """Reply

        -----Original Message-----

        Quote"""

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content(text)

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = user_profile.delivery_email
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = user_profile.delivery_email

        process_message(incoming_valid_message)

        # Hamlet is subscribed to this stream so should see the email message from Othello.
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "Reply")

        # Don't extract if Subject indicates the email has been forwarded into the mirror:
        del incoming_valid_message["Subject"]
        incoming_valid_message["Subject"] = "FWD: TestStreamEmailMessages subject"
        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)
        self.assertEqual(message.content, text)

    def test_reply_is_extracted_from_html(self) -> None:
        # build dummy messages for stream
        # test valid incoming stream message is processed properly
        self.login("hamlet")
        user_profile = self.example_user("hamlet")
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)
        html = """
        <html>
            <body>
                <p>Reply</p>
                <blockquote>

                    <div>
                        On 11-Apr-2011, at 6:54 PM, Bob &lt;bob@example.com&gt; wrote:
                    </div>

                    <div>
                        Quote
                    </div>

                </blockquote>
            </body>
        </html>
        """

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content(html, subtype="html")

        incoming_valid_message["Subject"] = "TestStreamEmailMessages subject"
        incoming_valid_message["From"] = user_profile.delivery_email
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = user_profile.delivery_email

        process_message(incoming_valid_message)

        # Hamlet is subscribed to this stream so should see the email message from Othello.
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "Reply")

        # Don't extract if Subject indicates the email has been forwarded into the mirror:
        del incoming_valid_message["Subject"]
        incoming_valid_message["Subject"] = "FWD: TestStreamEmailMessages subject"
        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)
        self.assertEqual(message.content, convert_html_to_markdown(html))


class TestStreamEmailMessagesSubjectStripping(ZulipTestCase):
    def test_process_message_strips_subject(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("TestStreamEmailMessages body")
        incoming_valid_message["Subject"] = "Re: Fwd: Re: AW: SV: Re[12]: Test"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)
        self.assertEqual("Test", message.topic_name())

        # If after stripping we get an empty subject, it should get set to Email with no subject
        del incoming_valid_message["Subject"]
        incoming_valid_message["Subject"] = "Re: Fwd: Re: "
        process_message(incoming_valid_message)
        message = most_recent_message(user_profile)
        self.assertEqual("Email with no subject", message.topic_name())

    def test_strip_from_subject(self) -> None:
        subject_list = orjson.loads(self.fixture_data("subjects.json", type="email"))
        for subject in subject_list:
            stripped = strip_from_subject(subject["original_subject"])
            self.assertEqual(stripped, subject["stripped_subject"])

    def test_subject_added_for_every_message(self) -> None:
        hamlet = self.example_user("hamlet")
        self.login_user(hamlet)
        stream = self.subscribe(hamlet, "Denmark")

        long_subject = "S" * (MAX_TOPIC_NAME_LENGTH + 10)
        email_body = "TestStreamEmailMessages body"
        email_token = get_channel_email_token(stream, creator=hamlet, sender=hamlet)
        stream_to_address = encode_email_address(stream.name, email_token)
        stream_to_address_with_sender = encode_email_address(
            stream.name, email_token, show_sender=True
        )

        def get_incoming_valid_message(to: str, subject: str = long_subject) -> EmailMessage:
            message = EmailMessage()
            message.set_content(email_body)
            message["Subject"] = subject
            message["From"] = self.example_email("hamlet")
            message["To"] = to
            message["Reply-to"] = self.example_email("othello")
            return message

        process_message(get_incoming_valid_message(stream_to_address))
        message = most_recent_message(hamlet)
        self.assertEqual(truncate_topic(long_subject), message.topic_name())
        self.assertEqual(
            f"**Subject:** {long_subject}\n\n{email_body}",
            message.content,
        )

        process_message(get_incoming_valid_message(stream_to_address_with_sender))
        message = most_recent_message(hamlet)
        self.assertEqual(truncate_topic(long_subject), message.topic_name())
        self.assertEqual(
            f"**From:** {hamlet.delivery_email}\n**Subject:** {long_subject}\n\n{email_body}",
            message.content,
        )

        # Two different long subjects that truncate to the same topic name
        # should each still show their full subject in the body.
        subject_a = "S" * MAX_TOPIC_NAME_LENGTH + "AAAA"
        subject_b = "S" * MAX_TOPIC_NAME_LENGTH + "BBBB"
        self.assertEqual(truncate_topic(subject_a), truncate_topic(subject_b))

        for full_subject in (subject_a, subject_b):
            process_message(get_incoming_valid_message(stream_to_address, subject=full_subject))
            message = most_recent_message(hamlet)
            self.assertEqual(truncate_topic(full_subject), message.topic_name())
            self.assertEqual(
                f"**Subject:** {full_subject}\n\n{email_body}",
                message.content,
            )


# If the Content-Type header didn't specify a charset, the text content
# of the email used to not be properly found. Test that this is fixed:
class TestContentTypeUnspecifiedCharset(ZulipTestCase):
    def test_charset_not_specified(self) -> None:
        message_as_string = self.fixture_data("1.txt", type="email")
        message_as_string = message_as_string.replace(
            'Content-Type: text/plain; charset="us-ascii"', "Content-Type: text/plain"
        )
        incoming_message = email.parser.Parser(
            _class=EmailMessage, policy=email.policy.default
        ).parsestr(message_as_string)

        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        del incoming_message["To"]
        incoming_message["To"] = stream_to_address
        process_message(incoming_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "Email fixture 1.txt body")


class TestContentTypeInvalidCharset(ZulipTestCase):
    def test_unknown_charset(self) -> None:
        message_as_string = self.fixture_data("1.txt", type="email")
        message_as_string = message_as_string.replace(
            'Content-Type: text/plain; charset="us-ascii"',
            'Content-Type: text/plain; charset="bogus"',
        )
        incoming_message = email.parser.Parser(
            _class=EmailMessage, policy=email.policy.default
        ).parsestr(message_as_string)

        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        del incoming_message["To"]
        incoming_message["To"] = stream_to_address
        process_message(incoming_message)
        message = most_recent_message(user_profile)

        self.assertEqual(message.content, "Email fixture 1.txt body")

    def test_israel_encoding_alias(self) -> None:
        # in hebrew: shalom (שלום)
        hebrew_text_bytes = b"\xf9\xec\xe5\xed"

        message = EmailMessage()
        message.set_payload(hebrew_text_bytes)

        # testing exact string
        message["Content-Type"] = 'text/plain; charset="iso-8859-8-i"'

        # return the decoded string
        decoded_body = get_message_part_by_type(message, "text/plain")

        self.assertEqual(decoded_body, "שלום")


class TestEmailMirrorProcessMessageNoValidRecipient(ZulipTestCase):
    def test_process_message_no_valid_recipient(self) -> None:
        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("Test body")
        incoming_valid_message["Subject"] = "Test subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = "address@wrongdomain, address@notzulip"
        incoming_valid_message["Reply-to"] = self.example_email("othello")

        with mock.patch("zerver.lib.email_mirror.log_error") as mock_log_error:
            process_message(incoming_valid_message)
            mock_log_error.assert_called_with(
                incoming_valid_message, "Missing recipient in mirror email", None
            )


class TestEmailMirrorLogAndReport(ZulipTestCase):
    def test_log_error(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "errors")
        stream = get_stream("Denmark", user_profile.realm)
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming_valid_message = EmailMessage()
        incoming_valid_message.set_content("Test body")
        incoming_valid_message["Subject"] = "Test subject"
        incoming_valid_message["From"] = self.example_email("hamlet")
        incoming_valid_message["To"] = stream_to_address
        with self.assertLogs("zerver.lib.email_mirror", "ERROR") as error_log:
            log_error(incoming_valid_message, "test error message", stream_to_address)
        self.assertEqual(
            error_log.output,
            [
                f"ERROR:zerver.lib.email_mirror:Sender: hamlet@zulip.com\nTo: XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX@testserver <Address to stream id: {stream.id}>\ntest error message"
            ],
        )

        with self.assertLogs("zerver.lib.email_mirror", "ERROR") as error_log:
            log_error(incoming_valid_message, "test error message", None)
        self.assertEqual(
            error_log.output,
            [
                "ERROR:zerver.lib.email_mirror:Sender: hamlet@zulip.com\nTo: No recipient found\ntest error message"
            ],
        )

    def test_redact_email_address(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "errors")
        stream = get_stream("Denmark", user_profile.realm)

        # Test for a stream address:
        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)
        address = Address(addr_spec=stream_to_address)
        scrubbed_stream_address = Address(
            username="X" * len(address.username), domain=address.domain
        ).addr_spec

        error_message = "test message {}"
        error_message = error_message.format(stream_to_address)
        expected_message = "test message {} <Address to stream id: {}>"
        expected_message = expected_message.format(scrubbed_stream_address, stream.id)

        redacted_message = redact_email_address(error_message)
        self.assertEqual(redacted_message, expected_message)

        # Test for an invalid email address:
        invalid_address = "invalid@testserver"
        error_message = "test message {}"
        error_message = error_message.format(invalid_address)
        expected_message = "test message {} <Invalid address>"
        expected_message = expected_message.format("XXXXXXX@testserver")

        redacted_message = redact_email_address(error_message)
        self.assertEqual(redacted_message, expected_message)

        # Test for a missed message address:
        cordelia = self.example_user("cordelia")
        iago = self.example_user("iago")
        result = self.client_post(
            "/json/messages",
            {
                "type": "private",
                "content": "test_redact_email_message",
                "to": orjson.dumps([cordelia.email, iago.email]).decode(),
            },
        )
        self.assert_json_success(result)

        cordelia_profile = self.example_user("cordelia")
        user_message = most_recent_usermessage(cordelia_profile)
        mm_address = create_missed_message_address(user_profile, user_message.message)

        error_message = "test message {}"
        error_message = error_message.format(mm_address)
        expected_message = "test message {} <Missed message address>"
        expected_message = expected_message.format("X" * 34 + "@testserver")

        redacted_message = redact_email_address(error_message)
        self.assertEqual(redacted_message, expected_message)

        # Test if redacting correctly scrubs multiple occurrences of the address:
        error_message = "test message first occurrence: {} second occurrence: {}"
        error_message = error_message.format(stream_to_address, stream_to_address)
        expected_message = "test message first occurrence: {} <Address to stream id: {}>"
        expected_message += " second occurrence: {} <Address to stream id: {}>"
        expected_message = expected_message.format(
            scrubbed_stream_address, stream.id, scrubbed_stream_address, stream.id
        )

        redacted_message = redact_email_address(error_message)
        self.assertEqual(redacted_message, expected_message)

        # Test with EMAIL_GATEWAY_EXTRA_PATTERN_HACK:
        with self.settings(EMAIL_GATEWAY_EXTRA_PATTERN_HACK="@zulip.org"):
            stream_to_address = stream_to_address.replace("@testserver", "@zulip.org")
            scrubbed_stream_address = scrubbed_stream_address.replace("@testserver", "@zulip.org")
            error_message = "test message {}"
            error_message = error_message.format(stream_to_address)
            expected_message = "test message {} <Address to stream id: {}>"
            expected_message = expected_message.format(scrubbed_stream_address, stream.id)

            redacted_message = redact_email_address(error_message)
            self.assertEqual(redacted_message, expected_message)


class TestEmailGatewaySanitize(ZulipTestCase):
    def test_silence_email_gateway_wildcards_case_sensitive(self) -> None:
        content = (
            "hello @**all**, @**everyone**, @**stream**, @**channel**, @**topic**, "
            "`@**all**`, `hello @**all**`, ``hello @**all**``, abc@123, and @**ALL**"
        )
        expected = (
            "hello @_**all**, @_**everyone**, @_**stream**, @_**channel**, @_**topic**, "
            "`@**all**`, `hello @**all**`, ``hello @**all**``, abc@123, and @**ALL**"
        )

        self.assertEqual(silence_email_gateway_wildcards(content), expected)

    def test_silence_email_gateway_wildcards_skips_fenced_code_blocks(self) -> None:
        content = (
            "before @**all**\n```\n@**all**\n```\n~~~python\n@**everyone**\n~~~\nafter @**topic**"
        )
        expected = (
            "before @_**all**\n```\n@**all**\n```\n~~~python\n@**everyone**\n~~~\nafter @_**topic**"
        )
        self.assertEqual(silence_email_gateway_wildcards(content), expected)

    def test_silence_email_gateway_wildcards_preserves_silent_mentions(self) -> None:
        content = "hello @_**all**, @_**everyone**, @_**stream**, @_**channel**, and @_**topic**"
        self.assertEqual(silence_email_gateway_wildcards(content), content)

    def test_process_message_with_wildcard_mention_does_not_error(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")
        stream = get_stream("Denmark", user_profile.realm)

        email_token = get_channel_email_token(stream, creator=user_profile, sender=user_profile)
        stream_to_address = encode_email_address(stream.name, email_token)

        incoming = EmailMessage()
        incoming.set_content("Hello @**all**, please read @**topic**")
        incoming["Subject"] = "Test"
        incoming["From"] = self.example_email("othello")
        incoming["To"] = stream_to_address
        incoming["Reply-to"] = self.example_email("othello")

        with (
            mock.patch(
                "zerver.lib.message.num_subscribers_for_stream_id",
                return_value=Realm.WILDCARD_MENTION_THRESHOLD + 1,
            ),
            mock.patch(
                "zerver.lib.message.topic_participant_count",
                return_value=Realm.WILDCARD_MENTION_THRESHOLD + 1,
            ),
            mock.patch("zerver.lib.message.can_mention_many_users", return_value=False),
            self.assertLogs(logger_name, level="INFO") as m,
        ):
            process_message(incoming)

        self.assertEqual(
            m.output,
            [
                (
                    f"INFO:{logger_name}:Successfully processed email to "
                    f"{stream.name} ({user_profile.realm.string_id})"
                ),
            ],
        )
        message = most_recent_message(user_profile)
        self.assertEqual(message.content, "Hello @_**all**, please read @_**topic**")


class TestEmailMirrorServer(ZulipTestCase):
    def test_parse_listen_address(self) -> None:
        ipv4_wildcard = "0.0.0.0"  # noqa: S104
        with mock.patch("socket.has_dualstack_ipv6", return_value=True):
            self.assertEqual(parse_listen_address("25"), ("::", 25))
            self.assertEqual(parse_listen_address(":25"), ("::", 25))
        with mock.patch("socket.has_dualstack_ipv6", return_value=False):
            self.assertEqual(parse_listen_address("25"), (ipv4_wildcard, 25))
            self.assertEqual(parse_listen_address(":25"), (ipv4_wildcard, 25))
        self.assertEqual(parse_listen_address(f"{ipv4_wildcard}:25"), (ipv4_wildcard, 25))
        self.assertEqual(parse_listen_address("[::]:2525"), ("::", 2525))
        self.assertEqual(parse_listen_address("[2001:db8::1]:25"), ("2001:db8::1", 25))
        self.assertEqual(parse_listen_address("mail.example.com:25"), ("mail.example.com", 25))
        with self.assertRaisesRegex(
            RuntimeError, "'mail.example.com' does not have a valid port number."
        ):
            parse_listen_address("mail.example.com")
        with self.assertRaisesRegex(RuntimeError, r"'\[::\]' does not have a valid port number."):
            parse_listen_address("[::]")
        for unbracketed in ("::", "::1", "2001:db8::1"):
            with self.assertRaisesRegex(
                RuntimeError, "IPv6 addresses must be enclosed in square brackets"
            ):
                parse_listen_address(unbracketed)
        with self.assertRaisesRegex(RuntimeError, "is not a valid port, or address:port"):
            parse_listen_address(f"{ipv4_wildcard}:99999")

    def test_send_postmaster(self) -> None:
        email = EmailMessage()
        email.set_content("Hello postmaster!")
        email["Subject"] = "This goes to the postmaster"
        email["From"] = "bogus@example.com"
        email["To"] = "postmaster"
        send_to_postmaster(email)

        self.assert_length(mail.outbox, 1)
        self.assertEqual(mail.outbox[0].subject, "Mail to postmaster: This goes to the postmaster")
        self.assertEqual(mail.outbox[0].body, "")
        self.assert_length(mail.outbox[0].attachments, 1)

    def test_send_postmaster_failure(self) -> None:
        email = EmailMessage()
        email.set_content("Hello postmaster!")
        email["Subject"] = "This goes to the postmaster"
        email["From"] = "bogus@example.com"
        email["To"] = "postmaster"
        with (
            mock.patch.object(EmailBackend, "send_messages", side_effect=SMTPException("moose")),
            self.assertLogs("zerver.lib.email_mirror", "ERROR") as error_log,
        ):
            send_to_postmaster(email)
            self.assert_length(error_log.records, 1)
            self.assertEqual(error_log.records[0].levelname, "ERROR")
            self.assertEqual(
                error_log.records[0].getMessage(),
                "Error sending bounce email to ['desdemona+admin@zulip.com']",
            )
            assert error_log.records[0].exc_info is not None
            self.assertEqual(str(error_log.records[0].exc_info[1]), "moose")

        with (
            mock.patch.object(
                EmailBackend,
                "send_messages",
                side_effect=SMTPSenderRefused(
                    530, b"5.5.1 Authentication required", "noreply@testserver"
                ),
            ),
            self.assertLogs("zerver.lib.email_mirror", "ERROR") as error_log,
        ):
            send_to_postmaster(email)
            self.assert_length(error_log.output, 1)
            self.assertEqual(
                error_log.output[0].splitlines()[0],
                (
                    "ERROR:zerver.lib.email_mirror:Error sending bounce email to ['desdemona+admin@zulip.com']"
                    " with error code 530: b'5.5.1 Authentication required'"
                ),
            )

    async def handler_response(self, commands: list[str]) -> list[str]:
        responses: list[bytes] = []
        transport = mock.Mock()
        transport.get_extra_info.return_value = "other-host:1234"
        transport.write = responses.append

        protocol = SMTP(
            handler=ZulipMessageHandler(),
            hostname="testhost",
            ident="Zulip 1.2.3",
        )
        protocol.connection_made(transport)

        protocol.data_received(b"".join([c.encode() + b"\r\n" for c in commands]))

        with suppress(asyncio.CancelledError):
            assert protocol._handler_coroutine
            await protocol._handler_coroutine

        return [r.decode() for r in responses]

    @override_settings(EMAIL_GATEWAY_PATTERN="")
    async def test_unconfigured(self) -> None:
        self.assertEqual(
            await self.handler_response(
                [
                    "HELO localhost",
                    "MAIL FROM: <test@example.com>",
                    "RCPT TO: <bogus@other.example.com>",
                    "QUIT",
                ]
            ),
            [
                "220 testhost Zulip 1.2.3\r\n",
                "250 testhost\r\n",
                "250 OK\r\n",
                "550 5.1.1 Bad destination mailbox address: This server is not configured for incoming email.\r\n",
                "221 Bye\r\n",
            ],
        )

    @override_settings(EMAIL_GATEWAY_PATTERN="%s@zulip.example.com")
    async def test_handler_error(self) -> None:
        with (
            mock.patch.object(
                ZulipMessageHandler, "handle_RCPT", side_effect=Exception("Some bug")
            ) as m,
            self.assertLogs("zerver.lib.email_mirror", level="WARNING") as error_logs,
        ):
            self.assertEqual(
                await self.handler_response(
                    [
                        "HELO localhost",
                        "MAIL FROM: <test@example.com>",
                        "RCPT TO: <bogus@other.example.com>",
                        "QUIT",
                    ]
                ),
                [
                    "220 testhost Zulip 1.2.3\r\n",
                    "250 testhost\r\n",
                    "250 OK\r\n",
                    "500 Server error\r\n",
                    "221 Bye\r\n",
                ],
            )
            m.assert_called_once()
            self.assert_length(error_logs.output, 1)
            self.assertTrue("Exception: Some bug" in error_logs.output[0])

    @override_settings(EMAIL_GATEWAY_PATTERN="%s@zulip.example.com")
    async def test_handler_invalid_domain(self) -> None:
        self.assertEqual(
            await self.handler_response(
                [
                    "HELO localhost",
                    "MAIL FROM: <test@example.com>",
                    "RCPT TO: <bogus@other.example.com>",
                    "QUIT",
                ]
            ),
            [
                "220 testhost Zulip 1.2.3\r\n",
                "250 testhost\r\n",
                "250 OK\r\n",
                "550 5.1.1 Bad destination mailbox address: Address not recognized by gateway.\r\n",
                "221 Bye\r\n",
            ],
        )

    @override_settings(EMAIL_GATEWAY_PATTERN="%s@zulip.example.com")
    async def test_handler_invalid_recipient(self) -> None:
        self.assertEqual(
            await self.handler_response(
                [
                    "HELO localhost",
                    "MAIL FROM: <test@example.com>",
                    "RCPT TO: <bogus@zulip.example.com>",
                    "QUIT",
                ]
            ),
            [
                "220 testhost Zulip 1.2.3\r\n",
                "250 testhost\r\n",
                "250 OK\r\n",
                "550 5.1.1 Bad destination mailbox address: Bad stream token from email recipient bogus@zulip.example.com\r\n",
                "221 Bye\r\n",
            ],
        )

    @override_settings(EMAIL_GATEWAY_PATTERN="%s@zulip.example.com")
    async def test_handler_postmaster(self) -> None:
        for postmaster_email in ("postmaster", "postmaster@zulip.example.com"):
            self.assertEqual(
                await self.handler_response(
                    [
                        "HELO localhost",
                        "MAIL FROM: <test@example.com>",
                        f"RCPT TO: <{postmaster_email}>",
                        "DATA",
                        "From: test@example.com",
                        f"To: {postmaster_email}",
                        "Subject: Email the postmaster",
                        "",
                        "Some body!",
                        ".",
                        "QUIT",
                    ]
                ),
                [
                    "220 testhost Zulip 1.2.3\r\n",
                    "250 testhost\r\n",
                    "250 OK\r\n",
                    "250 Continue\r\n",
                    "354 End data with <CR><LF>.<CR><LF>\r\n",
                    "250 OK\r\n",
                    "221 Bye\r\n",
                ],
            )

            self.assert_length(mail.outbox, 1)
            mail.outbox = []

    @override_settings(
        EMAIL_GATEWAY_PATTERN="%s@zulip.example.com", RATE_LIMITING_MIRROR_REALM_RULES=[(10, 2)]
    )
    async def test_handler_stream_rate_limiting(self) -> None:
        stream_name = "some str"
        realm = await sync_to_async(lambda: get_realm("zulip"))()
        stream = await sync_to_async(lambda: ensure_stream(realm, stream_name, acting_user=None))()
        hamlet = await sync_to_async(lambda: self.example_user("hamlet"))()
        email_token = await sync_to_async(
            lambda: get_channel_email_token(stream, creator=hamlet, sender=hamlet)
        )()
        email_address = encode_email_address(stream.name, email_token)
        RateLimitedRealmMirror(realm).clear_history()
        now = timezone_now()
        with time_machine.travel(now, tick=False):
            for i in (1, 2):
                with mock.patch(
                    "zerver.lib.email_mirror_server.queue_json_publish_rollback_unsafe"
                ) as m:
                    await self.handler_response(
                        [
                            "HELO localhost",
                            "MAIL FROM: <test@example.com>",
                            f"RCPT TO: <{email_address}>",
                            "DATA",
                            f"From: {hamlet.delivery_email}",
                            f"To: {email_address}",
                            "Subject: Stream message",
                            "",
                            "Some body!",
                            ".",
                            "QUIT",
                        ]
                    )
                    m.assert_called_once()
            self.assertEqual(
                await self.handler_response(
                    [
                        "HELO localhost",
                        "MAIL FROM: <test@example.com>",
                        f"RCPT TO: <{email_address}>",
                        "QUIT",
                    ]
                ),
                [
                    "220 testhost Zulip 1.2.3\r\n",
                    "250 testhost\r\n",
                    "250 OK\r\n",
                    "550 4.7.0 Rate-limited due to too many emails on this realm.\r\n",
                    "221 Bye\r\n",
                ],
            )
        with (
            time_machine.travel(now + timedelta(hours=1), tick=False),
            mock.patch("zerver.lib.email_mirror_server.queue_json_publish_rollback_unsafe") as m,
        ):
            await self.handler_response(
                [
                    "HELO localhost",
                    "MAIL FROM: <test@example.com>",
                    f"RCPT TO: <{email_address}>",
                    "DATA",
                    f"From: {hamlet.delivery_email}",
                    f"To: {email_address}",
                    "Subject: Stream message",
                    "",
                    "Some body!",
                    ".",
                    "QUIT",
                ]
            )
            m.assert_called_once()

    @override_settings(EMAIL_GATEWAY_PATTERN="%s@zulip.example.com")
    async def test_handler_invalid_missedmessage(self) -> None:
        email_address = settings.EMAIL_GATEWAY_PATTERN % (generate_missed_message_token(),)
        self.assertEqual(
            await self.handler_response(
                [
                    "HELO localhost",
                    "MAIL FROM: <test@example.com>",
                    f"RCPT TO: <{email_address}>",
                    "QUIT",
                ]
            ),
            [
                "220 testhost Zulip 1.2.3\r\n",
                "250 testhost\r\n",
                "250 OK\r\n",
                "550 5.1.1 Bad destination mailbox address: Zulip notification reply address is invalid.\r\n",
                "221 Bye\r\n",
            ],
        )

    @override_settings(EMAIL_GATEWAY_PATTERN="%s@zulip.example.com")
    async def test_handler_missedmessage_denied(self) -> None:
        hamlet = await sync_to_async(lambda: self.example_user("hamlet"))()
        othello = await sync_to_async(lambda: self.example_user("othello"))()
        await sync_to_async(lambda: self.send_stream_message(hamlet, "Denmark", "Some message"))()
        mm_address = await sync_to_async(
            lambda: create_missed_message_address(othello, most_recent_message(othello))
        )()
        # Deactivate the stream so the mail bounces
        await sync_to_async(
            lambda: do_deactivate_stream(get_stream("Denmark", othello.realm), acting_user=None)
        )()
        self.assertEqual(
            await self.handler_response(
                [
                    "HELO localhost",
                    "MAIL FROM: <test@example.com>",
                    f"RCPT TO: <{mm_address}>",
                    "QUIT",
                ]
            ),
            [
                "220 testhost Zulip 1.2.3\r\n",
                "250 testhost\r\n",
                "250 OK\r\n",
                "550 5.7.1 Permission denied: Not authorized to send to channel 'Denmark'\r\n",
                "221 Bye\r\n",
            ],
        )

    @override_settings(EMAIL_GATEWAY_PATTERN="%s@zulip.example.com")
    async def test_handler_missedmessage_deactivated_user(self) -> None:
        othello = await sync_to_async(lambda: self.example_user("othello"))()
        usermessage = await sync_to_async(lambda: most_recent_usermessage(othello))()
        mm_address = await sync_to_async(
            lambda: create_missed_message_address(othello, usermessage.message)
        )()
        await sync_to_async(lambda: do_deactivate_user(othello, acting_user=None))()
        self.assertEqual(
            await self.handler_response(
                [
                    "HELO localhost",
                    "MAIL FROM: <test@example.com>",
                    f"RCPT TO: <{mm_address}>",
                    "QUIT",
                ]
            ),
            [
                "220 testhost Zulip 1.2.3\r\n",
                "250 testhost\r\n",
                "250 OK\r\n",
                "550 5.7.1 Permission denied: Sending user is not active. Ignoring this message notification email.\r\n",
                "221 Bye\r\n",
            ],
        )

    @override_settings(EMAIL_GATEWAY_PATTERN="%s@zulip.example.com")
    async def test_handler_missedmessage(self) -> None:
        othello = await sync_to_async(lambda: self.example_user("othello"))()
        usermessage = await sync_to_async(lambda: most_recent_usermessage(othello))()
        mm_address = await sync_to_async(
            lambda: create_missed_message_address(othello, usermessage.message)
        )()
        with mock.patch("zerver.lib.email_mirror_server.queue_json_publish_rollback_unsafe") as m:
            self.assertEqual(
                await self.handler_response(
                    [
                        "HELO localhost",
                        "MAIL FROM: <test@example.com>",
                        f"RCPT TO: <{mm_address}>",
                        "DATA",
                        f"From: {othello.delivery_email}",
                        f"To: {mm_address}",
                        "Subject: Missed-message reply",
                        "",
                        "Some body!",
                        ".",
                        "QUIT",
                    ]
                ),
                [
                    "220 testhost Zulip 1.2.3\r\n",
                    "250 testhost\r\n",
                    "250 OK\r\n",
                    "250 Continue\r\n",
                    "354 End data with <CR><LF>.<CR><LF>\r\n",
                    "250 OK\r\n",
                    "221 Bye\r\n",
                ],
            )
            message_lines = (
                f"From: {othello.delivery_email}",
                f"To: {mm_address}",
                "Subject: Missed-message reply",
                "X-Peer: other-host:1234",
                "X-MailFrom: test@example.com",
                f"X-RcptTo: {mm_address}",
                "",
                "Some body!",
            )
            m.assert_called_once_with(
                "email_mirror",
                {
                    "rcpt_to": mm_address,
                    "msg_base64": base64.b64encode(
                        b"".join([line.encode() + b"\n" for line in message_lines])
                    ).decode(),
                },
            )

    @override_settings(EMAIL_GATEWAY_PATTERN="%s@zulip.example.com")
    async def test_handler_stream(self) -> None:
        stream_name = "some str"
        realm = await sync_to_async(lambda: get_realm("zulip"))()
        stream = await sync_to_async(lambda: ensure_stream(realm, stream_name, acting_user=None))()
        hamlet = await sync_to_async(lambda: self.example_user("hamlet"))()
        email_gateway_bot = await sync_to_async(
            lambda: get_system_bot(settings.EMAIL_GATEWAY_BOT, realm.id)
        )()
        for sender in (hamlet, email_gateway_bot):
            email_token = await sync_to_async(
                lambda sender: get_channel_email_token(stream, creator=hamlet, sender=sender)
            )(sender)
            email_address = encode_email_address(stream.name, email_token)
            with mock.patch(
                "zerver.lib.email_mirror_server.queue_json_publish_rollback_unsafe"
            ) as m:
                self.assertEqual(
                    await self.handler_response(
                        [
                            "HELO localhost",
                            "MAIL FROM: <test@example.com>",
                            f"RCPT TO: <{email_address}>",
                            "DATA",
                            f"From: {hamlet.delivery_email}",
                            f"To: {email_address}",
                            "Subject: Stream message",
                            "",
                            "Some body!",
                            ".",
                            "QUIT",
                        ]
                    ),
                    [
                        "220 testhost Zulip 1.2.3\r\n",
                        "250 testhost\r\n",
                        "250 OK\r\n",
                        "250 Continue\r\n",
                        "354 End data with <CR><LF>.<CR><LF>\r\n",
                        "250 OK\r\n",
                        "221 Bye\r\n",
                    ],
                )
                message_lines = (
                    f"From: {hamlet.delivery_email}",
                    f"To: {email_address}",
                    "Subject: Stream message",
                    "X-Peer: other-host:1234",
                    "X-MailFrom: test@example.com",
                    f"X-RcptTo: {email_address}",
                    "",
                    "Some body!",
                )
                m.assert_called_once_with(
                    "email_mirror",
                    {
                        "rcpt_to": email_address,
                        "msg_base64": base64.b64encode(
                            b"".join([line.encode() + b"\n" for line in message_lines])
                        ).decode(),
                    },
                )

    @override_settings(EMAIL_GATEWAY_PATTERN="%s@zulip.example.com")
    async def test_handler_stream_deactivated(self) -> None:
        stream_name = "some str"
        realm = await sync_to_async(lambda: get_realm("zulip"))()
        stream = await sync_to_async(lambda: ensure_stream(realm, stream_name, acting_user=None))()
        hamlet = await sync_to_async(lambda: self.example_user("hamlet"))()
        email_token = await sync_to_async(
            lambda: get_channel_email_token(stream, creator=hamlet, sender=hamlet)
        )()
        email_address = encode_email_address(stream.name, email_token)

        # Deactivate the stream so the mail bounces
        await sync_to_async(lambda: do_deactivate_stream(stream, acting_user=None))()

        self.assertEqual(
            await self.handler_response(
                [
                    "HELO localhost",
                    "MAIL FROM: <test@example.com>",
                    f"RCPT TO: <{email_address}>",
                    "QUIT",
                ]
            ),
            [
                "220 testhost Zulip 1.2.3\r\n",
                "250 testhost\r\n",
                "250 OK\r\n",
                "550 5.7.1 Permission denied: Not authorized to send to channel 'some str'\r\n",
                "221 Bye\r\n",
            ],
        )

    @override_settings(EMAIL_GATEWAY_PATTERN="%s@zulip.example.com")
    async def test_handler_stream_deactivated_user(self) -> None:
        stream_name = "some str"
        realm = await sync_to_async(lambda: get_realm("zulip"))()
        stream = await sync_to_async(lambda: ensure_stream(realm, stream_name, acting_user=None))()
        hamlet = await sync_to_async(lambda: self.example_user("hamlet"))()
        email_token = await sync_to_async(
            lambda: get_channel_email_token(stream, creator=hamlet, sender=hamlet)
        )()
        email_address = encode_email_address(stream.name, email_token)

        await sync_to_async(lambda: do_deactivate_user(hamlet, acting_user=None))()

        self.assertEqual(
            await self.handler_response(
                [
                    "HELO localhost",
                    "MAIL FROM: <test@example.com>",
                    f"RCPT TO: <{email_address}>",
                    "QUIT",
                ]
            ),
            [
                "220 testhost Zulip 1.2.3\r\n",
                "250 testhost\r\n",
                "250 OK\r\n",
                "550 5.7.1 Permission denied: Sending user is not active. Ignoring this channel message email.\r\n",
                "221 Bye\r\n",
            ],
        )
