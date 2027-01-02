import re
import time
from datetime import timedelta
from io import StringIO
from typing import TYPE_CHECKING, Any
from unittest import mock

import orjson
import time_machine
from django.conf import settings
from django.utils.timezone import now as timezone_now
from typing_extensions import override

from zerver.actions.message_send import check_message
from zerver.actions.realm_settings import do_set_realm_property
from zerver.actions.scheduled_messages import (
    SCHEDULED_MESSAGE_LATE_CUTOFF_MINUTES,
    try_deliver_one_scheduled_message,
)
from zerver.actions.streams import do_change_default_code_block_language
from zerver.actions.users import change_user_is_active
from zerver.lib.addressee import Addressee
from zerver.lib.exceptions import JsonableError
from zerver.lib.message import SendMessageRequest, is_message_to_self
from zerver.lib.test_classes import ZulipTestCase
from zerver.lib.test_helpers import most_recent_message
from zerver.lib.timestamp import timestamp_to_datetime
from zerver.models import (
    Attachment,
    Client,
    Message,
    Realm,
    Recipient,
    ScheduledMessage,
    UserMessage,
    UserProfile,
)
from zerver.models.recipients import get_or_create_direct_message_group
from zerver.models.streams import get_stream
from zerver.models.users import get_system_bot

if TYPE_CHECKING:
    from django.test.client import _MonkeyPatchedWSGIResponse as TestHttpResponse


class ScheduledMessageTest(ZulipTestCase):
    @override
    def setUp(self) -> None:
        super().setUp()
        # populate_db schedules messages for a year after the test
        # database was built, which may already be due.
        ScheduledMessage.objects.all().delete()

    def last_scheduled_message(self) -> ScheduledMessage:
        return ScheduledMessage.objects.all().order_by("-id")[0]

    def get_scheduled_message(self, id: str) -> ScheduledMessage:
        return ScheduledMessage.objects.get(id=id)

    def do_schedule_message(
        self,
        msg_type: str,
        to: int | list[str] | list[int],
        msg: str,
        scheduled_delivery_timestamp: int,
        *,
        split_message_on_send: bool = False,
    ) -> "TestHttpResponse":
        self.login("hamlet")

        topic_name = ""
        if msg_type in ["stream", "channel"]:
            topic_name = "Test topic"

        payload = {
            "type": msg_type,
            "to": orjson.dumps(to).decode(),
            "content": msg,
            "topic": topic_name,
            "scheduled_delivery_timestamp": scheduled_delivery_timestamp,
        }
        if split_message_on_send:
            payload["split_message_on_send"] = orjson.dumps(True).decode()

        result = self.client_post("/json/scheduled_messages", payload)
        return result

    def test_schedule_message(self) -> None:
        content = "Test message"
        scheduled_delivery_timestamp = int(time.time() + 86400)
        verona_stream_id = self.get_stream_id("Verona")

        # Scheduling a message to a stream you are subscribed is successful.
        result = self.do_schedule_message(
            "channel", verona_stream_id, f"{content} 1", scheduled_delivery_timestamp
        )
        scheduled_message = self.last_scheduled_message()
        self.assert_json_success(result)
        self.assertEqual(scheduled_message.content, "Test message 1")
        self.assertEqual(scheduled_message.rendered_content, "<p>Test message 1</p>")
        self.assertEqual(scheduled_message.topic_name(), "Test topic")
        self.assertEqual(
            scheduled_message.scheduled_timestamp,
            timestamp_to_datetime(scheduled_delivery_timestamp),
        )

        # Scheduling a direct message with user IDs is successful.
        othello = self.example_user("othello")
        result = self.do_schedule_message(
            "direct", [othello.id], f"{content} 3", scheduled_delivery_timestamp
        )
        scheduled_message = self.last_scheduled_message()
        self.assert_json_success(result)
        self.assertEqual(scheduled_message.content, "Test message 3")
        self.assertEqual(scheduled_message.rendered_content, "<p>Test message 3</p>")
        self.assertEqual(
            scheduled_message.scheduled_timestamp,
            timestamp_to_datetime(scheduled_delivery_timestamp),
        )
        self.assertEqual(scheduled_message.topic_name(), Message.DM_TOPIC)

        # Cannot schedule a direct message with user emails.
        result = self.do_schedule_message(
            "direct", [othello.email], f"{content} 4", scheduled_delivery_timestamp
        )
        self.assert_json_error(result, 'to["int"] is not an integer')

    def create_scheduled_message(self) -> None:
        content = "Test message"
        scheduled_delivery_datetime = timezone_now() + timedelta(minutes=5)
        scheduled_delivery_timestamp = int(scheduled_delivery_datetime.timestamp())
        verona_stream_id = self.get_stream_id("Verona")
        result = self.do_schedule_message(
            "channel", verona_stream_id, f"{content} 1", scheduled_delivery_timestamp
        )
        self.assert_json_success(result)

    def assert_scheduled_message_delivered(
        self, scheduled_message: ScheduledMessage, recipient: Recipient | None
    ) -> None:
        sender = self.example_user("hamlet")

        # mock current time to be greater than the scheduled time, so that the `scheduled_message` can be sent.
        more_than_scheduled_delivery_datetime = scheduled_message.scheduled_timestamp + timedelta(
            minutes=1
        )

        with (
            time_machine.travel(more_than_scheduled_delivery_datetime, tick=False),
            self.assertLogs(level="INFO") as logs,
        ):
            result = try_deliver_one_scheduled_message()
            self.assertTrue(result)
            self.assertEqual(
                logs.output,
                [
                    f"INFO:root:Sending scheduled message {scheduled_message.id} with date {scheduled_message.scheduled_timestamp} (sender: {scheduled_message.sender_id})"
                ],
            )
            scheduled_message.refresh_from_db()

            assert isinstance(scheduled_message.delivered_message_id, int)
            self.assertEqual(scheduled_message.delivered, True)
            self.assertEqual(scheduled_message.failed, False)
            self.assertEqual(scheduled_message.recipient, recipient)
            self.assertEqual(scheduled_message.sender, sender)

            delivered_message = Message.objects.get(id=scheduled_message.delivered_message_id)
            self.assertEqual(delivered_message.content, scheduled_message.content)
            self.assertEqual(delivered_message.rendered_content, scheduled_message.rendered_content)
            self.assertEqual(delivered_message.topic_name(), scheduled_message.topic_name())
            self.assertEqual(delivered_message.date_sent, more_than_scheduled_delivery_datetime)
            self.assertEqual(delivered_message.recipient, scheduled_message.recipient)
            self.assertEqual(delivered_message.sender, scheduled_message.sender)

            sender_user_message = UserMessage.objects.get(
                message_id=scheduled_message.delivered_message_id, user_profile_id=sender.id
            )
            self.assertEqual(
                sender_user_message.flags.read, not is_message_to_self(delivered_message)
            )

    def test_successful_deliver_stream_scheduled_message(self) -> None:
        # No scheduled message
        result = try_deliver_one_scheduled_message()
        self.assertFalse(result)

        self.create_scheduled_message()
        scheduled_message = self.last_scheduled_message()

        stream_id = self.get_stream_id("Verona")
        recipient = Recipient.objects.get(type=Recipient.STREAM, type_id=stream_id)
        self.assert_scheduled_message_delivered(scheduled_message, recipient)

    def test_successful_deliver_direct_scheduled_message_to_other(
        self,
    ) -> None:
        # No scheduled message
        self.assertFalse(try_deliver_one_scheduled_message())

        content = "Test message"
        scheduled_delivery_datetime = timezone_now() + timedelta(minutes=5)
        scheduled_delivery_timestamp = int(scheduled_delivery_datetime.timestamp())
        sender = self.example_user("hamlet")
        othello = self.example_user("othello")
        response = self.do_schedule_message(
            "direct", [othello.id], f"{content} 3", scheduled_delivery_timestamp
        )
        self.assert_json_success(response)
        scheduled_message = self.last_scheduled_message()

        direct_message_group = get_or_create_direct_message_group(id_list=[sender.id, othello.id])
        self.assert_scheduled_message_delivered(
            scheduled_message, recipient=direct_message_group.recipient
        )

        # Check error is sent if an edit happens after the scheduled
        # message is successfully sent.
        new_delivery_datetime = timezone_now() + timedelta(minutes=7)
        new_delivery_timestamp = int(new_delivery_datetime.timestamp())
        content = "New message content"
        payload = {
            "content": content,
            "scheduled_delivery_timestamp": new_delivery_timestamp,
        }
        updated_response = self.client_patch(
            f"/json/scheduled_messages/{scheduled_message.id}", payload
        )
        self.assert_json_error(updated_response, "Scheduled message was already sent")

    def test_successful_deliver_direct_scheduled_message_to_self(
        self,
    ) -> None:
        # No scheduled message
        self.assertFalse(try_deliver_one_scheduled_message())

        content = "Test message to self"
        scheduled_delivery_datetime = timezone_now() + timedelta(minutes=5)
        scheduled_delivery_timestamp = int(scheduled_delivery_datetime.timestamp())
        sender = self.example_user("hamlet")

        # Create a direct message group for the sender.
        direct_message_group = get_or_create_direct_message_group(id_list=[sender.id])

        response = self.do_schedule_message(
            "direct", [sender.id], content, scheduled_delivery_timestamp
        )
        self.assert_json_success(response)
        scheduled_message = self.last_scheduled_message()

        self.assert_scheduled_message_delivered(
            scheduled_message, recipient=direct_message_group.recipient
        )

    def verify_deliver_scheduled_message_failure(
        self, scheduled_message: ScheduledMessage, expected_failure_message: str
    ) -> None:
        with self.assertLogs(level="INFO") as logs:
            result = try_deliver_one_scheduled_message()
        self.assertTrue(result)
        scheduled_message.refresh_from_db()
        self.assertEqual(scheduled_message.failure_message, expected_failure_message)
        self.assertEqual(
            logs.output,
            [
                f"INFO:root:Sending scheduled message {scheduled_message.id} with date {scheduled_message.scheduled_timestamp} (sender: {scheduled_message.sender_id})",
                f"INFO:root:Failed with message: {scheduled_message.failure_message}",
            ],
        )
        self.assertTrue(scheduled_message.failed)

    def test_too_late_to_deliver_scheduled_message(self) -> None:
        expected_failure_message = "Message could not be sent at the scheduled time."
        self.create_scheduled_message()
        scheduled_message = self.last_scheduled_message()

        too_late_to_send_message_datetime = scheduled_message.scheduled_timestamp + timedelta(
            minutes=SCHEDULED_MESSAGE_LATE_CUTOFF_MINUTES + 1
        )

        with time_machine.travel(too_late_to_send_message_datetime, tick=False):
            self.verify_deliver_scheduled_message_failure(
                scheduled_message, expected_failure_message
            )

        # Verify that the user was sent a message informing them about
        # the failed scheduled message.
        realm = scheduled_message.realm
        msg = most_recent_message(scheduled_message.sender)
        self.assertEqual(msg.recipient.type, msg.recipient.DIRECT_MESSAGE_GROUP)
        self.assertEqual(msg.sender_id, self.notification_bot(realm).id)
        self.assertIn(expected_failure_message, msg.content)

    def test_realm_deactivated_failed_to_deliver_scheduled_message(self) -> None:
        expected_failure_message = "This organization has been deactivated"
        self.create_scheduled_message()
        scheduled_message = self.last_scheduled_message()

        # Verify realm isn't deactivated and get user's most recent
        # message.
        self.assertFalse(scheduled_message.realm.deactivated)
        message_before_deactivation = most_recent_message(scheduled_message.sender)

        more_than_scheduled_delivery_datetime = scheduled_message.scheduled_timestamp + timedelta(
            minutes=1
        )

        with time_machine.travel(more_than_scheduled_delivery_datetime, tick=False):
            scheduled_message = self.last_scheduled_message()
            scheduled_message.realm.deactivated = True
            scheduled_message.realm.save()
            self.verify_deliver_scheduled_message_failure(
                scheduled_message, expected_failure_message
            )

        # Verify that no failed scheduled message notification was sent.
        self.assertTrue(scheduled_message.realm.deactivated)
        message_after_deactivation = most_recent_message(scheduled_message.sender)
        self.assertEqual(message_after_deactivation.content, message_before_deactivation.content)
        self.assertNotIn(expected_failure_message, message_after_deactivation.content)

    def test_sender_deactivated_failed_to_deliver_scheduled_message(self) -> None:
        expected_failure_message = "Account is deactivated"
        self.create_scheduled_message()
        scheduled_message = self.last_scheduled_message()

        # Verify user isn't deactivated and get user's most recent
        # message.
        self.assertTrue(scheduled_message.sender.is_active)
        message_before_deactivation = most_recent_message(scheduled_message.sender)

        more_than_scheduled_delivery_datetime = scheduled_message.scheduled_timestamp + timedelta(
            minutes=1
        )

        with time_machine.travel(more_than_scheduled_delivery_datetime, tick=False):
            scheduled_message = self.last_scheduled_message()
            change_user_is_active(scheduled_message.sender, False)
            self.verify_deliver_scheduled_message_failure(
                scheduled_message, expected_failure_message
            )

        # Verify that no failed scheduled message notification was sent.
        self.assertFalse(scheduled_message.sender.is_active)
        message_after_deactivation = most_recent_message(scheduled_message.sender)
        self.assertEqual(message_after_deactivation.content, message_before_deactivation.content)
        self.assertNotIn(expected_failure_message, message_after_deactivation.content)

    def test_failed_to_deliver_scheduled_message_unknown_exception(self) -> None:
        self.create_scheduled_message()
        scheduled_message = self.last_scheduled_message()

        more_than_scheduled_delivery_datetime = scheduled_message.scheduled_timestamp + timedelta(
            minutes=1
        )
        with (
            mock.patch(
                "zerver.actions.scheduled_messages.send_scheduled_message",
                side_effect=Exception(),
            ),
            time_machine.travel(more_than_scheduled_delivery_datetime, tick=False),
        ):
            scheduled_message = self.last_scheduled_message()
            with self.assertLogs(level="INFO") as logs:
                result = try_deliver_one_scheduled_message()
            self.assertTrue(result)
            scheduled_message.refresh_from_db()
            self.assert_length(logs.output, 2)
            self.assertEqual(
                logs.output[0],
                f"INFO:root:Sending scheduled message {scheduled_message.id} with date {scheduled_message.scheduled_timestamp} (sender: {scheduled_message.sender_id})",
            )
            self.assertTrue(
                logs.output[1].startswith(
                    f"ERROR:root:Unexpected error sending scheduled message {scheduled_message.id} (sent: {scheduled_message.delivered})\nTraceback (most recent call last)"
                )
            )
            self.assertTrue(scheduled_message.failed)

        # Verify that the user was sent a message informing them about
        # the failed scheduled message.
        realm = scheduled_message.realm
        msg = most_recent_message(scheduled_message.sender)
        self.assertEqual(msg.recipient.type, msg.recipient.DIRECT_MESSAGE_GROUP)
        self.assertEqual(msg.sender_id, self.notification_bot(realm).id)
        self.assertIn("Internal server error", msg.content)

    def test_failed_to_deliver_scheduled_message_from_system_bot(self) -> None:
        # Cross-realm system bots have no human reading their DMs, so
        # they should not receive a failure notification -- doing so
        # would leave a stray notification-bot <-> system-bot
        # DirectMessageGroup attached to no realm.
        self.create_scheduled_message()
        scheduled_message = self.last_scheduled_message()
        realm = scheduled_message.realm
        welcome_bot = get_system_bot(settings.WELCOME_BOT, realm.id)
        scheduled_message.sender = welcome_bot
        scheduled_message.save(update_fields=["sender"])

        more_than_scheduled_delivery_datetime = scheduled_message.scheduled_timestamp + timedelta(
            minutes=1
        )
        with (
            mock.patch(
                "zerver.actions.scheduled_messages.send_scheduled_message",
                side_effect=Exception(),
            ),
            time_machine.travel(more_than_scheduled_delivery_datetime, tick=False),
            self.assertLogs(level="INFO"),
        ):
            self.assertTrue(try_deliver_one_scheduled_message())
        scheduled_message.refresh_from_db()
        self.assertTrue(scheduled_message.failed)

        # No notification-bot -> welcome-bot message should have been
        # sent.  internal_prep_private_message lands such a message in
        # the sender's realm (the system bot realm) when the recipient
        # is a cross-realm bot, so scope the check there.
        notification_bot = self.notification_bot(realm)
        notify_group = get_or_create_direct_message_group(
            id_list=[welcome_bot.id, notification_bot.id]
        )
        self.assertFalse(
            Message.objects.filter(
                realm=notification_bot.realm, recipient=notify_group.recipient
            ).exists()
        )

    def test_editing_failed_send_scheduled_message(self) -> None:
        expected_failure_message = "Message could not be sent at the scheduled time."
        self.create_scheduled_message()
        scheduled_message = self.last_scheduled_message()

        too_late_to_send_message_datetime = scheduled_message.scheduled_timestamp + timedelta(
            minutes=SCHEDULED_MESSAGE_LATE_CUTOFF_MINUTES + 1
        )

        with time_machine.travel(too_late_to_send_message_datetime, tick=False):
            self.verify_deliver_scheduled_message_failure(
                scheduled_message, expected_failure_message
            )

            # After verifying the scheduled message failed to be sent:
            # Confirm not updating the scheduled delivery timestamp for
            # the scheduled message with that ID returns an error.
            payload_without_timestamp = {"topic": "Failed to send"}
            response = self.client_patch(
                f"/json/scheduled_messages/{scheduled_message.id}", payload_without_timestamp
            )
            self.assert_json_error(response, "Scheduled delivery time must be in the future.")

        # Editing the scheduled message with that ID for a future time is
        # successful and resets the `failed` and `failure_message` fields.
        new_delivery_datetime = timezone_now() + timedelta(minutes=60)
        new_delivery_timestamp = int(new_delivery_datetime.timestamp())
        scheduled_message_id = scheduled_message.id
        payload_with_timestamp = {
            "scheduled_delivery_timestamp": new_delivery_timestamp,
        }
        response = self.client_patch(
            f"/json/scheduled_messages/{scheduled_message.id}", payload_with_timestamp
        )
        self.assert_json_success(response)

        scheduled_message = self.last_scheduled_message()
        self.assertEqual(scheduled_message.id, scheduled_message_id)
        self.assertFalse(scheduled_message.failed)
        self.assertIsNone(scheduled_message.failure_message)

    def test_scheduling_in_past(self) -> None:
        # Scheduling a message in past should fail.
        content = "Test message"
        verona_stream_id = self.get_stream_id("Verona")
        scheduled_delivery_timestamp = int(time.time() - 86400)

        result = self.do_schedule_message(
            "channel", verona_stream_id, f"{content} 1", scheduled_delivery_timestamp
        )
        self.assert_json_error(result, "Scheduled delivery time must be in the future.")

    def test_edit_schedule_message(self) -> None:
        content = "Original test message"
        scheduled_delivery_timestamp = int(time.time() + 86400)
        verona_stream_id = self.get_stream_id("Verona")

        # Scheduling a message to a stream you are subscribed is successful.
        result = self.do_schedule_message(
            "channel", verona_stream_id, content, scheduled_delivery_timestamp
        )
        scheduled_message = self.last_scheduled_message()
        self.assert_json_success(result)
        self.assertEqual(scheduled_message.recipient.type, Recipient.STREAM)
        self.assertEqual(scheduled_message.content, "Original test message")
        self.assertEqual(scheduled_message.topic_name(), "Test topic")
        self.assertEqual(
            scheduled_message.scheduled_timestamp,
            timestamp_to_datetime(scheduled_delivery_timestamp),
        )
        scheduled_message_id = scheduled_message.id
        payload: dict[str, Any]

        # Edit message with other stream message type ("stream") and no other changes
        # results in no changes to the scheduled message.
        payload = {
            "type": "stream",
            "to": orjson.dumps(verona_stream_id).decode(),
            "topic": "Test topic",
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message_id}", payload)
        self.assert_json_success(result)

        scheduled_message = self.get_scheduled_message(str(scheduled_message_id))
        self.assertEqual(scheduled_message.recipient.type, Recipient.STREAM)
        self.assertEqual(scheduled_message.stream_id, verona_stream_id)
        self.assertEqual(scheduled_message.content, "Original test message")
        self.assertEqual(scheduled_message.topic_name(), "Test topic")
        self.assertEqual(
            scheduled_message.scheduled_timestamp,
            timestamp_to_datetime(scheduled_delivery_timestamp),
        )

        # Sending request with only scheduled message ID returns an error
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message_id}")
        self.assert_json_error(result, "Nothing to change")

        # Trying to edit only message `type` returns an error
        payload = {
            "type": "direct",
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message_id}", payload)
        self.assert_json_error(
            result, "Recipient required when updating type of scheduled message."
        )

        # Edit message `type` with valid `to` parameter succeeds
        othello = self.example_user("othello")
        to = [othello.id]
        payload = {"type": "direct", "to": orjson.dumps(to).decode()}
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message_id}", payload)
        self.assert_json_success(result)

        scheduled_message = self.get_scheduled_message(str(scheduled_message_id))
        self.assertNotEqual(scheduled_message.recipient.type, Recipient.STREAM)
        self.assertEqual(scheduled_message.recipient.type, Recipient.DIRECT_MESSAGE_GROUP)
        scheduled_message = self.get_scheduled_message(str(scheduled_message_id))
        self.assertEqual(scheduled_message.topic_name(), Message.DM_TOPIC)

        # Trying to edit `topic` for direct message is ignored
        payload = {
            "topic": "Direct message topic",
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message_id}", payload)
        self.assert_json_success(result)

        scheduled_message = self.get_scheduled_message(str(scheduled_message_id))
        self.assertEqual(scheduled_message.topic_name(), Message.DM_TOPIC)

        # Trying to edit `type` to stream message type without a `topic` returns an error
        payload = {
            "type": "channel",
            "to": orjson.dumps(verona_stream_id).decode(),
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message_id}", payload)
        self.assert_json_error(
            result, "Topic required when updating scheduled message type to channel."
        )

        # Edit message `type` to stream with valid `to` and `topic` succeeds
        payload = {
            "type": "channel",
            "to": orjson.dumps(verona_stream_id).decode(),
            "topic": "New test topic",
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message_id}", payload)
        self.assert_json_success(result)

        scheduled_message = self.get_scheduled_message(str(scheduled_message_id))
        self.assertEqual(scheduled_message.recipient.type, Recipient.STREAM)
        self.assertEqual(scheduled_message.topic_name(), "New test topic")

        # Trying to edit with timestamp in the past returns an error
        new_scheduled_delivery_timestamp = int(time.time() - 86400)
        payload = {
            "scheduled_delivery_timestamp": new_scheduled_delivery_timestamp,
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message_id}", payload)
        self.assert_json_error(result, "Scheduled delivery time must be in the future.")

        # Edit content and time of scheduled message succeeds
        edited_content = "Edited test message"
        new_scheduled_delivery_timestamp = scheduled_delivery_timestamp + int(
            time.time() + (3 * 86400)
        )
        payload = {
            "content": edited_content,
            "scheduled_delivery_timestamp": new_scheduled_delivery_timestamp,
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message_id}", payload)
        self.assert_json_success(result)

        scheduled_message = self.get_scheduled_message(str(scheduled_message_id))
        self.assertEqual(scheduled_message.content, edited_content)
        self.assertEqual(scheduled_message.topic_name(), "New test topic")
        self.assertEqual(
            scheduled_message.scheduled_timestamp,
            timestamp_to_datetime(new_scheduled_delivery_timestamp),
        )

        # Edit topic and content of scheduled stream message
        edited_content = "Final content edit for test"
        payload = {
            "topic": "Another topic for test",
            "content": edited_content,
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message.id}", payload)
        self.assert_json_success(result)

        scheduled_message = self.get_scheduled_message(str(scheduled_message.id))
        self.assertEqual(scheduled_message.content, edited_content)
        self.assertEqual(scheduled_message.topic_name(), "Another topic for test")

        # Edit only topic of scheduled stream message
        payload = {
            "topic": "Final topic for test",
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message.id}", payload)
        self.assert_json_success(result)

        scheduled_message = self.get_scheduled_message(str(scheduled_message.id))
        self.assertEqual(scheduled_message.recipient.type, Recipient.STREAM)
        self.assertEqual(scheduled_message.content, edited_content)
        self.assertEqual(scheduled_message.topic_name(), "Final topic for test")
        self.assertEqual(
            scheduled_message.scheduled_timestamp,
            timestamp_to_datetime(new_scheduled_delivery_timestamp),
        )

    def test_fetch_scheduled_messages(self) -> None:
        self.login("hamlet")
        # No scheduled message
        result = self.client_get("/json/scheduled_messages")
        self.assert_json_success(result)
        self.assert_length(orjson.loads(result.content)["scheduled_messages"], 0)

        verona_stream_id = self.get_stream_id("Verona")
        content = "Test message"
        scheduled_delivery_timestamp = int(time.time() + 86400)
        self.do_schedule_message("channel", verona_stream_id, content, scheduled_delivery_timestamp)

        # Single scheduled message
        result = self.client_get("/json/scheduled_messages")
        self.assert_json_success(result)
        scheduled_messages = orjson.loads(result.content)["scheduled_messages"]

        self.assert_length(scheduled_messages, 1)
        self.assertEqual(
            scheduled_messages[0]["scheduled_message_id"], self.last_scheduled_message().id
        )
        self.assertEqual(scheduled_messages[0]["content"], content)
        self.assertEqual(scheduled_messages[0]["to"], verona_stream_id)
        self.assertEqual(scheduled_messages[0]["type"], "stream")
        self.assertEqual(scheduled_messages[0]["topic"], "Test topic")
        self.assertEqual(
            scheduled_messages[0]["scheduled_delivery_timestamp"], scheduled_delivery_timestamp
        )

        othello = self.example_user("othello")
        result = self.do_schedule_message(
            "direct", [othello.id], f"{content} 3", scheduled_delivery_timestamp
        )

        # Multiple scheduled messages
        result = self.client_get("/json/scheduled_messages")
        self.assert_json_success(result)
        self.assert_length(orjson.loads(result.content)["scheduled_messages"], 2)

        # Check if another user can access these scheduled messages.
        self.logout()
        self.login("othello")
        result = self.client_get("/json/scheduled_messages")
        self.assert_json_success(result)
        self.assert_length(orjson.loads(result.content)["scheduled_messages"], 0)

    def test_delete_scheduled_messages(self) -> None:
        self.login("hamlet")

        content = "Test message"
        verona_stream_id = self.get_stream_id("Verona")
        scheduled_delivery_timestamp = int(time.time() + 86400)

        self.do_schedule_message("channel", verona_stream_id, content, scheduled_delivery_timestamp)
        scheduled_message = self.last_scheduled_message()
        self.logout()

        # Other user cannot delete it.
        othello = self.example_user("othello")
        result = self.api_delete(othello, f"/api/v1/scheduled_messages/{scheduled_message.id}")
        self.assert_json_error(result, "Scheduled message does not exist", 404)

        self.login("hamlet")
        result = self.client_delete(f"/json/scheduled_messages/{scheduled_message.id}")
        self.assert_json_success(result)

        # Already deleted.
        result = self.client_delete(f"/json/scheduled_messages/{scheduled_message.id}")
        self.assert_json_error(result, "Scheduled message does not exist", 404)

    def test_attachment_handling(self) -> None:
        self.login("hamlet")
        hamlet = self.example_user("hamlet")
        verona_stream_id = self.get_stream_id("Verona")

        attachment_file1 = StringIO("zulip!")
        attachment_file1.name = "dummy_1.txt"
        result = self.client_post("/json/user_uploads", {"file": attachment_file1})
        path_id1 = re.sub(r"/user_uploads/", "", result.json()["url"])
        attachment_object1 = Attachment.objects.get(path_id=path_id1)

        attachment_file2 = StringIO("zulip!")
        attachment_file2.name = "dummy_1.txt"
        result = self.client_post("/json/user_uploads", {"file": attachment_file2})
        path_id2 = re.sub(r"/user_uploads/", "", result.json()["url"])
        attachment_object2 = Attachment.objects.get(path_id=path_id2)

        content = f"Test [zulip.txt](http://{hamlet.realm.host}/user_uploads/{path_id1})"
        scheduled_delivery_timestamp = int(time.time() + 86400)

        # Test sending with attachment
        self.do_schedule_message("channel", verona_stream_id, content, scheduled_delivery_timestamp)
        scheduled_message = self.last_scheduled_message()
        self.assertEqual(
            list(attachment_object1.scheduled_messages.all().values_list("id", flat=True)),
            [scheduled_message.id],
        )
        self.assertEqual(scheduled_message.has_attachment, True)

        # Test editing to change attachmment
        edited_content = f"Test [zulip.txt](http://{hamlet.realm.host}/user_uploads/{path_id2})"
        payload = {
            "content": edited_content,
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message.id}", payload)

        scheduled_message = self.get_scheduled_message(str(scheduled_message.id))
        self.assertEqual(
            list(attachment_object1.scheduled_messages.all().values_list("id", flat=True)), []
        )
        self.assertEqual(
            list(attachment_object2.scheduled_messages.all().values_list("id", flat=True)),
            [scheduled_message.id],
        )
        self.assertEqual(scheduled_message.has_attachment, True)

        # Test editing to no longer reference any attachments
        edited_content = "No more attachments"
        payload = {
            "content": edited_content,
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message.id}", payload)

        scheduled_message = self.get_scheduled_message(str(scheduled_message.id))
        self.assertEqual(
            list(attachment_object1.scheduled_messages.all().values_list("id", flat=True)), []
        )
        self.assertEqual(
            list(attachment_object2.scheduled_messages.all().values_list("id", flat=True)), []
        )
        self.assertEqual(scheduled_message.has_attachment, False)

        # Test editing to now have an attachment again
        edited_content = (
            f"Attachment is back! [zulip.txt](http://{hamlet.realm.host}/user_uploads/{path_id2})"
        )
        payload = {
            "content": edited_content,
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message.id}", payload)

        scheduled_message = self.get_scheduled_message(str(scheduled_message.id))
        self.assertEqual(
            list(attachment_object1.scheduled_messages.all().values_list("id", flat=True)), []
        )
        self.assertEqual(
            list(attachment_object2.scheduled_messages.all().values_list("id", flat=True)),
            [scheduled_message.id],
        )
        self.assertEqual(scheduled_message.has_attachment, True)

    def test_default_code_block_language_on_scheduling_messages(self) -> None:
        iago = self.example_user("iago")
        realm = iago.realm
        stream = get_stream("Denmark", realm)

        do_set_realm_property(realm, "default_code_block_language", "javascript", acting_user=iago)
        do_change_default_code_block_language(stream, "python", acting_user=iago)

        scheduled_delivery_timestamp = int(time.time() + 86400)

        message_content = "```\nprint('Hello, world!')\n```"

        # Stream level value should take precedence over the realm level value.
        result = self.do_schedule_message(
            "channel", stream.id, message_content, scheduled_delivery_timestamp
        )
        scheduled_message = self.last_scheduled_message()
        self.assert_json_success(result)
        self.assertIn('data-code-language="Python"', scheduled_message.rendered_content)

        # If the default code block language for stream is empty string,
        # message should be rendered using realm's default code block language.
        do_change_default_code_block_language(stream, "", acting_user=iago)
        result = self.do_schedule_message(
            "channel", stream.id, message_content, scheduled_delivery_timestamp
        )
        scheduled_message = self.last_scheduled_message()
        self.assert_json_success(result)
        self.assertIn('data-code-language="JavaScript"', scheduled_message.rendered_content)

        # DMs should use the realm level value.
        do_change_default_code_block_language(stream, "", acting_user=iago)
        result = self.do_schedule_message(
            "direct", [iago.id], message_content, scheduled_delivery_timestamp
        )
        scheduled_message = self.last_scheduled_message()
        self.assert_json_success(result)
        self.assertIn('data-code-language="JavaScript"', scheduled_message.rendered_content)

    def test_default_code_block_language_on_editing_scheduled_messages(self) -> None:
        iago = self.example_user("iago")
        realm = iago.realm
        denmark_stream = get_stream("Denmark", realm)

        do_set_realm_property(realm, "default_code_block_language", "javascript", acting_user=iago)
        do_change_default_code_block_language(denmark_stream, "python", acting_user=iago)

        scheduled_delivery_timestamp = int(time.time() + 86400)

        message_content = "```\nprint('Hello, world!')\n```"

        # Stream level value should take precedence over the realm level value.
        result = self.do_schedule_message(
            "channel", denmark_stream.id, message_content, scheduled_delivery_timestamp
        )
        scheduled_message = self.last_scheduled_message()
        self.assert_json_success(result)
        self.assertIn('data-code-language="Python"', scheduled_message.rendered_content)

        scheduled_message_id = scheduled_message.id
        # Editing content will change the language used to render code blocks
        # if the stream's default language is changed.
        do_change_default_code_block_language(denmark_stream, "rust", acting_user=iago)
        edited_content = "```\nprint('Hello, world edited!')\n```"
        payload = {
            "content": edited_content,
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message_id}", payload)
        self.assert_json_success(result)
        scheduled_message = ScheduledMessage.objects.get(id=scheduled_message_id)
        self.assertIn('data-code-language="Rust"', scheduled_message.rendered_content)

        verona_stream = get_stream("Verona", realm)
        do_change_default_code_block_language(verona_stream, "java", acting_user=iago)

        # Changing recipient will change the language used to render
        # code blocks if content is changed.
        payload = {
            "type": "stream",
            "to": orjson.dumps(verona_stream.id).decode(),
            "topic": "Test topic",
            "content": message_content,
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message_id}", payload)
        self.assert_json_success(result)
        scheduled_message = ScheduledMessage.objects.get(id=scheduled_message_id)
        self.assertIn('data-code-language="Java"', scheduled_message.rendered_content)

        payload = {
            "type": "direct",
            "to": orjson.dumps([self.example_user("othello").id]).decode(),
            "content": edited_content,
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message_id}", payload)
        self.assert_json_success(result)
        scheduled_message = ScheduledMessage.objects.get(id=scheduled_message_id)
        self.assertIn('data-code-language="JavaScript"', scheduled_message.rendered_content)

        # Only changing recipient without content does not change the
        # code blocks language.
        payload = {
            "type": "stream",
            "to": orjson.dumps(denmark_stream.id).decode(),
            "topic": "Test topic",
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message_id}", payload)
        self.assert_json_success(result)
        scheduled_message = ScheduledMessage.objects.get(id=scheduled_message_id)
        self.assertIn('data-code-language="JavaScript"', scheduled_message.rendered_content)

        payload = {
            "type": "direct",
            "to": orjson.dumps([self.example_user("othello").id]).decode(),
        }
        result = self.client_patch(f"/json/scheduled_messages/{scheduled_message_id}", payload)
        self.assert_json_success(result)
        scheduled_message = ScheduledMessage.objects.get(id=scheduled_message_id)
        self.assertIn('data-code-language="JavaScript"', scheduled_message.rendered_content)

    def test_schedule_split_message(self) -> None:
        verona_stream_id = self.get_stream_id("Verona")
        scheduled_delivery_timestamp = int(time.time() + 86400)
        content = "First part\n\n\nSecond part"

        result = self.do_schedule_message(
            "channel",
            verona_stream_id,
            content,
            scheduled_delivery_timestamp,
            split_message_on_send=True,
        )
        self.assert_json_success(result)
        scheduled_message = self.last_scheduled_message()
        self.assertTrue(scheduled_message.split_message_on_send)
        self.assertEqual(scheduled_message.content, content)
        self.assertEqual(
            scheduled_message.rendered_content, "<p>First part</p>\n<hr>\n<p>Second part</p>"
        )

        result = self.client_get("/json/scheduled_messages")
        [scheduled_message_dict] = self.assert_json_success(result)["scheduled_messages"]
        self.assertTrue(scheduled_message_dict["split_message_on_send"])

        result = self.do_schedule_message(
            "channel",
            verona_stream_id,
            f"\n\n{content}  \n\n",
            scheduled_delivery_timestamp,
            split_message_on_send=True,
        )
        self.assert_json_success(result)
        self.assertEqual(self.last_scheduled_message().content, content)

        result = self.do_schedule_message(
            "channel", verona_stream_id, content, scheduled_delivery_timestamp
        )
        self.assert_json_success(result)
        scheduled_message = self.last_scheduled_message()
        self.assertFalse(scheduled_message.split_message_on_send)
        self.assertEqual(
            scheduled_message.rendered_content, "<p>First part</p>\n<p>Second part</p>"
        )

    def test_schedule_split_message_errors(self) -> None:
        verona_stream_id = self.get_stream_id("Verona")
        scheduled_delivery_timestamp = int(time.time() + 86400)

        def schedule_split_message(content: str) -> "TestHttpResponse":
            return self.do_schedule_message(
                "channel",
                verona_stream_id,
                content,
                scheduled_delivery_timestamp,
                split_message_on_send=True,
            )

        too_many_parts = "\n\n\n".join(f"part {i}" for i in range(21))
        self.assert_json_error(
            schedule_split_message(too_many_parts), "A split message can have at most 20 parts."
        )

        overlong_part = "x" * (settings.MAX_MESSAGE_LENGTH + 1) + "\n\n\nshort part"
        self.assert_json_error(
            schedule_split_message(overlong_part),
            f"Each part of a split message must be at most {settings.MAX_MESSAGE_LENGTH} characters.",
        )

        self.assert_json_error(schedule_split_message(""), "Message must not be empty")
        self.assert_json_error(schedule_split_message("\n\n\n"), "Message must not be empty")

        self.assertFalse(ScheduledMessage.objects.exists())

    def test_split_scheduled_message_attachment_in_later_part(self) -> None:
        self.login("hamlet")
        hamlet = self.example_user("hamlet")
        attachment_file = StringIO("zulip!")
        attachment_file.name = "dummy_1.txt"
        result = self.client_post("/json/user_uploads", {"file": attachment_file})
        path_id = re.sub(r"/user_uploads/", "", result.json()["url"])
        attachment = Attachment.objects.get(path_id=path_id)

        content = f"First part\n\n\n[zulip.txt](http://{hamlet.realm.host}/user_uploads/{path_id})"
        result = self.do_schedule_message(
            "channel",
            self.get_stream_id("Verona"),
            content,
            int(time.time() + 86400),
            split_message_on_send=True,
        )
        self.assert_json_success(result)
        scheduled_message = self.last_scheduled_message()
        self.assertEqual(
            list(attachment.scheduled_messages.all().values_list("id", flat=True)),
            [scheduled_message.id],
        )
        self.assertTrue(scheduled_message.has_attachment)

    def test_deliver_split_scheduled_message(self) -> None:
        scheduled_delivery_datetime = timezone_now() + timedelta(minutes=5)
        result = self.do_schedule_message(
            "channel",
            self.get_stream_id("Verona"),
            "First part\n\n\nSecond part\n\n\nThird part",
            int(scheduled_delivery_datetime.timestamp()),
            split_message_on_send=True,
        )
        self.assert_json_success(result)
        scheduled_message = self.last_scheduled_message()

        with (
            time_machine.travel(
                scheduled_message.scheduled_timestamp + timedelta(minutes=1), tick=False
            ),
            self.assertLogs(level="INFO"),
        ):
            self.assertTrue(try_deliver_one_scheduled_message())
        scheduled_message.refresh_from_db()
        self.assertTrue(scheduled_message.delivered)
        self.assertFalse(scheduled_message.failed)

        assert scheduled_message.delivered_message_id is not None
        delivered_messages = Message.objects.filter(
            realm_id=scheduled_message.realm_id, id__gte=scheduled_message.delivered_message_id
        ).order_by("id")
        self.assertEqual(
            [message.content for message in delivered_messages],
            ["First part", "Second part", "Third part"],
        )
        for message in delivered_messages:
            self.assertEqual(message.recipient, scheduled_message.recipient)
            self.assertEqual(message.topic_name(), "Test topic")

        self.assertFalse(try_deliver_one_scheduled_message())

    def test_split_scheduled_message_delivered_whole_or_not_at_all(self) -> None:
        scheduled_delivery_datetime = timezone_now() + timedelta(minutes=5)
        result = self.do_schedule_message(
            "channel",
            self.get_stream_id("Verona"),
            "First part\n\n\nSecond part",
            int(scheduled_delivery_datetime.timestamp()),
            split_message_on_send=True,
        )
        self.assert_json_success(result)
        scheduled_message = self.last_scheduled_message()

        def check_message_rejecting_second_part(
            sender: UserProfile,
            client: Client,
            addressee: Addressee,
            message_content: str,
            realm: Realm | None = None,
        ) -> SendMessageRequest:
            if message_content == "Second part":
                raise JsonableError("Second part rejected")
            return check_message(sender, client, addressee, message_content, realm)

        with (
            time_machine.travel(
                scheduled_message.scheduled_timestamp + timedelta(minutes=1), tick=False
            ),
            mock.patch(
                "zerver.actions.scheduled_messages.check_message",
                side_effect=check_message_rejecting_second_part,
            ),
        ):
            self.verify_deliver_scheduled_message_failure(scheduled_message, "Second part rejected")
        self.assertFalse(
            Message.objects.filter(
                realm_id=scheduled_message.realm_id, content="First part"
            ).exists()
        )

    def test_edit_split_scheduled_message(self) -> None:
        result = self.do_schedule_message(
            "channel",
            self.get_stream_id("Verona"),
            "First part\n\n\nSecond part",
            int(time.time() + 86400),
            split_message_on_send=True,
        )
        self.assert_json_success(result)
        scheduled_message = self.last_scheduled_message()

        def edit(payload: dict[str, str]) -> "TestHttpResponse":
            return self.client_patch(f"/json/scheduled_messages/{scheduled_message.id}", payload)

        self.assert_json_success(edit({"content": "New first\n\n\nNew second"}))
        scheduled_message.refresh_from_db()
        self.assertTrue(scheduled_message.split_message_on_send)
        self.assertEqual(
            scheduled_message.rendered_content, "<p>New first</p>\n<hr>\n<p>New second</p>"
        )

        self.assert_json_success(edit({"split_message_on_send": orjson.dumps(False).decode()}))
        scheduled_message.refresh_from_db()
        self.assertFalse(scheduled_message.split_message_on_send)
        self.assertEqual(scheduled_message.content, "New first\n\n\nNew second")
        self.assertEqual(scheduled_message.rendered_content, "<p>New first</p>\n<p>New second</p>")

        self.assert_json_success(edit({"split_message_on_send": orjson.dumps(True).decode()}))
        scheduled_message.refresh_from_db()
        self.assertTrue(scheduled_message.split_message_on_send)
        self.assertEqual(
            scheduled_message.rendered_content, "<p>New first</p>\n<hr>\n<p>New second</p>"
        )

        too_many_parts = "\n\n\n".join(f"part {i}" for i in range(21))
        self.assert_json_error(
            edit({"content": too_many_parts}), "A split message can have at most 20 parts."
        )

        long_content = "\n\n\n".join(["x" * 8000] * 3)
        self.assert_json_success(edit({"content": long_content}))
        self.assert_json_error(
            edit({"split_message_on_send": orjson.dumps(False).decode()}),
            "Message is too long to be sent as a single message.",
        )
        scheduled_message.refresh_from_db()
        self.assertTrue(scheduled_message.split_message_on_send)
        self.assertEqual(scheduled_message.content, long_content)
