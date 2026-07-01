from collections import defaultdict
from collections.abc import Callable, Iterator
from collections.abc import Set as AbstractSet
from contextlib import contextmanager
from datetime import timedelta
from unittest import mock

from django.db import OperationalError
from django.test import override_settings
from django.utils.timezone import now as timezone_now

from version import API_FEATURE_LEVEL, ZULIP_MERGE_BASE, ZULIP_VERSION
from zerver.actions.alert_words import do_add_alert_words
from zerver.lib.mention import stream_wildcards
from zerver.lib.soft_deactivation import (
    MissingMessageDict,
    add_missing_messages,
    do_auto_soft_deactivate_users,
    do_catch_up_soft_deactivated_users,
    do_soft_activate_users,
    do_soft_deactivate_user,
    do_soft_deactivate_users,
    filter_by_subscription_history,
    get_days_since_last_visit,
    get_soft_deactivated_users_for_catch_up,
    get_users_for_soft_deactivation,
    queue_soft_reactivation,
    reactivate_user_if_soft_deactivated,
    soft_reactivate_if_personal_notification,
)
from zerver.lib.stream_subscription import get_subscriptions_for_send_message
from zerver.lib.test_classes import ZulipTestCase
from zerver.lib.test_helpers import (
    get_subscription,
    get_user_messages,
    make_client,
    stub_event_queue_user_events,
)
from zerver.lib.user_message import bulk_insert_all_ums
from zerver.models import (
    AlertWord,
    Client,
    Message,
    RealmAuditLog,
    Stream,
    UserActivity,
    UserMessage,
    UserProfile,
)
from zerver.models.realm_audit_logs import AuditLogEventType
from zerver.models.realms import get_realm
from zerver.models.scheduled_jobs import NotificationTriggers
from zerver.models.streams import get_stream
from zerver.tornado.django_api import EventQueueData
from zerver.worker.deferred_work import DeferredWorker
from zerver.worker.soft_reactivation import SoftReactivationWorker

logger_string = "zulip.soft_deactivation"


class UserSoftDeactivationTests(ZulipTestCase):
    def test_do_soft_deactivate_user(self) -> None:
        user = self.example_user("hamlet")
        self.assertFalse(user.long_term_idle)

        with self.assertLogs(logger_string, level="INFO") as m:
            do_soft_deactivate_user(user)
        self.assertEqual(m.output, [f"INFO:{logger_string}:Soft deactivated user {user.id}"])

        user.refresh_from_db()
        self.assertTrue(user.long_term_idle)

    def test_do_soft_deactivate_users(self) -> None:
        users = [
            self.example_user("hamlet"),
            self.example_user("iago"),
            self.example_user("cordelia"),
        ]
        for user in users:
            self.assertFalse(user.long_term_idle)

        # We are sending this message to ensure that users have at least
        # one UserMessage row.
        self.send_group_direct_message(users[0], users)

        with self.assertLogs(logger_string, level="INFO") as m:
            do_soft_deactivate_users(users)

        log_output = [
            *(f"INFO:{logger_string}:Soft deactivated user {user.id}" for user in users),
            f"INFO:{logger_string}:Soft-deactivated batch of {len(users[:100])} users; {len(users[100:])} remain to process",
        ]

        self.assertEqual(m.output, log_output)

        for user in users:
            user.refresh_from_db()
            self.assertTrue(user.long_term_idle)

    def test_get_users_for_soft_deactivation(self) -> None:
        users = [
            self.example_user("hamlet"),
            self.example_user("iago"),
            self.example_user("cordelia"),
            self.example_user("ZOE"),
            self.example_user("othello"),
            self.example_user("prospero"),
            self.example_user("aaron"),
            self.example_user("polonius"),
            self.example_user("desdemona"),
            self.example_user("shiva"),
            self.example_user("imported_user"),
        ]
        client, _ = Client.objects.get_or_create(name="website")
        query = "/some/random/endpoint"
        last_visit = timezone_now()
        count = 150
        for user_profile in UserProfile.objects.all().iterator():
            UserActivity.objects.get_or_create(
                user_profile=user_profile,
                client=client,
                query=query,
                count=count,
                last_visit=last_visit,
            )
        filter_kwargs = dict(user_profile__realm=get_realm("zulip"))
        users_to_deactivate = get_users_for_soft_deactivation(-1, filter_kwargs)

        self.assert_length(users_to_deactivate, 11)
        for user in users_to_deactivate:
            self.assertTrue(user in users)

    def test_do_soft_activate_users(self) -> None:
        users = [
            self.example_user("hamlet"),
            self.example_user("iago"),
            self.example_user("cordelia"),
        ]
        self.send_group_direct_message(users[0], users)

        with self.assertLogs(logger_string, level="INFO") as m:
            do_soft_deactivate_users(users)

        log_output = [
            *(f"INFO:{logger_string}:Soft deactivated user {user.id}" for user in users),
            f"INFO:{logger_string}:Soft-deactivated batch of {len(users[:100])} users; {len(users[100:])} remain to process",
        ]
        self.assertEqual(m.output, log_output)

        for user in users:
            self.assertTrue(user.long_term_idle)

        with self.assertLogs(logger_string, level="INFO") as m:
            do_soft_activate_users(users)

        log_output = [f"INFO:{logger_string}:Soft reactivated user {user.id}" for user in users]
        self.assertEqual(m.output, log_output)

        for user in users:
            user.refresh_from_db()
            self.assertFalse(user.long_term_idle)

    def test_soft_reactivation_uses_deferred_work_queue_by_default(self) -> None:
        user = self.example_user("hamlet")
        with mock.patch("zerver.lib.soft_deactivation.queue_event_on_commit") as mock_queue:
            queue_soft_reactivation(user.id)
        mock_queue.assert_called_once_with(
            "deferred_work",
            {"type": "soft_reactivate", "user_profile_id": user.id, "notify_client": False},
        )

        with mock.patch("zerver.lib.soft_deactivation.queue_event_on_commit") as mock_queue:
            queue_soft_reactivation(user.id, notify_client=True)
        mock_queue.assert_called_once_with(
            "deferred_work",
            {"type": "soft_reactivate", "user_profile_id": user.id, "notify_client": True},
        )

    @override_settings(DEDICATED_SOFT_REACTIVATION_QUEUE=True)
    def test_soft_reactivation_uses_dedicated_queue_when_enabled(self) -> None:
        user = self.example_user("hamlet")

        # With the option enabled, reactivations route to the dedicated queue.
        with mock.patch("zerver.lib.soft_deactivation.queue_event_on_commit") as mock_queue:
            queue_soft_reactivation(user.id)
        mock_queue.assert_called_once_with(
            "soft_reactivation",
            {"type": "soft_reactivate", "user_profile_id": user.id, "notify_client": False},
        )

        # And the dedicated queue's worker reactivates the user end to end.
        self.subscribe(user, "Denmark")
        self.send_stream_message(user, "Denmark")
        with self.assertLogs(logger_string, level="INFO"):
            do_soft_deactivate_users([user])
        user.refresh_from_db()
        self.assertTrue(user.long_term_idle)
        with self.captureOnCommitCallbacks(execute=True):
            queue_soft_reactivation(user.id)
        user.refresh_from_db()
        self.assertFalse(user.long_term_idle)

    def test_get_users_for_catch_up(self) -> None:
        users = [
            self.example_user("hamlet"),
            self.example_user("iago"),
            self.example_user("cordelia"),
            self.example_user("ZOE"),
            self.example_user("othello"),
            self.example_user("prospero"),
            self.example_user("aaron"),
            self.example_user("polonius"),
            self.example_user("desdemona"),
            self.example_user("shiva"),
            self.example_user("imported_user"),
        ]
        for user_profile in UserProfile.objects.all().iterator():
            user_profile.long_term_idle = True
            user_profile.save(update_fields=["long_term_idle"])

        filter_kwargs = dict(realm=get_realm("zulip"))
        users_to_catch_up = get_soft_deactivated_users_for_catch_up(filter_kwargs)

        self.assert_length(users_to_catch_up, 11)
        for user in users_to_catch_up:
            self.assertTrue(user in users)

    def test_do_catch_up_users(self) -> None:
        stream = "Verona"
        hamlet = self.example_user("hamlet")
        users = [
            self.example_user("iago"),
            self.example_user("cordelia"),
        ]
        all_users = [*users, hamlet]
        for user in all_users:
            self.subscribe(user, stream)

        with self.assertLogs(logger_string, level="INFO") as m:
            do_soft_deactivate_users(users)

        log_output = [
            *(f"INFO:{logger_string}:Soft deactivated user {user.id}" for user in users),
            f"INFO:{logger_string}:Soft-deactivated batch of {len(users[:100])} users; {len(users[100:])} remain to process",
        ]
        self.assertEqual(m.output, log_output)

        for user in users:
            self.assertTrue(user.long_term_idle)

        message_id = self.send_stream_message(hamlet, stream, "Hello world!")
        already_received = UserMessage.objects.filter(message_id=message_id).count()

        with self.assertLogs(logger_string, level="INFO") as m:
            do_catch_up_soft_deactivated_users(
                UserProfile.objects.filter(id__in=[user.id for user in users])
            )
        self.assertEqual(
            m.output, [f"INFO:{logger_string}:Caught up {len(users)} soft-deactivated users"]
        )

        catch_up_received = UserMessage.objects.filter(message_id=message_id).count()
        self.assertEqual(already_received + len(users), catch_up_received)

        for user in users:
            user.refresh_from_db()
            self.assertTrue(user.long_term_idle)
            self.assertEqual(user.last_active_message_id, message_id)

    def test_do_auto_soft_deactivate_users(self) -> None:
        users = [
            self.example_user("iago"),
            self.example_user("cordelia"),
            self.example_user("ZOE"),
            self.example_user("othello"),
            self.example_user("prospero"),
            self.example_user("aaron"),
            self.example_user("polonius"),
            self.example_user("desdemona"),
        ]
        sender = self.example_user("hamlet")
        realm = get_realm("zulip")
        stream_name = "announce"
        for user in [*users, sender]:
            self.subscribe(user, stream_name)

        client, _ = Client.objects.get_or_create(name="website")
        query = "/some/random/endpoint"
        last_visit = timezone_now()
        count = 150
        for user_profile in users:
            UserActivity.objects.get_or_create(
                user_profile=user_profile,
                client=client,
                query=query,
                count=count,
                last_visit=last_visit,
            )

        with self.assertLogs(logger_string, level="INFO") as m:
            users_deactivated = do_auto_soft_deactivate_users(-1, realm)

        log_output = [
            *(f"INFO:{logger_string}:Soft deactivated user {user.id}" for user in users),
            f"INFO:{logger_string}:Soft-deactivated batch of {len(users[:100])} users; {len(users[100:])} remain to process",
            f"INFO:{logger_string}:Caught up {len(users)} soft-deactivated users",
        ]
        self.assertEqual(set(m.output), set(log_output))

        self.assert_length(users_deactivated, len(users))
        for user in users:
            self.assertTrue(user in users_deactivated)

        # Verify that deactivated users are caught up automatically

        message_id = self.send_stream_message(sender, stream_name)
        received_count = UserMessage.objects.filter(
            user_profile__in=users, message_id=message_id
        ).count()
        self.assertEqual(0, received_count)

        with self.assertLogs(logger_string, level="INFO") as m:
            users_deactivated = do_auto_soft_deactivate_users(-1, realm)

        log_output = [f"INFO:{logger_string}:Caught up {len(users)} soft-deactivated users"]
        self.assertEqual(set(m.output), set(log_output))

        self.assert_length(users_deactivated, 0)  # all users are already deactivated
        received_count = UserMessage.objects.filter(
            user_profile__in=users, message_id=message_id
        ).count()
        self.assert_length(users, received_count)

        # Verify that deactivated users are NOT caught up if
        # AUTO_CATCH_UP_SOFT_DEACTIVATED_USERS is off

        message_id = self.send_stream_message(sender, stream_name)
        received_count = UserMessage.objects.filter(
            user_profile__in=users, message_id=message_id
        ).count()
        self.assertEqual(0, received_count)

        with (
            self.settings(AUTO_CATCH_UP_SOFT_DEACTIVATED_USERS=False),
            self.assertLogs(logger_string, level="INFO") as m,
        ):
            users_deactivated = do_auto_soft_deactivate_users(-1, realm)
        self.assertEqual(
            m.output,
            [
                f"INFO:{logger_string}:Not catching up users since AUTO_CATCH_UP_SOFT_DEACTIVATED_USERS is off"
            ],
        )

        self.assert_length(users_deactivated, 0)  # all users are already deactivated
        received_count = UserMessage.objects.filter(
            user_profile__in=users, message_id=message_id
        ).count()
        self.assertEqual(0, received_count)


class SoftDeactivationMessageTest(ZulipTestCase):
    def test_reactivate_user_if_soft_deactivated(self) -> None:
        recipient_list = [self.example_user("hamlet"), self.example_user("iago")]
        for user_profile in recipient_list:
            self.subscribe(user_profile, "Denmark")

        sender = self.example_user("iago")
        stream_name = "Denmark"
        topic_name = "foo"

        def last_realm_audit_log_entry(event_type: int) -> RealmAuditLog:
            return RealmAuditLog.objects.filter(event_type=event_type).order_by("-event_time")[0]

        long_term_idle_user = self.example_user("hamlet")
        # We are sending this message to ensure that long_term_idle_user has
        # at least one UserMessage row.
        self.send_stream_message(long_term_idle_user, stream_name)
        with self.assertLogs(logger_string, level="INFO") as info_logs:
            do_soft_deactivate_users([long_term_idle_user])
        self.assertEqual(
            info_logs.output,
            [
                f"INFO:{logger_string}:Soft deactivated user {long_term_idle_user.id}",
                f"INFO:{logger_string}:Soft-deactivated batch of 1 users; 0 remain to process",
            ],
        )

        message = "Test message 1"
        message_id = self.send_stream_message(sender, stream_name, message, topic_name)
        idle_user_msg_list = get_user_messages(long_term_idle_user)
        idle_user_msg_count = len(idle_user_msg_list)
        self.assertNotEqual(idle_user_msg_list[-1].content, message)
        with self.assert_database_query_count(10):
            reactivate_user_if_soft_deactivated(long_term_idle_user)
        self.assertFalse(long_term_idle_user.long_term_idle)
        self.assertEqual(
            last_realm_audit_log_entry(AuditLogEventType.USER_SOFT_ACTIVATED).modified_user,
            long_term_idle_user,
        )
        idle_user_msg_list = get_user_messages(long_term_idle_user)
        self.assert_length(idle_user_msg_list, idle_user_msg_count + 1)
        self.assertEqual(idle_user_msg_list[-1].content, message)
        long_term_idle_user.refresh_from_db()
        self.assertEqual(long_term_idle_user.last_active_message_id, message_id)

    def test_reactivate_user_skips_backfill_if_already_reactivated(self) -> None:
        # A stale in-memory long_term_idle must not trigger a second backfill:
        # re-reading the flag finds it already cleared.
        user = self.example_user("hamlet")
        self.subscribe(user, "Denmark")
        self.send_stream_message(user, "Denmark")
        with self.assertLogs(logger_string, level="INFO"):
            do_soft_deactivate_users([user])
        user.refresh_from_db()
        self.assertTrue(user.long_term_idle)

        # Clear the flag in the database directly, leaving our copy stale.
        UserProfile.objects.filter(id=user.id).update(long_term_idle=False)
        self.assertTrue(user.long_term_idle)

        with mock.patch("zerver.lib.soft_deactivation.add_missing_messages") as mock_backfill:
            result = reactivate_user_if_soft_deactivated(user)
        mock_backfill.assert_not_called()
        self.assertIsNone(result)
        self.assertFalse(user.long_term_idle)

    def test_reactivate_is_noop_for_active_user(self) -> None:
        # A user who is not long-term-idle takes the fast path: no row lock,
        # no backfill, and no database queries at all.
        user = self.example_user("hamlet")
        self.assertFalse(user.long_term_idle)
        with (
            mock.patch("zerver.lib.soft_deactivation.add_missing_messages") as mock_backfill,
            self.assert_database_query_count(0),
        ):
            result = reactivate_user_if_soft_deactivated(user)
        self.assertIsNone(result)
        mock_backfill.assert_not_called()

    def test_add_missing_messages(self) -> None:
        recipient_list = [self.example_user("hamlet"), self.example_user("iago")]
        for user_profile in recipient_list:
            self.subscribe(user_profile, "Denmark")

        sender = self.example_user("iago")
        realm = sender.realm
        sending_client = make_client(name="test suite")
        stream_name = "Denmark"
        stream = get_stream(stream_name, realm)
        topic_name = "foo"

        def send_fake_message(message_content: str, stream: Stream) -> Message:
            """
            The purpose of this helper is to create a Message object without corresponding
            UserMessage rows being created.
            """
            recipient = stream.recipient
            message = Message(
                sender=sender,
                realm=realm,
                recipient=recipient,
                content=message_content,
                date_sent=timezone_now(),
                sending_client=sending_client,
            )
            message.set_topic_name(topic_name)
            message.save()
            return message

        long_term_idle_user = self.example_user("hamlet")
        self.send_stream_message(long_term_idle_user, stream_name)
        with self.assertLogs(logger_string, level="INFO") as info_logs:
            do_soft_deactivate_users([long_term_idle_user])
        self.assertEqual(
            info_logs.output,
            [
                f"INFO:{logger_string}:Soft deactivated user {long_term_idle_user.id}",
                f"INFO:{logger_string}:Soft-deactivated batch of 1 users; 0 remain to process",
            ],
        )

        # Test that add_missing_messages() in simplest case of adding a
        # message for which UserMessage row doesn't exist for this user.
        sent_message = send_fake_message("Test message 1", stream)
        idle_user_msg_list = get_user_messages(long_term_idle_user)
        idle_user_msg_count = len(idle_user_msg_list)
        self.assertNotEqual(idle_user_msg_list[-1], sent_message)
        with self.assert_database_query_count(6):
            add_missing_messages(long_term_idle_user)
        idle_user_msg_list = get_user_messages(long_term_idle_user)
        self.assert_length(idle_user_msg_list, idle_user_msg_count + 1)
        self.assertEqual(idle_user_msg_list[-1], sent_message)
        long_term_idle_user.refresh_from_db()
        self.assertEqual(long_term_idle_user.last_active_message_id, sent_message.id)

        # Test that add_missing_messages() only adds messages that aren't
        # already present in the UserMessage table. This test works on the
        # fact that previous test just above this added a message but didn't
        # updated the last_active_message_id field for the user.
        sent_message = send_fake_message("Test message 2", stream)
        idle_user_msg_list = get_user_messages(long_term_idle_user)
        idle_user_msg_count = len(idle_user_msg_list)
        self.assertNotEqual(idle_user_msg_list[-1], sent_message)
        with self.assert_database_query_count(6):
            add_missing_messages(long_term_idle_user)
        idle_user_msg_list = get_user_messages(long_term_idle_user)
        self.assert_length(idle_user_msg_list, idle_user_msg_count + 1)
        self.assertEqual(idle_user_msg_list[-1], sent_message)
        long_term_idle_user.refresh_from_db()
        self.assertEqual(long_term_idle_user.last_active_message_id, sent_message.id)

        # Test UserMessage rows are created correctly in case of stream
        # Subscription was altered by admin while user was away.

        # Test for a public stream.
        sent_message_list = []
        sent_message_list.append(send_fake_message("Test message 3", stream))
        # Alter subscription to stream.
        self.unsubscribe(long_term_idle_user, stream_name)
        send_fake_message("Test message 4", stream)
        self.subscribe(long_term_idle_user, stream_name)
        sent_message_list.append(send_fake_message("Test message 5", stream))
        sent_message_list.reverse()
        idle_user_msg_list = get_user_messages(long_term_idle_user)
        idle_user_msg_count = len(idle_user_msg_list)
        for sent_message in sent_message_list:
            self.assertNotEqual(idle_user_msg_list.pop(), sent_message)
        with self.assert_database_query_count(6):
            add_missing_messages(long_term_idle_user)
        idle_user_msg_list = get_user_messages(long_term_idle_user)
        self.assert_length(idle_user_msg_list, idle_user_msg_count + 2)
        for sent_message in sent_message_list:
            self.assertEqual(idle_user_msg_list.pop(), sent_message)
        long_term_idle_user.refresh_from_db()
        self.assertEqual(long_term_idle_user.last_active_message_id, sent_message_list[0].id)

        # Test consecutive subscribe/unsubscribe in a public stream
        sent_message_list = []

        sent_message_list.append(send_fake_message("Test message 6", stream))
        # Unsubscribe from stream and then immediately subscribe back again.
        self.unsubscribe(long_term_idle_user, stream_name)
        self.subscribe(long_term_idle_user, stream_name)
        sent_message_list.append(send_fake_message("Test message 7", stream))
        # Again unsubscribe from stream and send a message.
        # This will make sure that if initially in an unsubscribed state
        # a consecutive subscribe/unsubscribe doesn't misbehave.
        self.unsubscribe(long_term_idle_user, stream_name)
        send_fake_message("Test message 8", stream)
        # Do a subscribe and unsubscribe immediately.
        self.subscribe(long_term_idle_user, stream_name)
        self.unsubscribe(long_term_idle_user, stream_name)

        sent_message_list.reverse()
        idle_user_msg_list = get_user_messages(long_term_idle_user)
        idle_user_msg_count = len(idle_user_msg_list)
        for sent_message in sent_message_list:
            self.assertNotEqual(idle_user_msg_list.pop(), sent_message)
        with self.assert_database_query_count(6):
            add_missing_messages(long_term_idle_user)
        idle_user_msg_list = get_user_messages(long_term_idle_user)
        self.assert_length(idle_user_msg_list, idle_user_msg_count + 2)
        for sent_message in sent_message_list:
            self.assertEqual(idle_user_msg_list.pop(), sent_message)
        long_term_idle_user.refresh_from_db()
        self.assertEqual(long_term_idle_user.last_active_message_id, sent_message_list[0].id)

        # Test for when user unsubscribes before soft deactivation
        # (must reactivate them in order to do this).

        do_soft_activate_users([long_term_idle_user])
        self.subscribe(long_term_idle_user, stream_name)
        # Send a real message to update last_active_message_id
        sent_message_id = self.send_stream_message(sender, stream_name, "Test message 9")
        self.unsubscribe(long_term_idle_user, stream_name)
        # Soft deactivate and send another message to the unsubscribed stream.
        with self.assertLogs(logger_string, level="INFO") as info_logs:
            do_soft_deactivate_users([long_term_idle_user])
        self.assertEqual(
            info_logs.output,
            [
                f"INFO:{logger_string}:Soft deactivated user {long_term_idle_user.id}",
                f"INFO:{logger_string}:Soft-deactivated batch of 1 users; 0 remain to process",
            ],
        )
        send_fake_message("Test message 10", stream)

        idle_user_msg_list = get_user_messages(long_term_idle_user)
        idle_user_msg_count = len(idle_user_msg_list)
        self.assertEqual(idle_user_msg_list[-1].id, sent_message_id)
        # There are no streams to fetch missing messages from, so
        # the Message.objects query will be avoided.
        with self.assert_database_query_count(3):
            add_missing_messages(long_term_idle_user)
        idle_user_msg_list = get_user_messages(long_term_idle_user)
        # No new UserMessage rows should have been created.
        self.assert_length(idle_user_msg_list, idle_user_msg_count)

        # Note: At this point in this test we have long_term_idle_user
        # unsubscribed from the 'Denmark' stream.

        # Test for a private stream.
        stream_name = "Core"
        private_stream = self.make_stream("Core", invite_only=True)
        self.subscribe(self.example_user("iago"), stream_name)
        sent_message_list = []
        send_fake_message("Test message 11", private_stream)
        self.subscribe(self.example_user("hamlet"), stream_name)
        sent_message_list.append(send_fake_message("Test message 12", private_stream))
        self.unsubscribe(long_term_idle_user, stream_name)
        send_fake_message("Test message 13", private_stream)
        self.subscribe(long_term_idle_user, stream_name)
        sent_message_list.append(send_fake_message("Test message 14", private_stream))
        sent_message_list.reverse()
        idle_user_msg_list = get_user_messages(long_term_idle_user)
        idle_user_msg_count = len(idle_user_msg_list)
        for sent_message in sent_message_list:
            self.assertNotEqual(idle_user_msg_list.pop(), sent_message)
        with self.assert_database_query_count(6):
            add_missing_messages(long_term_idle_user)
        idle_user_msg_list = get_user_messages(long_term_idle_user)
        self.assert_length(idle_user_msg_list, idle_user_msg_count + 2)
        for sent_message in sent_message_list:
            self.assertEqual(idle_user_msg_list.pop(), sent_message)
        long_term_idle_user.refresh_from_db()
        self.assertEqual(long_term_idle_user.last_active_message_id, sent_message_list[0].id)

    @mock.patch("zerver.lib.soft_deactivation.BULK_CREATE_BATCH_SIZE", 2)
    def test_add_missing_messages_pagination(self) -> None:
        recipient_list = [self.example_user("hamlet"), self.example_user("iago")]
        stream_name = "Denmark"
        for user_profile in recipient_list:
            self.subscribe(user_profile, stream_name)

        sender = self.example_user("iago")
        long_term_idle_user = self.example_user("hamlet")
        self.send_stream_message(long_term_idle_user, stream_name)
        with self.assertLogs(logger_string, level="INFO") as info_logs:
            do_soft_deactivate_users([long_term_idle_user])
        self.assertEqual(
            info_logs.output,
            [
                f"INFO:{logger_string}:Soft deactivated user {long_term_idle_user.id}",
                f"INFO:{logger_string}:Soft-deactivated batch of 1 users; 0 remain to process",
            ],
        )

        num_new_messages = 5
        message_ids = []
        for _ in range(num_new_messages):
            message_id = self.send_stream_message(sender, stream_name)
            message_ids.append(message_id)

        idle_user_msg_list = get_user_messages(long_term_idle_user)
        idle_user_msg_count = len(idle_user_msg_list)
        with self.assert_database_query_count(12):
            add_missing_messages(long_term_idle_user)
        idle_user_msg_list = get_user_messages(long_term_idle_user)
        self.assert_length(idle_user_msg_list, idle_user_msg_count + num_new_messages)
        long_term_idle_user.refresh_from_db()
        self.assertEqual(long_term_idle_user.last_active_message_id, message_ids[-1])

    def soft_deactivate_and_send_messages(self, num_messages: int) -> tuple[UserProfile, list[int]]:
        long_term_idle_user = self.example_user("hamlet")
        sender = self.example_user("iago")
        stream_name = "Denmark"
        for user_profile in [long_term_idle_user, sender]:
            self.subscribe(user_profile, stream_name)
        self.send_stream_message(long_term_idle_user, stream_name)
        self.soft_deactivate_user(long_term_idle_user)

        message_ids = [self.send_stream_message(sender, stream_name) for _ in range(num_messages)]
        self.assertFalse(
            UserMessage.objects.filter(
                user_profile=long_term_idle_user, message_id__in=message_ids
            ).exists()
        )
        return long_term_idle_user, message_ids

    def saved_message_ids(self, user_profile: UserProfile, message_ids: list[int]) -> list[int]:
        return sorted(
            UserMessage.objects.filter(
                user_profile=user_profile, message_id__in=message_ids
            ).values_list("message_id", flat=True)
        )

    @contextmanager
    def concurrent_change_before_saving(
        self, change: Callable[[list[int]], None]
    ) -> Iterator[None]:
        """Calls `change`, standing in for another catch-up of the same
        user, after add_missing_messages has computed which messages
        are missing but before it saves any of them."""

        def filter_then_change(
            all_stream_messages: defaultdict[int, list[MissingMessageDict]],
            all_stream_subscription_logs: defaultdict[int, list[RealmAuditLog]],
        ) -> list[int]:
            missing_message_ids = filter_by_subscription_history(
                all_stream_messages, all_stream_subscription_logs
            )
            change(missing_message_ids)
            return missing_message_ids

        with mock.patch(
            "zerver.lib.soft_deactivation.filter_by_subscription_history",
            side_effect=filter_then_change,
        ):
            yield

    @mock.patch("zerver.lib.soft_deactivation.BULK_CREATE_BATCH_SIZE", 2)
    def test_reactivate_user_resumes_interrupted_catch_up(self) -> None:
        """A catch-up that's interrupted partway through, for example by
        a request timeout, keeps the batches it saved, and the next
        attempt saves only the rest."""
        long_term_idle_user, sent_message_ids = self.soft_deactivate_and_send_messages(5)

        def interrupt_second_batch(
            *, user_ids: list[int], message_ids: list[int], flags: int
        ) -> None:
            if message_ids[0] == sent_message_ids[2]:
                raise OperationalError("interrupted")
            bulk_insert_all_ums(user_ids=user_ids, message_ids=message_ids, flags=flags)

        with (
            mock.patch(
                "zerver.lib.soft_deactivation.bulk_insert_all_ums",
                side_effect=interrupt_second_batch,
            ),
            self.assertRaises(OperationalError),
        ):
            reactivate_user_if_soft_deactivated(long_term_idle_user)
        self.assertEqual(
            self.saved_message_ids(long_term_idle_user, sent_message_ids), sent_message_ids[:2]
        )
        saved_user = UserProfile.objects.get(id=long_term_idle_user.id)
        self.assertTrue(saved_user.long_term_idle)
        self.assertEqual(saved_user.last_active_message_id, sent_message_ids[1])

        progress_at_start: list[int | None] = []

        def record_progress(user_profile: UserProfile) -> None:
            progress_at_start.append(user_profile.last_active_message_id)
            add_missing_messages(user_profile)

        with (
            mock.patch(
                "zerver.lib.soft_deactivation.add_missing_messages", side_effect=record_progress
            ),
            mock.patch(
                "zerver.lib.soft_deactivation.bulk_insert_all_ums", wraps=bulk_insert_all_ums
            ) as mock_insert,
        ):
            result = reactivate_user_if_soft_deactivated(long_term_idle_user)
        self.assertEqual(result, long_term_idle_user)
        # The second attempt looks for missing messages only after the saved ones.
        self.assertEqual(progress_at_start, [sent_message_ids[1]])
        self.assertEqual(
            [call.kwargs["message_ids"] for call in mock_insert.call_args_list],
            [sent_message_ids[2:4], sent_message_ids[4:]],
        )
        self.assertEqual(
            self.saved_message_ids(long_term_idle_user, sent_message_ids), sent_message_ids
        )
        saved_user.refresh_from_db()
        self.assertFalse(saved_user.long_term_idle)
        self.assertEqual(saved_user.last_active_message_id, sent_message_ids[-1])

    @mock.patch("zerver.lib.soft_deactivation.BULK_CREATE_BATCH_SIZE", 2)
    def test_add_missing_messages_skips_messages_saved_concurrently(self) -> None:
        """Messages that another catch-up of the same user saves after
        this one has computed which messages are missing aren't saved
        again."""
        long_term_idle_user, sent_message_ids = self.soft_deactivate_and_send_messages(5)

        def save_first_batch(missing_message_ids: list[int]) -> None:
            bulk_insert_all_ums(
                user_ids=[long_term_idle_user.id], message_ids=missing_message_ids[:2], flags=0
            )
            UserProfile.objects.filter(id=long_term_idle_user.id).update(
                last_active_message_id=missing_message_ids[1]
            )

        with (
            self.concurrent_change_before_saving(save_first_batch),
            mock.patch(
                "zerver.lib.soft_deactivation.bulk_insert_all_ums", wraps=bulk_insert_all_ums
            ) as mock_insert,
        ):
            add_missing_messages(long_term_idle_user)
        self.assertEqual(
            [call.kwargs["message_ids"] for call in mock_insert.call_args_list],
            [sent_message_ids[2:4], sent_message_ids[4:]],
        )
        self.assertEqual(
            self.saved_message_ids(long_term_idle_user, sent_message_ids), sent_message_ids
        )
        long_term_idle_user.refresh_from_db()
        self.assertEqual(long_term_idle_user.last_active_message_id, sent_message_ids[-1])

    @mock.patch("zerver.lib.soft_deactivation.BULK_CREATE_BATCH_SIZE", 2)
    def test_add_missing_messages_saves_nothing_if_all_saved_concurrently(self) -> None:
        """If another catch-up of the same user saves every missing
        message after this one has computed which are missing, this one
        has nothing left to save."""
        long_term_idle_user, sent_message_ids = self.soft_deactivate_and_send_messages(3)

        def save_all(missing_message_ids: list[int]) -> None:
            bulk_insert_all_ums(
                user_ids=[long_term_idle_user.id], message_ids=missing_message_ids, flags=0
            )
            UserProfile.objects.filter(id=long_term_idle_user.id).update(
                last_active_message_id=missing_message_ids[-1]
            )

        with (
            self.concurrent_change_before_saving(save_all),
            mock.patch("zerver.lib.soft_deactivation.bulk_insert_all_ums") as mock_insert,
        ):
            add_missing_messages(long_term_idle_user)
        mock_insert.assert_not_called()
        self.assertEqual(
            self.saved_message_ids(long_term_idle_user, sent_message_ids), sent_message_ids
        )

    @mock.patch("zerver.lib.soft_deactivation.BULK_CREATE_BATCH_SIZE", 2)
    def test_reactivate_user_stops_if_reactivated_concurrently(self) -> None:
        """If another reactivation of the same user finishes after this
        one has computed which messages are missing, this one saves
        nothing and doesn't record a second reactivation."""
        long_term_idle_user, sent_message_ids = self.soft_deactivate_and_send_messages(5)

        def finish_reactivation(missing_message_ids: list[int]) -> None:
            UserProfile.objects.filter(id=long_term_idle_user.id).update(long_term_idle=False)

        with (
            self.concurrent_change_before_saving(finish_reactivation),
            mock.patch("zerver.lib.soft_deactivation.bulk_insert_all_ums") as mock_insert,
        ):
            result = reactivate_user_if_soft_deactivated(long_term_idle_user)
        self.assertIsNone(result)
        mock_insert.assert_not_called()
        self.assertEqual(self.saved_message_ids(long_term_idle_user, sent_message_ids), [])
        self.assertFalse(long_term_idle_user.long_term_idle)
        self.assertFalse(
            RealmAuditLog.objects.filter(
                modified_user=long_term_idle_user,
                event_type=AuditLogEventType.USER_SOFT_ACTIVATED,
            ).exists()
        )

    def test_user_message_filter(self) -> None:
        # In this test we are basically testing out the logic used out in
        # do_send_messages() in action.py for filtering the messages for which
        # UserMessage rows should be created for a soft-deactivated user.
        AlertWord.objects.all().delete()

        long_term_idle_user = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        sender = self.example_user("iago")
        stream_name = "Brand New Stream"
        topic_name = "foo"
        realm_id = cordelia.realm_id

        self.subscribe(long_term_idle_user, stream_name)
        self.subscribe(cordelia, stream_name)
        self.subscribe(sender, stream_name)

        stream_id = get_stream(stream_name, cordelia.realm).id

        def send_stream_message(content: str) -> None:
            self.send_stream_message(sender, stream_name, content, topic_name)

        def send_personal_message(content: str) -> None:
            self.send_personal_message(sender, self.example_user("hamlet"), content)

        self.send_stream_message(long_term_idle_user, stream_name)

        with self.assertLogs(logger_string, level="INFO") as info_logs:
            do_soft_deactivate_users([long_term_idle_user])

        self.assertEqual(
            info_logs.output,
            [
                f"INFO:{logger_string}:Soft deactivated user {long_term_idle_user.id}",
                f"INFO:{logger_string}:Soft-deactivated batch of 1 users; 0 remain to process",
            ],
        )

        def assert_um_count(user: UserProfile, count: int) -> None:
            user_messages = get_user_messages(user)
            self.assert_length(user_messages, count)

        def assert_last_um_content(user: UserProfile, content: str, negate: bool = False) -> None:
            user_messages = get_user_messages(user)
            if negate:
                self.assertNotEqual(user_messages[-1].content, content)
            else:
                self.assertEqual(user_messages[-1].content, content)

        def assert_num_possible_users(
            expected_count: int,
            *,
            possible_stream_wildcard_mention: bool = False,
            topic_participant_user_ids: AbstractSet[int] = set(),
            possibly_mentioned_user_ids: AbstractSet[int] = set(),
        ) -> None:
            self.assertEqual(
                len(
                    get_subscriptions_for_send_message(
                        realm_id=realm_id,
                        stream_id=stream_id,
                        topic_name=topic_name,
                        possible_stream_wildcard_mention=possible_stream_wildcard_mention,
                        topic_participant_user_ids=topic_participant_user_ids,
                        possibly_mentioned_user_ids=possibly_mentioned_user_ids,
                    )
                ),
                expected_count,
            )

        def assert_stream_message_sent_to_idle_user(
            content: str,
            *,
            possible_stream_wildcard_mention: bool = False,
            topic_participant_user_ids: AbstractSet[int] = set(),
            possibly_mentioned_user_ids: AbstractSet[int] = set(),
        ) -> None:
            assert_num_possible_users(
                expected_count=3,
                possible_stream_wildcard_mention=possible_stream_wildcard_mention,
                topic_participant_user_ids=topic_participant_user_ids,
                possibly_mentioned_user_ids=possibly_mentioned_user_ids,
            )
            general_user_msg_count = len(get_user_messages(cordelia))
            soft_deactivated_user_msg_count = len(get_user_messages(long_term_idle_user))
            send_stream_message(content)
            assert_um_count(long_term_idle_user, soft_deactivated_user_msg_count + 1)
            assert_um_count(cordelia, general_user_msg_count + 1)
            assert_last_um_content(long_term_idle_user, content)
            assert_last_um_content(cordelia, content)

        def assert_stream_message_not_sent_to_idle_user(
            content: str,
            *,
            possibly_mentioned_user_ids: AbstractSet[int] = set(),
            false_alarm_row: bool = False,
        ) -> None:
            if false_alarm_row:
                # We will query for our idle user if he has **ANY** alert
                # words, but we won't actually write a UserMessage row until
                # we truly parse the message. We also get false alarms for
                # messages with quoted mentions.
                assert_num_possible_users(
                    3, possibly_mentioned_user_ids=possibly_mentioned_user_ids
                )
            else:
                assert_num_possible_users(2)
            general_user_msg_count = len(get_user_messages(cordelia))
            soft_deactivated_user_msg_count = len(get_user_messages(long_term_idle_user))
            send_stream_message(content)
            assert_um_count(long_term_idle_user, soft_deactivated_user_msg_count)
            assert_um_count(cordelia, general_user_msg_count + 1)
            assert_last_um_content(long_term_idle_user, content, negate=True)
            assert_last_um_content(cordelia, content)

        # Test that sending a message to a stream with soft deactivated user
        # doesn't end up creating UserMessage row for deactivated user.
        assert_stream_message_not_sent_to_idle_user("Test message 1")

        sub = get_subscription(stream_name, long_term_idle_user)

        # Sub settings override user settings.
        sub.push_notifications = True
        sub.save()
        assert_stream_message_sent_to_idle_user("Sub push")

        sub.push_notifications = False
        sub.save()
        assert_stream_message_not_sent_to_idle_user("Sub no push")

        # Let user defaults take over
        sub.push_notifications = None
        sub.save()

        long_term_idle_user.enable_stream_push_notifications = True
        long_term_idle_user.save()
        assert_stream_message_sent_to_idle_user("User push")

        long_term_idle_user.enable_stream_push_notifications = False
        long_term_idle_user.save()
        assert_stream_message_not_sent_to_idle_user("User no push")

        # Sub settings override user settings.
        sub.email_notifications = True
        sub.save()
        assert_stream_message_sent_to_idle_user("Sub email")

        sub.email_notifications = False
        sub.save()
        assert_stream_message_not_sent_to_idle_user("Sub no email")

        # Let user defaults take over
        sub.email_notifications = None
        sub.save()

        long_term_idle_user.enable_stream_email_notifications = True
        long_term_idle_user.save()
        assert_stream_message_sent_to_idle_user("User email")

        long_term_idle_user.enable_stream_email_notifications = False
        long_term_idle_user.save()
        assert_stream_message_not_sent_to_idle_user("User no email")

        # Test sending a direct message to soft deactivated user creates
        # UserMessage row.
        soft_deactivated_user_msg_count = len(get_user_messages(long_term_idle_user))
        message = "Test direct message"
        send_personal_message(message)
        assert_um_count(long_term_idle_user, soft_deactivated_user_msg_count + 1)
        assert_last_um_content(long_term_idle_user, message)

        # Test UserMessage row is created while user is deactivated if
        # user itself is mentioned.
        assert_stream_message_sent_to_idle_user(
            "Test @**King Hamlet** mention",
            possibly_mentioned_user_ids={long_term_idle_user.id},
        )

        assert_stream_message_not_sent_to_idle_user(
            "Test `@**King Hamlet**` mention",
            possibly_mentioned_user_ids={long_term_idle_user.id},
            false_alarm_row=True,
        )

        # Test UserMessage row is created while user is deactivated if
        # a group they're in is mentioned.
        assert_stream_message_sent_to_idle_user(
            "Test @*hamletcharacters* mention",
            possibly_mentioned_user_ids={long_term_idle_user.id, cordelia.id},
        )

        assert_stream_message_not_sent_to_idle_user(
            "Test `@*hamletcharacters*` mention",
            possibly_mentioned_user_ids={long_term_idle_user.id, cordelia.id},
            false_alarm_row=True,
        )

        # Test UserMessage row is not created while user is deactivated if
        # anyone is mentioned but the user.
        assert_stream_message_not_sent_to_idle_user("Test @**Cordelia, Lear's daughter**  mention")

        # Test UserMessage row is created while user is deactivated if
        # there is a stream wildcard mention such as @all or @everyone
        for stream_wildcard in stream_wildcards:
            assert_stream_message_sent_to_idle_user(
                f"Test @**{stream_wildcard}** mention", possible_stream_wildcard_mention=True
            )
        assert_stream_message_not_sent_to_idle_user("Test @**bogus** mention")

        # Test UserMessage row is created while user is deactivated if
        # there is a topic wildcard mention i.e. @topic
        do_soft_activate_users([long_term_idle_user])
        self.send_stream_message(long_term_idle_user, stream_name, "Hi", topic_name)
        topic_participant_user_ids = {long_term_idle_user.id}

        do_soft_deactivate_users([long_term_idle_user])
        assert_stream_message_sent_to_idle_user(
            "Test @**topic** mention", topic_participant_user_ids=topic_participant_user_ids
        )

        # Test UserMessage row is created while user is deactivated if there
        # is an alert word in message.
        do_add_alert_words(long_term_idle_user, ["test_alert_word"])
        assert_stream_message_sent_to_idle_user("Testing test_alert_word")

        do_add_alert_words(cordelia, ["cordelia"])
        assert_stream_message_not_sent_to_idle_user("cordelia", false_alarm_row=True)

        # Test UserMessage row is not created while user is deactivated if
        # message is a me message.
        assert_stream_message_not_sent_to_idle_user("/me says test", false_alarm_row=True)

        # Sanity check after removing the alert word for Hamlet.
        AlertWord.objects.filter(user_profile=long_term_idle_user).delete()
        assert_stream_message_not_sent_to_idle_user("no alert words")


class SoftReactivationReturnTests(ZulipTestCase):
    queue_data = EventQueueData(queue_id="test-queue-id", idle_queue_timeout_secs=600)

    def make_activity(
        self,
        user: UserProfile,
        *,
        days_ago: int,
        client_name: str = "website",
        query: str = "/json/register",
    ) -> None:
        UserActivity.objects.create(
            user_profile=user,
            client=make_client(client_name),
            query=query,
            count=1,
            last_visit=timezone_now() - timedelta(days=days_ago),
        )

    def test_get_days_since_last_visit(self) -> None:
        user = self.example_user("hamlet")
        UserActivity.objects.filter(user_profile=user).delete()
        self.assertIsNone(get_days_since_last_visit(user))

        self.make_activity(user, days_ago=30)
        self.make_activity(user, days_ago=90, client_name="ZulipMobile", query="/api/v1/events")
        self.assertEqual(get_days_since_last_visit(user), 30)

        self.make_activity(self.example_user("othello"), days_ago=2)
        self.assertEqual(get_days_since_last_visit(user), 30)

        # The visit that is loading this page does not shorten the away-time.
        self.make_activity(user, days_ago=0, query="/")
        self.assertEqual(get_days_since_last_visit(user), 30)

        # A visit from earlier today is not an away-time worth reporting.
        UserActivity.objects.filter(user_profile=user).update(
            last_visit=timezone_now() - timedelta(hours=6)
        )
        self.assertIsNone(get_days_since_last_visit(user))

    def test_deferring_client_gets_reactivating_response(self) -> None:
        user = self.example_user("hamlet")
        self.soft_deactivate_user(user)
        self.make_activity(user, days_ago=45)
        self.login_user(user)

        with (
            mock.patch(
                "zerver.lib.events.request_event_queue", return_value=self.queue_data
            ) as mock_request_queue,
            mock.patch("zerver.lib.events.queue_soft_reactivation") as mock_enqueue,
        ):
            result = self.client_post(
                "/json/register", {"defer_long_term_idle_reactivation": "true"}
            )
            # The test client also validates this response against the OpenAPI
            # documentation.
            self.assertEqual(
                self.assert_json_success(result),
                {
                    "result": "success",
                    "msg": "",
                    "queue_id": "test-queue-id",
                    "idle_queue_timeout_secs": 600,
                    "zulip_version": ZULIP_VERSION,
                    "zulip_feature_level": API_FEATURE_LEVEL,
                    "zulip_merge_base": ZULIP_MERGE_BASE,
                    "long_term_idle": True,
                    "long_term_idle_days": 45,
                    "last_event_id": -1,
                },
            )
            self.assertEqual(mock_request_queue.call_args.kwargs["event_types"], ["long_term_idle"])
            mock_enqueue.assert_called_once_with(user.id, notify_client=True)
            user.refresh_from_db()
            self.assertTrue(user.long_term_idle)

            # A user whose last visit we cannot date gets a null away-time.
            UserActivity.objects.filter(user_profile=user).delete()
            result = self.client_post(
                "/json/register", {"defer_long_term_idle_reactivation": "true"}
            )
            self.assertIsNone(self.assert_json_success(result)["long_term_idle_days"])

    def test_client_not_deferring_reactivates_synchronously(self) -> None:
        user = self.example_user("hamlet")
        self.soft_deactivate_user(user)
        self.login_user(user)

        with (
            stub_event_queue_user_events(self.queue_data, []),
            self.assertLogs(logger_string, level="INFO"),
        ):
            result = self.client_post("/json/register")
        response = self.assert_json_success(result)
        self.assertNotIn("long_term_idle", response)
        self.assertNotIn("long_term_idle_days", response)
        user.refresh_from_db()
        self.assertFalse(user.long_term_idle)

    def test_deferring_client_non_idle_user_gets_normal_response(self) -> None:
        user = self.example_user("hamlet")
        self.assertFalse(user.long_term_idle)
        self.login_user(user)

        with (
            stub_event_queue_user_events(self.queue_data, []),
            mock.patch("zerver.lib.events.queue_soft_reactivation") as mock_enqueue,
        ):
            result = self.client_post(
                "/json/register", {"defer_long_term_idle_reactivation": "true"}
            )
        response = self.assert_json_success(result)
        self.assertNotIn("long_term_idle", response)
        self.assertEqual(response["queue_id"], "test-queue-id")
        self.assertIn("unread_msgs", response)
        self.assertIn("subscriptions", response)
        mock_enqueue.assert_not_called()

    def test_deferring_client_errors_when_queue_allocation_fails(self) -> None:
        user = self.example_user("hamlet")
        self.soft_deactivate_user(user)
        self.login_user(user)

        with (
            mock.patch("zerver.lib.events.request_event_queue", return_value=None),
            mock.patch("zerver.lib.events.queue_soft_reactivation") as mock_enqueue,
        ):
            result = self.client_post(
                "/json/register", {"defer_long_term_idle_reactivation": "true"}
            )
        self.assert_json_error(result, "Could not allocate event queue")
        mock_enqueue.assert_not_called()

    def test_workers_send_long_term_idle_event_to_waiting_client(self) -> None:
        user = self.example_user("hamlet")
        for worker, worker_logger in [
            (DeferredWorker(), "zerver.worker.deferred_work"),
            (SoftReactivationWorker(), "zerver.worker.soft_reactivation"),
        ]:
            self.soft_deactivate_user(user)
            with (
                self.capture_send_event_calls(expected_num_events=1) as events,
                self.assertLogs("zulip.soft_deactivation", level="INFO"),
                self.assertLogs(worker_logger, level="INFO"),
            ):
                worker.consume(
                    {"type": "soft_reactivate", "user_profile_id": user.id, "notify_client": True}
                )
            self.assertEqual(events[0]["event"], {"type": "long_term_idle", "value": False})
            self.assertEqual(events[0]["users"], [user.id])
            user.refresh_from_db()
            self.assertFalse(user.long_term_idle)

    def test_long_term_idle_event_sent_even_if_already_reactivated(self) -> None:
        # Another path can reactivate the user before this job runs.
        user = self.example_user("hamlet")
        self.assertFalse(user.long_term_idle)

        with (
            self.capture_send_event_calls(expected_num_events=1) as events,
            self.assertLogs("zerver.worker.deferred_work", level="INFO"),
        ):
            DeferredWorker().consume(
                {"type": "soft_reactivate", "user_profile_id": user.id, "notify_client": True}
            )
        self.assertEqual(events[0]["event"], {"type": "long_term_idle", "value": False})
        self.assertEqual(events[0]["users"], [user.id])

    def test_jobs_queued_before_upgrade_reactivate_without_event(self) -> None:
        # Jobs queued before this server was upgraded lack notify_client.
        user = self.example_user("hamlet")
        job = {"type": "soft_reactivate", "user_profile_id": user.id}
        for worker, worker_logger in [
            (DeferredWorker(), "zerver.worker.deferred_work"),
            (SoftReactivationWorker(), "zerver.worker.soft_reactivation"),
        ]:
            self.soft_deactivate_user(user)
            with (
                self.capture_send_event_calls(expected_num_events=0),
                self.assertLogs("zulip.soft_deactivation", level="INFO"),
                self.assertLogs(worker_logger, level="INFO"),
            ):
                worker.consume(job)
            user.refresh_from_db()
            self.assertFalse(user.long_term_idle)

    def test_notification_reactivation_sends_no_event(self) -> None:
        user = self.example_user("hamlet")
        self.soft_deactivate_user(user)

        with (
            self.assertLogs("zulip.soft_deactivation", level="INFO"),
            self.assertLogs("zerver.worker.deferred_work", level="INFO"),
            self.capture_send_event_calls(expected_num_events=0),
        ):
            soft_reactivate_if_personal_notification(
                user, {NotificationTriggers.DIRECT_MESSAGE}, None
            )
        user.refresh_from_db()
        self.assertFalse(user.long_term_idle)
