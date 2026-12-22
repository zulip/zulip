import encodings.aliases
import logging
import re
import secrets
import sys
from collections.abc import Iterator
from email.errors import MissingHeaderBodySeparatorDefect
from email.headerregistry import Address, AddressHeader, HeaderRegistry
from email.message import EmailMessage, MIMEPart
from email.parser import BytesParser
from email.policy import EmailPolicy
from email.utils import parseaddr
from re import Match

from django.conf import settings
from django.db.models import Q
from django.utils.translation import gettext as _
from typing_extensions import override

from zerver.actions.message_send import (
    check_send_message,
    internal_send_group_direct_message,
    internal_send_private_message,
    internal_send_stream_message,
)
from zerver.lib.compose_reply import truncate_quote_content
from zerver.lib.display_recipient import get_display_recipient
from zerver.lib.email_mirror_helpers import (
    ZulipEmailForwardError,
    ZulipEmailForwardUserError,
    decode_email_address,
    get_email_gateway_message_string_from_address,
)
from zerver.lib.exceptions import JsonableError, RateLimitedError
from zerver.lib.markdown import get_markdown_link_for_url
from zerver.lib.markdown.fenced_code import FENCE_RE, close_unclosed_fences, wrap_in_quote_block
from zerver.lib.markdown.from_html import convert_html_to_markdown
from zerver.lib.mention import BEFORE_MENTION_ALLOWED_REGEX, stream_wildcards, topic_wildcards
from zerver.lib.message import normalize_body, truncate_topic
from zerver.lib.rate_limiter import RateLimitedObject
from zerver.lib.send_email import FromAddress
from zerver.lib.streams import access_stream_for_send_message
from zerver.lib.string_validation import is_character_printable
from zerver.lib.upload import upload_message_attachment
from zerver.models import (
    ChannelEmailAddress,
    Message,
    MissedMessageEmailAddress,
    Realm,
    Recipient,
    Stream,
    UserProfile,
)
from zerver.models.clients import get_client
from zerver.models.constants import MAX_TOPIC_NAME_LENGTH
from zerver.models.streams import StreamTopicsPolicyEnum, get_stream_by_id_in_realm
from zerver.models.users import get_system_bot
from zproject.backends import is_user_active

if sys.version_info < (3, 14):  # nocoverage
    # https://github.com/python/cpython/issues/62824
    encodings.aliases.aliases.update(
        {
            "iso_8859_8_i": "iso8859_8",
            "iso_8859_8_e": "iso8859_8",
        }
    )

logger = logging.getLogger(__name__)


def redact_email_address(error_message: str) -> str:
    if not settings.EMAIL_GATEWAY_EXTRA_PATTERN_HACK:
        domain = Address(addr_spec=settings.EMAIL_GATEWAY_PATTERN).domain
    else:
        # EMAIL_GATEWAY_EXTRA_PATTERN_HACK is of the form '@example.com'
        domain = settings.EMAIL_GATEWAY_EXTRA_PATTERN_HACK.removeprefix("@")

    def redact(address_match: Match[str]) -> str:
        email_address = address_match[0]
        # Annotate basic info about the address before scrubbing:
        if is_missed_message_address(email_address):
            annotation = " <Missed message address>"
        else:
            try:
                target_stream_id = decode_stream_email_address(email_address)[0].channel_id
                annotation = f" <Address to stream id: {target_stream_id}>"
            except ZulipEmailForwardError:
                annotation = " <Invalid address>"

        # Scrub the address from the message, to the form XXXXX@example.com:
        return "X" * len(address_match[1]) + address_match[2] + annotation

    return re.sub(rf"\b(\S*?)(@{re.escape(domain)})", redact, error_message)


def log_error(email_message: EmailMessage, error_message: str, to: str | None) -> None:
    recipient = to or "No recipient found"
    error_message = "Sender: {}\nTo: {}\n{}".format(
        email_message.get("From"), recipient, error_message
    )

    error_message = redact_email_address(error_message)
    logger.error(error_message)


# Temporary missed message addresses


def generate_missed_message_token() -> str:
    return "mm" + secrets.token_hex(16)


def is_missed_message_address(address: str) -> bool:
    try:
        msg_string = get_email_gateway_message_string_from_address(address)
    except ZulipEmailForwardError:
        return False

    return is_mm_32_format(msg_string)


def is_mm_32_format(msg_string: str | None) -> bool:
    """
    Missed message strings are formatted with a little "mm" prefix
    followed by a randomly generated 32-character string.
    """
    return msg_string is not None and msg_string.startswith("mm") and len(msg_string) == 34


def get_missed_message_token_from_address(address: str) -> str:
    msg_string = get_email_gateway_message_string_from_address(address)

    if not is_mm_32_format(msg_string):
        raise ZulipEmailForwardError("Could not parse missed message address")

    return msg_string


def get_usable_missed_message_address(address: str) -> MissedMessageEmailAddress:
    token = get_missed_message_token_from_address(address)
    try:
        mm_address = MissedMessageEmailAddress.objects.select_related(
            "user_profile",
            "user_profile__realm",
            "message",
            "message__sender",
            "message__recipient",
        ).get(email_token=token)
    except MissedMessageEmailAddress.DoesNotExist:
        raise ZulipEmailForwardError("Zulip notification reply address is invalid.")

    return mm_address


def create_missed_message_address(user_profile: UserProfile, message: Message) -> str:
    # If the email gateway isn't configured, we specify a reply
    # address, since there's no useful way for the user to reply into
    # Zulip.
    if settings.EMAIL_GATEWAY_PATTERN == "":
        return FromAddress.NOREPLY

    mm_address = MissedMessageEmailAddress.objects.create(
        message=message,
        user_profile=user_profile,
        email_token=generate_missed_message_token(),
    )
    return str(mm_address)


def construct_zulip_body(
    message: EmailMessage,
    subject: str,
    realm: Realm,
    *,
    sender: UserProfile,
    show_sender: bool = False,
    include_quotes: bool = False,
    include_footer: bool = False,
    prefer_text: bool = True,
    subject_in_body: bool = False,
) -> str:
    decode_attached_emails(message)
    postamble = extract_and_upload_attachments(message, realm, sender)
    body = extract_email_text(
        message,
        realm,
        include_quotes=include_quotes,
        prefer_text=prefer_text,
        include_footer=include_footer,
        # The attachments are still worth posting, with a placeholder
        # for the body.
        allow_empty_body=postamble != "",
    )

    if not body.rstrip():
        body = "(No email body)"
    if not body.endswith("\n"):
        body += "\n"

    preamble = ""
    if show_sender:
        from_address = str(message.get("From", ""))
        preamble = f"**From:** {from_address}\n"
    if subject_in_body:
        preamble += f"**Subject:** {subject}\n"
    if preamble != "":
        preamble += "\n"

    if postamble != "":
        postamble = "\n" + postamble

    # Truncate the content ourselves, to ensure that the attachments
    # all make it into the body-as-posted, outside of any code block
    # that the cut leaves open.
    body = truncate_quote_content(
        body,
        settings.MAX_MESSAGE_LENGTH - len(preamble) - len(postamble),
        default_language=realm.default_code_block_language,
    )
    return preamble + body + postamble


## Sending the Zulip ##


EMAIL_WILDCARD_ALTERNATION = "|".join(
    sorted(stream_wildcards | topic_wildcards, key=len, reverse=True)
)
EMAIL_WILDCARD_RE = re.compile(
    rf"(?P<code>(?P<ticks>`+)(?:(?!(?P=ticks)).)+?(?P=ticks))"
    rf"|{BEFORE_MENTION_ALLOWED_REGEX}@\*\*(?P<wildcard>{EMAIL_WILDCARD_ALTERNATION})\*\*",
)


def _replace_email_wildcard(match: Match[str]) -> str:
    code = match.group("code")
    if code is not None:
        return code
    return f"@_**{match.group('wildcard')}**"


def silence_email_gateway_wildcards(content: str) -> str:
    lines = content.split("\n")
    output = []
    open_fence: str | None = None
    for line in lines:
        m = FENCE_RE.match(line)
        if m:
            fence = m.group("fence")
            if open_fence is None:
                open_fence = fence
            elif fence[0] == open_fence[0] and len(fence) >= len(open_fence):
                open_fence = None
            output.append(line)
        elif open_fence is not None:
            output.append(line)
        else:
            output.append(EMAIL_WILDCARD_RE.sub(_replace_email_wildcard, line))
    return "\n".join(output)


def send_zulip(sender: UserProfile, stream: Stream, topic_name: str, content: str) -> None:
    silenced_content = silence_email_gateway_wildcards(content)
    internal_send_stream_message(
        sender,
        stream,
        truncate_topic(topic_name),
        normalize_body(silenced_content),
        email_gateway=True,
    )


def send_mm_reply_to_stream(
    user_profile: UserProfile, stream: Stream, topic_name: str, body: str
) -> None:
    try:
        check_send_message(
            sender=user_profile,
            client=get_client("Internal"),
            recipient_type_name="stream",
            message_to=[stream.id],
            topic_name=topic_name,
            message_content=body,
        )
    except JsonableError as error:
        error_message = _(
            "Error sending message to channel {channel_name} via message notification email reply:\n{error_message}"
        ).format(channel_name=stream.name, error_message=error.msg)
        internal_send_private_message(
            get_system_bot(settings.NOTIFICATION_BOT, user_profile.realm_id),
            user_profile,
            error_message,
        )


def iter_non_multipart_parts(part: MIMEPart) -> Iterator[MIMEPart]:
    # Only multipart containers are searched, so the parts of an
    # attached email (message/rfc822 or message/global) are not taken
    # as this email's own.
    if part.get_content_maintype() == "multipart":
        for subpart in part.iter_parts():
            yield from iter_non_multipart_parts(subpart)
    else:
        yield part


def iter_body_candidates(message: EmailMessage) -> Iterator[MIMEPart]:
    for part in iter_non_multipart_parts(message):
        # Parts with a filename are attachments, not this email's body.
        if not part.get_filename():
            yield part


def get_message_part_by_type(message: EmailMessage, content_type: str) -> str | None:
    for part in iter_body_candidates(message):
        if part.get_content_type() == content_type:
            content = part.get_payload(decode=True)
            assert isinstance(content, bytes)

            charset = part.get_content_charset()
            if charset is None:
                # If no charset has been specified in the header, assume us-ascii,
                # by RFC6657: https://tools.ietf.org/html/rfc6657
                charset = "us-ascii"

            try:
                return content.decode(charset, errors="ignore")
            except LookupError:
                # The RFCs do not define how to handle unknown charsets,
                # but treating as US-ASCII seems reasonable.
                return content.decode("us-ascii", errors="ignore")

    return None


# Treats every header as unstructured text, since parsing an address
# header like From raises on some malformed values.
UNSTRUCTURED_HEADER_POLICY = EmailPolicy(header_factory=HeaderRegistry(use_default_map=False))


def get_attached_email(part: MIMEPart) -> EmailMessage | None:
    if part.get_content_type() not in ["message/rfc822", "message/global"]:
        return None
    attached_email = next(part.iter_parts(), None)
    if not isinstance(attached_email, EmailMessage):
        return None
    return attached_email


def decode_attached_emails(message: EmailMessage) -> None:
    # message/global parts can be encoded (RFC 6532), and some email
    # clients encode message/rfc822 parts too, though RFC 2046 doesn't
    # allow it. Python parses the encoded text as the attached email,
    # so replace that with the email parsed from the decoded text.
    for part in message.walk():
        attached_email = get_attached_email(part)
        content_transfer_encoding = str(part.get("Content-Transfer-Encoding", "7bit")).lower()
        if attached_email is None or content_transfer_encoding in ["7bit", "8bit", "binary"]:
            continue
        if content_transfer_encoding == "base64" and len(attached_email.keys()) > 0:
            # Base64 text has no colons, so text that Python parsed
            # headers from isn't actually encoded, despite its label.
            continue

        encoded_text = attached_email.as_string(policy=UNSTRUCTURED_HEADER_POLICY)
        if any(
            isinstance(defect, MissingHeaderBodySeparatorDefect)
            for defect in attached_email.defects
        ):
            # An encoded line break in a header, such as a
            # quoted-printable soft line break, ended the headers early,
            # so regenerating the text added a blank line after them.
            headers, separator, rest = encoded_text.partition("\n\n")
            if separator:
                encoded_text = headers + "\n" + rest
        encoded_email = MIMEPart()
        encoded_email["Content-Transfer-Encoding"] = content_transfer_encoding
        encoded_email.set_payload(encoded_text)
        decoded_text = encoded_email.get_payload(decode=True)
        assert isinstance(decoded_text, bytes)

        # The decoded email is walked next, so any email attached to
        # it is decoded too.
        del part["Content-Transfer-Encoding"]
        part.set_payload(
            [BytesParser(_class=EmailMessage, policy=part.policy).parsebytes(decoded_text)]
        )


def is_inline(part: MIMEPart) -> bool:
    # Email clients attach an email as a file, such as when forwarding
    # it as an attachment, while Mailman wraps a mailing list post
    # inline.
    return part.get_content_disposition() != "attachment" and part.get_filename() is None


def extract_email_text(
    message: EmailMessage,
    realm: Realm,
    *,
    include_quotes: bool,
    prefer_text: bool,
    include_footer: bool,
    allow_empty_body: bool,
) -> str:
    """Returns the text of the email's body and of the emails attached
    to it. Like extract_body, rejects an email whose body and attached
    emails are all empty, unless allow_empty_body is set.
    """
    parts = list(iter_non_multipart_parts(message))
    attached_emails = [
        (part, attached_email)
        for part in parts
        if (attached_email := get_attached_email(part)) is not None
    ]
    body = extract_body(
        message,
        include_quotes,
        prefer_text,
        allow_empty_body=allow_empty_body or len(attached_emails) > 0,
    )
    # Remove null characters, since Zulip will reject
    body = body.replace("\x00", "")
    if not include_footer:
        body = filter_footer(body)

    # A mailing list post that Mailman wrapped for DMARC is an inline
    # attached email. It's posted unquoted, as the email's text, if the
    # email has no body of its own or starts with the post, which
    # Mailman follows with the list's footer.
    if (
        len(attached_emails) == 1
        and is_inline(attached_emails[0][0])
        and (body.strip() == "" or attached_emails[0][0] is parts[0])
    ):
        sections = [
            extract_email_text(
                attached_emails[0][1],
                realm,
                include_quotes=include_quotes,
                prefer_text=prefer_text,
                include_footer=include_footer,
                allow_empty_body=True,
            ),
            body,
        ]
    else:
        sections = [
            body,
            *(
                quote_attached_email(
                    attached_email,
                    realm,
                    include_quotes=include_quotes,
                    prefer_text=prefer_text,
                    include_footer=include_footer,
                )
                for _, attached_email in attached_emails
            ),
        ]

    text = "\n\n".join(
        # Close any code block that a section leaves open, so that what
        # comes after it, like the next section or the attachment links,
        # isn't posted inside it.
        close_unclosed_fences(section.rstrip(), realm.default_code_block_language)
        for section in sections
        if section.strip()
    )
    if text == "" and len(attached_emails) > 0 and not allow_empty_body:
        # extract_body allowed an empty body only because of the
        # attached emails, which turned out to be empty too.
        raise ZulipEmailForwardUserError("Email has no nonempty body sections; ignoring.")
    return text


def get_header_text(message: EmailMessage, name: str) -> str:
    for header_name, value in message.raw_items():
        if header_name.lower() == name.lower():
            text = str(UNSTRUCTURED_HEADER_POLICY.header_fetch_parse(header_name, value))
            # A decoded header can contain line breaks, which would let
            # the rest of its value start a new Markdown block, like a
            # heading, and null characters, which Zulip rejects.
            return " ".join(text.replace("\x00", "").split())
    return ""


def quote_attached_email(
    attached_email: EmailMessage,
    realm: Realm,
    *,
    include_quotes: bool,
    prefer_text: bool,
    include_footer: bool,
) -> str:
    header_lines = [
        f"**{header}:** {value}"
        for header in ["From", "Subject"]
        if (value := get_header_text(attached_email, header)) != ""
    ]
    text = extract_email_text(
        attached_email,
        realm,
        include_quotes=include_quotes,
        prefer_text=prefer_text,
        include_footer=include_footer,
        allow_empty_body=True,
    )
    content = "\n\n".join(section for section in ["\n".join(header_lines), text] if section)
    if content == "":
        return ""
    return wrap_in_quote_block(content, default_language=realm.default_code_block_language)


def extract_body(
    message: EmailMessage,
    include_quotes: bool = False,
    prefer_text: bool = True,
    *,
    allow_empty_body: bool,
) -> str:
    plaintext_content = extract_plaintext_body(message, include_quotes)
    html_content = extract_html_body(message, include_quotes)

    if not plaintext_content and not html_content and allow_empty_body:
        return ""
    if plaintext_content is None and html_content is None:
        logger.warning("Content types: %s", [part.get_content_type() for part in message.walk()])
        raise ZulipEmailForwardUserError("Unable to find plaintext or HTML message body")
    if not plaintext_content and not html_content:
        raise ZulipEmailForwardUserError("Email has no nonempty body sections; ignoring.")

    if prefer_text:
        if plaintext_content:
            return plaintext_content
        else:
            assert html_content  # Needed for mypy. Ensured by the validating block above.
            return html_content
    else:
        if html_content:
            return html_content
        else:
            assert plaintext_content  # Needed for mypy. Ensured by the validating block above.
            return plaintext_content


talon_initialized = False


def extract_plaintext_body(message: EmailMessage, include_quotes: bool = False) -> str | None:
    import talon

    global talon_initialized
    if not talon_initialized:
        talon.init()
        talon_initialized = True

    plaintext_content = get_message_part_by_type(message, "text/plain")
    if plaintext_content is not None:
        if include_quotes:
            return plaintext_content
        else:
            return talon.quotations.extract_from_plain(plaintext_content)
    else:
        return None


def extract_html_body(message: EmailMessage, include_quotes: bool = False) -> str | None:
    import talon

    global talon_initialized
    if not talon_initialized:  # nocoverage
        talon.init()
        talon_initialized = True

    html_content = get_message_part_by_type(message, "text/html")
    if html_content is not None:
        if include_quotes:
            return convert_html_to_markdown(html_content)
        else:
            return convert_html_to_markdown(talon.quotations.extract_from_html(html_content))
    else:
        return None


def filter_footer(text: str) -> str:
    # Try to filter out obvious footers.
    lines = text.split("\n")
    footer_separator_indexes = [i for i, line in enumerate(lines) if line.strip() == "--"]
    if len(footer_separator_indexes) != 1:
        # Be conservative and don't try to scrub content if there
        # isn't a trivial footer structure.
        return text

    return "\n".join(lines[: footer_separator_indexes[0]]).strip()


def extract_and_upload_attachments(message: EmailMessage, realm: Realm, sender: UserProfile) -> str:
    attachment_links = []
    for part in message.walk():
        content_type = part.get_content_type()
        filename = part.get_filename()
        # Attached emails are posted as text by extract_email_text, not
        # uploaded.
        if filename and get_attached_email(part) is None:
            attachment = part.get_payload(decode=True)
            if isinstance(attachment, bytes):
                upload_url, filename = upload_message_attachment(
                    filename,
                    content_type,
                    attachment,
                    sender,
                    target_realm=realm,
                )
                formatted_link = get_markdown_link_for_url(filename, upload_url)
                attachment_links.append(formatted_link)
            else:
                logger.warning(
                    "Payload is not bytes (invalid attachment %s in message from %s).",
                    filename,
                    message.get("From"),
                )

    return "\n".join(attachment_links)


def decode_stream_email_address(email: str) -> tuple[ChannelEmailAddress, dict[str, bool]]:
    token, options = decode_email_address(email)

    try:
        channel_email_address = ChannelEmailAddress.objects.select_related(
            "channel", "sender", "creator", "realm"
        ).get(email_token=token)
    except ChannelEmailAddress.DoesNotExist:
        raise ZulipEmailForwardError("Bad stream token from email recipient " + email)

    return channel_email_address, options


def find_emailgateway_recipient(message: EmailMessage) -> str:
    # We can't use Delivered-To; if there is a X-Gm-Original-To
    # it is more accurate, so try to find the most-accurate
    # recipient list in descending priority order
    recipient_headers = [
        "X-Gm-Original-To",
        "Delivered-To",
        "Envelope-To",
        "Resent-To",
        "Resent-CC",
        "To",
        "CC",
    ]

    pattern_parts = [re.escape(part) for part in settings.EMAIL_GATEWAY_PATTERN.split("%s")]
    match_email_re = re.compile(r".*?".join(pattern_parts))

    for header_name in recipient_headers:
        for header_value in message.get_all(header_name, []):
            if isinstance(header_value, AddressHeader):
                emails = [addr.addr_spec for addr in header_value.addresses]
            else:
                emails = [parseaddr(str(header_value))[1]]

            for email in emails:
                if match_email_re.match(email):
                    return email

    raise ZulipEmailForwardError("Missing recipient in mirror email")


def strip_from_subject(subject: str) -> str:
    # strips RE and FWD from the subject
    # from: https://stackoverflow.com/questions/9153629/regex-code-for-removing-fwd-re-etc-from-email-subject
    reg = r"([\[\(] *)?\b(RE|AW|SV|FWD?) *(\[\d+\])?([-:;)\]][ :;\])-]*|$)|\]+ *$"
    stripped = re.sub(reg, "", subject, flags=re.IGNORECASE | re.MULTILINE)
    return stripped.strip()


def is_forwarded(subject: str) -> bool:
    # regex taken from strip_from_subject, we use it to detect various forms
    # of FWD at the beginning of the subject.
    reg = r"([\[\(] *)?\b(FWD?) *([-:;)\]][ :;\])-]*|$)|\]+ *$"
    return bool(re.match(reg, subject, flags=re.IGNORECASE))


def check_access_for_channel_email_address(channel_email_address: ChannelEmailAddress) -> None:
    channel = channel_email_address.channel
    sender = channel_email_address.sender
    creator = channel_email_address.creator
    realm = channel_email_address.realm
    email_gateway_bot = get_system_bot(settings.EMAIL_GATEWAY_BOT, realm.id)

    if sender.id == email_gateway_bot.id and creator is not None:
        user_for_access_check = creator
    else:
        user_for_access_check = sender

    if not is_user_active(user_for_access_check):
        raise JsonableError(_("Sending user is not active. Ignoring this channel message email."))

    # Raises JsonableError on permission denied
    access_stream_for_send_message(user_for_access_check, channel, forwarder_user_profile=None)


def process_stream_message(to: str, message: EmailMessage) -> None:
    subject_header = message.get("Subject", "")

    channel_email_address, options = decode_stream_email_address(to)
    channel = channel_email_address.channel
    sender = channel_email_address.sender
    realm = channel_email_address.realm
    try:
        check_access_for_channel_email_address(channel_email_address)
    except JsonableError as e:
        logger.info("Failed to process email to %s (%s): %s", channel.name, realm.string_id, e)
        return

    # Don't remove quotations if message is forwarded, unless otherwise specified:
    if "include_quotes" not in options:
        options["include_quotes"] = is_forwarded(subject_header)

    subject = strip_from_subject(subject_header)
    # We don't want to reject email messages with disallowed characters in the Subject,
    # so we just remove them to make it a valid Zulip topic name.
    subject = "".join([char for char in subject if is_character_printable(char)])
    if channel.topics_policy == StreamTopicsPolicyEnum.empty_topic_only.value:
        options["subject_in_body"] = True
        topic = ""
    elif subject == "":
        topic = _("Email with no subject")
    else:
        topic = subject

    if len(subject) > MAX_TOPIC_NAME_LENGTH:
        options["subject_in_body"] = True

    body = construct_zulip_body(message, subject, realm, sender=sender, **options)
    send_zulip(sender, channel, topic, body)
    logger.info(
        "Successfully processed email to %s (%s)",
        channel.name,
        realm.string_id,
    )


def process_missed_message(to: str, message: EmailMessage) -> None:
    auto_submitted = message.get("Auto-Submitted", "")
    if auto_submitted in ("auto-replied", "auto-generated"):
        logger.info("Dropping %s message from %s", auto_submitted, message.get("From"))
        return

    mm_address = get_usable_missed_message_address(to)
    mm_address.increment_times_used()

    user_profile = mm_address.user_profile
    topic_name = mm_address.message.topic_name()
    recipient = mm_address.message.recipient

    if not is_user_active(user_profile):
        logger.warning("Sending user is not active. Ignoring this message notification email.")
        return

    body = construct_zulip_body(message, topic_name, user_profile.realm, sender=user_profile)

    if recipient.type == Recipient.STREAM:
        stream = get_stream_by_id_in_realm(recipient.type_id, user_profile.realm)
        send_mm_reply_to_stream(user_profile, stream, topic_name, body)
        recipient_str = stream.name
    elif recipient.type == Recipient.DIRECT_MESSAGE_GROUP:
        display_recipient = get_display_recipient(recipient)
        # Drop members who have been deactivated, matching the check in
        # validate_recipient_user_profiles. The web app blocks composing
        # to such a group entirely, but the email gateway can receive
        # replies to notification emails that predate the deactivation.
        user_ids = [user_dict["id"] for user_dict in display_recipient]
        emails = list(
            UserProfile.objects.filter(id__in=user_ids)
            .filter(Q(is_active=True) | Q(is_mirror_dummy=True))
            .values_list("email", flat=True)
        )
        if len(emails) <= 1:
            # Everyone but the sender (whom we verified active above)
            # has been deactivated; there is nobody left to receive
            # the reply.
            logger.info(
                "Dropping message notification email reply from user %s to a group direct message with no active recipients",
                user_profile.id,
            )
            return
        recipient_str = ", ".join(emails)
        internal_send_group_direct_message(user_profile.realm, user_profile, body, emails=emails)
    else:
        raise AssertionError("Invalid recipient type!")

    logger.info(
        "Successfully processed email from user %s to %s",
        user_profile.id,
        recipient_str,
    )


def process_message(message: EmailMessage, rcpt_to: str | None = None) -> None:
    to: str | None = None

    try:
        if rcpt_to is not None:
            to = rcpt_to
        else:
            to = find_emailgateway_recipient(message)

        if is_missed_message_address(to):
            process_missed_message(to, message)
        else:
            process_stream_message(to, message)
    except ZulipEmailForwardUserError as e:
        # TODO: notify sender of error, retry if appropriate.
        logger.info(e.args[0])
    except ZulipEmailForwardError as e:
        log_error(message, e.args[0], to)


def validate_to_address(address: str, rate_limit: bool = True) -> None:
    if is_missed_message_address(address):
        mm_address = get_usable_missed_message_address(address)
        if not is_user_active(mm_address.user_profile):
            raise JsonableError(
                _("Sending user is not active. Ignoring this message notification email.")
            )
        if mm_address.message.recipient.type == Recipient.STREAM:
            # ACL's on DMs are harder to apply simply, so we
            # just check channel messages.
            access_stream_for_send_message(
                mm_address.user_profile,
                get_stream_by_id_in_realm(
                    mm_address.message.recipient.type_id,
                    mm_address.user_profile.realm,
                ),
                forwarder_user_profile=None,
            )
    else:
        channel_email = decode_stream_email_address(address)[0]
        if rate_limit:
            # Only channel email addresses are rate-limited, since
            # they are likely to be used as the destination for
            # mails from automated systems.
            rate_limit_mirror_by_realm(channel_email.realm)
        check_access_for_channel_email_address(channel_email)


# Email mirror rate limiter code:
class RateLimitedRealmMirror(RateLimitedObject):
    def __init__(self, realm: Realm) -> None:
        self.realm = realm
        super().__init__()

    @override
    def key(self) -> str:
        return f"{type(self).__name__}:{self.realm.string_id}"

    @override
    def rules(self) -> list[tuple[int, int]]:
        return settings.RATE_LIMITING_MIRROR_REALM_RULES


def rate_limit_mirror_by_realm(recipient_realm: Realm) -> None:
    ratelimited, secs_to_freedom = RateLimitedRealmMirror(recipient_realm).rate_limit()

    if ratelimited:
        raise RateLimitedError(secs_to_freedom)
