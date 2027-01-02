import time
from collections.abc import Callable, Collection
from typing import Any
from unittest import mock

import orjson
import time_machine
from django.http import HttpRequest, HttpResponse
from typing_extensions import override

from zerver.actions.message_send import internal_send_private_message
from zerver.actions.muted_users import do_mute_user
from zerver.actions.streams import do_change_subscription_property
from zerver.actions.user_groups import check_add_user_group
from zerver.actions.user_settings import do_change_user_setting
from zerver.actions.user_topics import do_set_user_topic_visibility_policy
from zerver.lib.cache import cache_delete, get_muting_users_cache_key
from zerver.lib.test_classes import ZulipTestCase
from zerver.lib.test_helpers import HostRequestMock, dummy_handler, mock_queue_publish
from zerver.models import Device, Recipient, Subscription, UserProfile, UserTopic
from zerver.models.streams import get_stream
from zerver.tornado.event_queue import (
    DEFAULT_EVENT_QUEUE_TIMEOUT_SECS,
    EVENT_QUEUE_OFFLINE_TIMEOUT_SECS,
    MAX_QUEUE_TIMEOUT_SECS,
    MOBILE_EVENT_QUEUE_TIMEOUT_SECS,
    ClientDescriptor,
    access_client_descriptor,
    add_client_gc_hook,
    allocate_client_descriptor,
    clients,
    do_gc_event_queues,
    gc_event_queues,
    mark_clients_offline,
    maybe_enqueue_notifications,
    missedmessage_hook,
    persistent_queue_filename,
    receiver_is_off_zulip,
)
from zerver.tornado.views import cleanup_event_queue, get_events


class MaybeEnqueueNotificationsTest(ZulipTestCase):
    def test_maybe_enqueue_notifications(self) -> None:
        # We've already tested the "when to send notifications" logic as part of the
        # notification_data module.
        # This test is for verifying whether `maybe_enqueue_notifications` returns the
        # `already_notified` data correctly.
        params = self.get_maybe_enqueue_notifications_parameters(
            message_id=1, user_id=1, acting_user_id=2
        )

        with mock_queue_publish(
            "zerver.tornado.event_queue.queue_json_publish_rollback_unsafe"
        ) as mock_queue_json_publish:
            notified = maybe_enqueue_notifications(**params)
            mock_queue_json_publish.assert_not_called()

        with mock_queue_publish(
            "zerver.tornado.event_queue.queue_json_publish_rollback_unsafe"
        ) as mock_queue_json_publish:
            params["user_notifications_data"] = self.create_user_notifications_data_object(
                user_id=1, dm_push_notify=True, dm_email_notify=True
            )
            notified = maybe_enqueue_notifications(**params)
            self.assertTrue(mock_queue_json_publish.call_count, 2)

            queues_pushed = [entry[0][0] for entry in mock_queue_json_publish.call_args_list]
            self.assertIn("missedmessage_mobile_notifications", queues_pushed)
            self.assertIn("missedmessage_emails", queues_pushed)

            self.assertTrue(notified["email_notified"])
            self.assertTrue(notified["push_notified"])

        with mock_queue_publish(
            "zerver.tornado.event_queue.queue_json_publish_rollback_unsafe"
        ) as mock_queue_json_publish:
            params = self.get_maybe_enqueue_notifications_parameters(
                message_id=1,
                acting_user_id=2,
                user_id=3,
                mention_push_notify=True,
                mention_email_notify=True,
                mentioned_user_group_id=33,
            )
            notified = maybe_enqueue_notifications(**params)
            self.assertTrue(mock_queue_json_publish.call_count, 2)

            push_notice = mock_queue_json_publish.call_args_list[0][0][1]
            self.assertEqual(push_notice["mentioned_user_group_id"], 33)

            email_notice = mock_queue_json_publish.call_args_list[1][0][1]
            self.assertEqual(email_notice["mentioned_user_group_id"], 33)


class StreamWatchersTest(ZulipTestCase):
    def test_stream_watchers(self) -> None:
        """
        We used to have a bug with stream_watchers, where we set their flags to
        None.
        """
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        realm = hamlet.realm
        stream_name = "Denmark"

        self.subscribe(cordelia, stream_name)
        self.unsubscribe(hamlet, stream_name)

        queue_data = dict(
            all_public_streams=True,
            apply_markdown=True,
            client_gravatar=True,
            client_type_name="home grown API program",
            event_types=["message"],
            last_connection_time=time.time(),
            queue_timeout=0,
            realm_id=realm.id,
            user_profile_id=hamlet.id,
        )

        client = allocate_client_descriptor(queue_data)

        self.send_stream_message(cordelia, stream_name)

        self.assert_length(client.event_queue.contents(), 1)

        # This next line of code should silently succeed and basically do
        # nothing under the covers.  This test is here to prevent a bug
        # from re-appearing.
        missedmessage_hook(hamlet.id, client.event_queue.contents(include_internal_data=True))


class MissedMessageHookTest(ZulipTestCase):
    """Tests what arguments missedmessage_hook passes into maybe_enqueue_notifications.
    Combined with the previous test, this ensures that the missedmessage_hook is correct"""

    def tornado_call(
        self,
        view_func: Callable[[HttpRequest, UserProfile], HttpResponse],
        user_profile: UserProfile,
        post_data: dict[str, Any],
    ) -> HttpResponse:
        request = HostRequestMock(post_data, user_profile, tornado_handler=dummy_handler)
        return view_func(request, user_profile)

    def allocate_event_queue(self, user: UserProfile) -> ClientDescriptor:
        result = self.tornado_call(
            get_events,
            user,
            {
                "apply_markdown": orjson.dumps(True).decode(),
                "client_gravatar": orjson.dumps(True).decode(),
                "event_types": orjson.dumps(["message"]).decode(),
                "user_client": "website",
                "dont_block": orjson.dumps(True).decode(),
            },
        )
        self.assert_json_success(result)
        queue_id = orjson.loads(result.content)["queue_id"]
        return access_client_descriptor(user.id, queue_id)

    def destroy_event_queue(self, user: UserProfile, queue_id: str) -> None:
        # Ignore this when running mypy, since mypy expects queue_id to be specified when calling the function
        # but it is actually extracted from the request body using the typed_endpoint decorator.
        result = self.tornado_call(cleanup_event_queue, user, {"queue_id": queue_id})  # type: ignore[arg-type]
        self.assert_json_success(result)

    def assert_maybe_enqueue_notifications_call_args(
        self,
        args_dict: Collection[Any],
        message_id: int,
        user_id: int,
        **kwargs: Any,
    ) -> None:
        expected_args_dict = self.get_maybe_enqueue_notifications_parameters(
            user_id=user_id,
            acting_user_id=self.example_user("iago").id,
            message_id=message_id,
            **kwargs,
        )
        self.assertEqual(args_dict, expected_args_dict)

    def change_subscription_properties(self, properties: dict[str, bool]) -> None:
        stream = get_stream("Denmark", self.user_profile.realm)
        sub = Subscription.objects.get(
            user_profile=self.user_profile,
            recipient__type=Recipient.STREAM,
            recipient__type_id=stream.id,
        )
        for property_name, value in properties.items():
            do_change_subscription_property(
                self.user_profile, sub, stream, property_name, value, acting_user=None
            )

    def make_user_imported_stub(self) -> None:
        self.user_profile.is_imported_stub = True
        self.user_profile.save(update_fields=["is_imported_stub"])
        # Imported stubs have no push devices, since the mobile apps
        # register them, and logging in on an app clears is_imported_stub.
        Device.objects.filter(user=self.user_profile).delete()

    @override
    def setUp(self) -> None:
        super().setUp()
        self.user_profile = self.example_user("hamlet")
        self.cordelia = self.example_user("cordelia")
        do_change_user_setting(
            self.user_profile, "enable_online_push_notifications", False, acting_user=None
        )
        self.register_push_device(self.user_profile.id)
        self.iago = self.example_user("iago")
        self.client_descriptor = self.allocate_event_queue(self.user_profile)
        self.assertTrue(self.client_descriptor.event_queue.empty())

        self.login_user(self.user_profile)

    @override
    def tearDown(self) -> None:
        self.destroy_event_queue(self.user_profile, self.client_descriptor.event_queue.id)
        super().tearDown()

    def test_basic(self) -> None:
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            # To test the missed_message hook, we first need to send a message
            msg_id = self.send_stream_message(self.iago, "Denmark")

            # Verify that the hook calls the appropriate enqueue function.
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_direct_message(self) -> None:
        # By default, email and push notifications should be sent for direct messages
        msg_id = self.send_personal_message(self.iago, self.user_profile)
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                dm_email_notify=True,
                dm_push_notify=True,
                already_notified={"email_notified": True, "push_notified": True},
            )

    def test_enable_offline_email_notifications_setting(self) -> None:
        # When `enable_offline_email_notifications` is off, email notifications
        # should not be sent for direct messages
        do_change_user_setting(
            self.user_profile, "enable_offline_email_notifications", False, acting_user=None
        )
        msg_id = self.send_personal_message(self.iago, self.user_profile)
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                dm_email_notify=False,
                dm_push_notify=True,
                already_notified={"email_notified": False, "push_notified": True},
            )

    def test_mention(self) -> None:
        # By default, email and push notifications should be sent for mentions
        msg_id = self.send_stream_message(
            self.example_user("iago"), "Denmark", content="@**King Hamlet** what's up?"
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                mention_push_notify=True,
                mention_email_notify=True,
                already_notified={"email_notified": True, "push_notified": True},
            )

    def test_enable_offline_push_notifications_setting(self) -> None:
        # When `enable_offline_push_notifications` is off, push notifications should not be sent for mentions
        do_change_user_setting(
            self.user_profile, "enable_offline_push_notifications", False, acting_user=None
        )
        msg_id = self.send_personal_message(self.iago, self.user_profile)
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                dm_email_notify=True,
                dm_push_notify=False,
                already_notified={"email_notified": True, "push_notified": False},
            )

    def test_no_push_device_registered(self) -> None:
        # When `enable_offline_push_notifications` is `true` but no push device registered,
        # push notifications should not be sent.
        do_change_user_setting(
            self.user_profile, "enable_offline_push_notifications", True, acting_user=None
        )
        Device.objects.filter(push_token_id__isnull=False).delete()
        msg_id = self.send_personal_message(self.iago, self.user_profile)
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                dm_email_notify=True,
                dm_push_notify=False,
                already_notified={"email_notified": True, "push_notified": False},
            )

    def test_topic_wildcard_mention(self) -> None:
        # By default, topic wildcard mentions should send notifications, just like regular mentions
        self.send_stream_message(self.user_profile, "Denmark")
        msg_id = self.send_stream_message(self.iago, "Denmark", content="@**topic** what's up?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called()
            args_dict = mock_enqueue.call_args_list[1][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                topic_wildcard_mention_email_notify=True,
                topic_wildcard_mention_push_notify=True,
                already_notified={"email_notified": True, "push_notified": True},
            )

    def test_topic_wildcard_mention_in_muted_stream(self) -> None:
        # Topic wildcard mentions in muted streams don't notify.
        self.change_subscription_properties({"is_muted": True})
        self.send_stream_message(self.user_profile, "Denmark")
        msg_id = self.send_stream_message(self.iago, "Denmark", content="@**topic** what's up?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called()
            args_dict = mock_enqueue.call_args_list[1][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                topic_wildcard_mention_email_notify=False,
                topic_wildcard_mention_push_notify=False,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_topic_wildcard_mention_in_muted_topic(self) -> None:
        # Topic wildcard mentions in muted topics don't notify.
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "mutingtest",
            visibility_policy=UserTopic.VisibilityPolicy.MUTED,
        )
        self.send_stream_message(self.user_profile, "Denmark")
        msg_id = self.send_stream_message(
            self.iago, "Denmark", topic_name="mutingtest", content="@**topic** what's up?"
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called()
            args_dict = mock_enqueue.call_args_list[1][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                topic_wildcard_mention_email_notify=False,
                topic_wildcard_mention_push_notify=False,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_stream_wildcard_mention(self) -> None:
        # By default, stream wildcard mentions should send notifications, just like regular mentions
        msg_id = self.send_stream_message(self.iago, "Denmark", content="@**all** what's up?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_wildcard_mention_email_notify=True,
                stream_wildcard_mention_push_notify=True,
                already_notified={"email_notified": True, "push_notified": True},
            )

    def test_stream_wildcard_mention_in_muted_stream(self) -> None:
        # stream wildcard mentions in muted streams don't notify.
        self.change_subscription_properties({"is_muted": True})
        msg_id = self.send_stream_message(self.iago, "Denmark", content="@**all** what's up?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                stream_wildcard_mention_email_notify=False,
                stream_wildcard_mention_push_notify=False,
                message_id=msg_id,
                user_id=self.user_profile.id,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_wildcard_mentions_notify_stream_specific_setting_in_muted_stream(self) -> None:
        # If wildcard_mentions_notify=True for a muted channel,
        # it overrides channel muting and notifies user.
        self.change_subscription_properties({"is_muted": True, "wildcard_mentions_notify": True})
        msg_id = self.send_stream_message(self.iago, "Denmark", content="@**all** what's up?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                stream_wildcard_mention_email_notify=True,
                stream_wildcard_mention_push_notify=True,
                message_id=msg_id,
                user_id=self.user_profile.id,
                already_notified={"email_notified": True, "push_notified": True},
            )

    def test_stream_wildcard_mention_in_muted_topic(self) -> None:
        # stream wildcard mentions in muted topics don't notify.
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "mutingtest",
            visibility_policy=UserTopic.VisibilityPolicy.MUTED,
        )
        msg_id = self.send_stream_message(
            self.iago, "Denmark", topic_name="mutingtest", content="@**all** what's up?"
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                stream_wildcard_mention_email_notify=False,
                stream_wildcard_mention_push_notify=False,
                message_id=msg_id,
                user_id=self.user_profile.id,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_wildcard_mentions_notify_stream_specific_setting_in_muted_topic(self) -> None:
        # Even with channel-specific wildcard_mentions_notify=True,
        # muted topics should still suppress notifications.
        self.change_subscription_properties({"wildcard_mentions_notify": True})
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "mutingtest",
            visibility_policy=UserTopic.VisibilityPolicy.MUTED,
        )
        msg_id = self.send_stream_message(
            self.iago, "Denmark", topic_name="mutingtest", content="@**all** what's up?"
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                stream_wildcard_mention_email_notify=False,
                stream_wildcard_mention_push_notify=False,
                message_id=msg_id,
                user_id=self.user_profile.id,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_wildcard_mentions_notify_global_setting(self) -> None:
        # With wildcard_mentions_notify=False for a user, we treat the user as not mentioned.
        do_change_user_setting(
            self.user_profile, "wildcard_mentions_notify", False, acting_user=None
        )
        msg_id = self.send_stream_message(self.iago, "Denmark", content="@**all** what's up?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_wildcard_mention_email_notify=False,
                stream_wildcard_mention_push_notify=False,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_wildcard_mentions_notify_stream_specific_setting(
        self,
    ) -> None:
        # If wildcard_mentions_notify=True for a stream and False for a user, we treat the user
        # as mentioned for that stream.
        do_change_user_setting(
            self.user_profile, "wildcard_mentions_notify", False, acting_user=None
        )
        self.change_subscription_properties({"wildcard_mentions_notify": True})
        msg_id = self.send_stream_message(self.iago, "Denmark", content="@**all** what's up?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_wildcard_mention_email_notify=True,
                stream_wildcard_mention_push_notify=True,
                already_notified={"email_notified": True, "push_notified": True},
            )

    def test_wildcard_mentions_notify_global_setting_is_a_wrapper(self) -> None:
        # If email notifications for direct messages and mentions themselves have been turned off,
        # even turning on `wildcard_mentions_notify` should not send email notifications
        do_change_user_setting(
            self.user_profile, "enable_offline_email_notifications", False, acting_user=None
        )
        do_change_user_setting(
            self.user_profile, "wildcard_mentions_notify", True, acting_user=None
        )
        msg_id = self.send_stream_message(self.iago, "Denmark", content="@**all** what's up?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            # We've turned off email notifications for personal mentions, but push notifications
            # for personal mentions are still on.
            # Because `wildcard_mentions_notify` is True, a message with `@all` should follow the
            # personal mention settings
            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_wildcard_mention_email_notify=False,
                stream_wildcard_mention_push_notify=True,
                already_notified={"email_notified": False, "push_notified": True},
            )

    def test_wildcard_mentions_notify_stream_specific_setting_is_a_wrapper(self) -> None:
        # Similar to the above test, but for the stream-specific version of the setting
        self.change_subscription_properties({"wildcard_mentions_notify": True})
        do_change_user_setting(
            self.user_profile, "enable_offline_email_notifications", False, acting_user=None
        )
        msg_id = self.send_stream_message(self.iago, "Denmark", content="@**all** what's up?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_wildcard_mention_email_notify=False,
                stream_wildcard_mention_push_notify=True,
                already_notified={"email_notified": False, "push_notified": True},
            )

    def test_user_group_mention(self) -> None:
        hamlet_and_cordelia = check_add_user_group(
            self.cordelia.realm,
            "hamlet_and_cordelia",
            [self.user_profile, self.cordelia],
            acting_user=self.user_profile,
        )
        msg_id = self.send_stream_message(
            self.iago, "Denmark", content="@*hamlet_and_cordelia* what's up?"
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                mention_push_notify=True,
                mention_email_notify=True,
                mentioned_user_group_id=hamlet_and_cordelia.id,
                already_notified={"email_notified": True, "push_notified": True},
            )

    def test_stream_push_notify_global_setting(self) -> None:
        do_change_user_setting(
            self.user_profile, "enable_stream_push_notifications", True, acting_user=None
        )
        msg_id = self.send_stream_message(self.iago, "Denmark", content="what's up everyone?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_push_notify=True,
                stream_email_notify=False,
                already_notified={"email_notified": False, "push_notified": True},
            )

    def test_stream_email_notify_global_setting(self) -> None:
        do_change_user_setting(
            self.user_profile, "enable_stream_email_notifications", True, acting_user=None
        )
        msg_id = self.send_stream_message(self.iago, "Denmark", content="what's up everyone?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_push_notify=False,
                stream_email_notify=True,
                already_notified={"email_notified": True, "push_notified": False},
            )

    def test_stream_push_notify_global_setting_with_muted_stream(self) -> None:
        # Push notification should not be sent
        do_change_user_setting(
            self.user_profile, "enable_stream_push_notifications", True, acting_user=None
        )
        self.change_subscription_properties({"is_muted": True})
        msg_id = self.send_stream_message(self.iago, "Denmark", content="what's up everyone?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_stream_email_notify_global_setting_with_muted_topic(self) -> None:
        # Email notification should not be sent
        do_change_user_setting(
            self.user_profile, "enable_stream_email_notifications", True, acting_user=None
        )
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "mutingtest",
            visibility_policy=UserTopic.VisibilityPolicy.MUTED,
        )
        msg_id = self.send_stream_message(
            self.iago, "Denmark", topic_name="mutingtest", content="what's up everyone?"
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_stream_push_notify_stream_specific_setting(self) -> None:
        self.change_subscription_properties({"push_notifications": True})
        msg_id = self.send_stream_message(self.iago, "Denmark", content="what's up everyone?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_push_notify=True,
                stream_email_notify=False,
                already_notified={"email_notified": False, "push_notified": True},
            )

    def test_stream_email_notify_stream_specific_setting(self) -> None:
        self.change_subscription_properties({"email_notifications": True})
        msg_id = self.send_stream_message(self.iago, "Denmark", content="what's up everyone?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_push_notify=False,
                stream_email_notify=True,
                already_notified={"email_notified": True, "push_notified": False},
            )

    def test_stream_push_notify_stream_specific_setting_with_muted_topic(self) -> None:
        # Push notification should not be sent
        self.change_subscription_properties({"push_notifications": True})
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "mutingtest",
            visibility_policy=UserTopic.VisibilityPolicy.MUTED,
        )
        msg_id = self.send_stream_message(
            self.iago,
            "Denmark",
            content="what's up everyone?",
            topic_name="mutingtest",
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_stream_email_notify_stream_specific_setting_with_muted_stream(self) -> None:
        # Email notification should not be sent
        self.change_subscription_properties({"email_notifications": True, "is_muted": True})
        msg_id = self.send_stream_message(self.iago, "Denmark", content="what's up everyone?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_stream_email_and_push_notify_unmuted_topic_muted_stream_with_all_notifications_turned_off(
        self,
    ) -> None:
        # Both push and email notifications should not be sent
        self.change_subscription_properties({"is_muted": True})
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "unmutingtest",
            visibility_policy=UserTopic.VisibilityPolicy.UNMUTED,
        )
        msg_id = self.send_stream_message(
            self.iago,
            "Denmark",
            content="what's up everyone?",
            topic_name="unmutingtest",
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_stream_email_and_push_notify_unmuted_topic_muted_stream_with_global_setting_turned_on(
        self,
    ) -> None:
        # Both push and email notifications should be sent
        do_change_user_setting(
            self.user_profile, "enable_stream_push_notifications", True, acting_user=None
        )
        do_change_user_setting(
            self.user_profile, "enable_stream_email_notifications", True, acting_user=None
        )
        self.change_subscription_properties({"is_muted": True})
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "unmutingtest",
            visibility_policy=UserTopic.VisibilityPolicy.UNMUTED,
        )
        msg_id = self.send_stream_message(
            self.iago,
            "Denmark",
            content="what's up everyone?",
            topic_name="unmutingtest",
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_push_notify=True,
                stream_email_notify=True,
                already_notified={"email_notified": True, "push_notified": True},
            )

    def test_stream_email_and_push_notify_unmuted_topic_muted_stream_with_stream_setting_turned_on(
        self,
    ) -> None:
        # Both push and email notifications should be sent
        self.change_subscription_properties(
            {"push_notifications": True, "email_notifications": True, "is_muted": True}
        )
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "unmutingtest",
            visibility_policy=UserTopic.VisibilityPolicy.UNMUTED,
        )
        msg_id = self.send_stream_message(
            self.iago,
            "Denmark",
            content="what's up everyone?",
            topic_name="unmutingtest",
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_push_notify=True,
                stream_email_notify=True,
                already_notified={"email_notified": True, "push_notified": True},
            )

    def test_stream_email_and_push_notify_unmuted_topic_and_unmuted_stream(
        self,
    ) -> None:
        # Both push and email notifications should be not sent
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "unmutingtest",
            visibility_policy=UserTopic.VisibilityPolicy.UNMUTED,
        )
        msg_id = self.send_stream_message(
            self.iago,
            "Denmark",
            content="what's up everyone?",
            topic_name="unmutingtest",
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_followed_topic_email_and_push_notify(self) -> None:
        # messages sent in followed topics should send both email and push notifications.
        do_change_user_setting(
            self.user_profile, "enable_followed_topic_email_notifications", True, acting_user=None
        )
        do_change_user_setting(
            self.user_profile, "enable_followed_topic_push_notifications", True, acting_user=None
        )
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "followed_topic_test",
            visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
        )
        msg_id = self.send_stream_message(
            self.iago, "Denmark", content="what's up everyone?", topic_name="followed_topic_test"
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                followed_topic_email_notify=True,
                followed_topic_push_notify=True,
                already_notified={"email_notified": True, "push_notified": True},
            )

    def test_followed_topic_email_notify_global_setting(self) -> None:
        do_change_user_setting(
            self.user_profile, "enable_followed_topic_email_notifications", False, acting_user=None
        )
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "followed_topic_test",
            visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
        )
        msg_id = self.send_stream_message(
            self.iago, "Denmark", content="what's up everyone?", topic_name="followed_topic_test"
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                followed_topic_email_notify=False,
                followed_topic_push_notify=True,
                already_notified={"email_notified": False, "push_notified": True},
            )

    def test_followed_topic_push_notify_global_setting(self) -> None:
        do_change_user_setting(
            self.user_profile, "enable_followed_topic_push_notifications", False, acting_user=None
        )
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "followed_topic_test",
            visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
        )
        msg_id = self.send_stream_message(
            self.iago, "Denmark", content="what's up everyone?", topic_name="followed_topic_test"
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                followed_topic_email_notify=True,
                followed_topic_push_notify=False,
                already_notified={"email_notified": True, "push_notified": False},
            )

    def test_topic_wildcard_mention_in_followed_topic_notify(self) -> None:
        do_change_user_setting(
            self.user_profile, "wildcard_mentions_notify", False, acting_user=None
        )
        do_change_user_setting(
            self.user_profile, "enable_followed_topic_email_notifications", False, acting_user=None
        )
        do_change_user_setting(
            self.user_profile, "enable_followed_topic_push_notifications", False, acting_user=None
        )

        # By default, wildcard mentions in followed topics should send notifications, just like regular mentions.
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "followed_topic_test",
            visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
        )
        self.send_stream_message(self.user_profile, "Denmark", topic_name="followed_topic_test")
        msg_id = self.send_stream_message(
            self.iago, "Denmark", content="@**topic** what's up?", topic_name="followed_topic_test"
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called()
            args_dict = mock_enqueue.call_args_list[1][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                topic_wildcard_mention_in_followed_topic_email_notify=True,
                topic_wildcard_mention_in_followed_topic_push_notify=True,
                already_notified={"email_notified": True, "push_notified": True},
            )

    def test_stream_wildcard_mention_in_followed_topic_notify(self) -> None:
        do_change_user_setting(
            self.user_profile, "wildcard_mentions_notify", False, acting_user=None
        )
        do_change_user_setting(
            self.user_profile, "enable_followed_topic_email_notifications", False, acting_user=None
        )
        do_change_user_setting(
            self.user_profile, "enable_followed_topic_push_notifications", False, acting_user=None
        )

        # By default, wildcard mentions in followed topics should send notifications, just like regular mentions.
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "followed_topic_test",
            visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
        )
        msg_id = self.send_stream_message(
            self.iago, "Denmark", content="@**all** what's up?", topic_name="followed_topic_test"
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_wildcard_mention_in_followed_topic_email_notify=True,
                stream_wildcard_mention_in_followed_topic_push_notify=True,
                already_notified={"email_notified": True, "push_notified": True},
            )

    def test_topic_wildcard_mention_in_followed_topic_muted_stream(self) -> None:
        # By default, topic wildcard mentions in a followed topic with muted stream DO notify.
        do_change_user_setting(
            self.user_profile, "wildcard_mentions_notify", False, acting_user=None
        )
        do_change_user_setting(
            self.user_profile, "enable_followed_topic_email_notifications", False, acting_user=None
        )
        do_change_user_setting(
            self.user_profile, "enable_followed_topic_push_notifications", False, acting_user=None
        )

        self.change_subscription_properties({"is_muted": True})
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "test",
            visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
        )
        self.send_stream_message(self.user_profile, "Denmark")

        msg_id = self.send_stream_message(self.iago, "Denmark", content="@**topic** what's up?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called()
            args_dict = mock_enqueue.call_args_list[1][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                topic_wildcard_mention_in_followed_topic_email_notify=True,
                topic_wildcard_mention_in_followed_topic_push_notify=True,
                already_notified={"email_notified": True, "push_notified": True},
            )

    def test_stream_wildcard_mention_in_followed_topic_muted_stream(self) -> None:
        # By default, stream wildcard mentions in a followed topic with muted stream DO notify.
        do_change_user_setting(
            self.user_profile, "wildcard_mentions_notify", False, acting_user=None
        )
        do_change_user_setting(
            self.user_profile, "enable_followed_topic_email_notifications", False, acting_user=None
        )
        do_change_user_setting(
            self.user_profile, "enable_followed_topic_push_notifications", False, acting_user=None
        )

        self.change_subscription_properties({"is_muted": True})
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "test",
            visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
        )
        self.send_stream_message(self.user_profile, "Denmark")

        msg_id = self.send_stream_message(self.iago, "Denmark", content="@**all** what's up?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called()
            args_dict = mock_enqueue.call_args_list[1][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_wildcard_mention_in_followed_topic_email_notify=True,
                stream_wildcard_mention_in_followed_topic_push_notify=True,
                already_notified={"email_notified": True, "push_notified": True},
            )

    def test_followed_topic_wildcard_mentions_notify_global_setting(self) -> None:
        do_change_user_setting(
            self.user_profile, "wildcard_mentions_notify", False, acting_user=None
        )
        do_change_user_setting(
            self.user_profile, "enable_followed_topic_email_notifications", False, acting_user=None
        )
        do_change_user_setting(
            self.user_profile, "enable_followed_topic_push_notifications", False, acting_user=None
        )

        # Now, disabling `enable_followed_topic_wildcard_mentions_notify` should result in no notifications.
        do_change_user_setting(
            self.user_profile,
            "enable_followed_topic_wildcard_mentions_notify",
            False,
            acting_user=None,
        )
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "followed_topic_test",
            visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
        )
        msg_id = self.send_stream_message(
            self.iago, "Denmark", content="@**all** what's up?", topic_name="followed_topic_test"
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_muted_sender(self) -> None:
        do_mute_user(self.user_profile, self.iago)
        msg_id = self.send_personal_message(self.iago, self.user_profile)
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                dm_push_notify=True,
                dm_email_notify=True,
                sender_is_muted=True,
                already_notified={"email_notified": False, "push_notified": False},
            )
        # Sending messages with muted users makes use of caching.
        # Cleanup the cache so that we don't mess up other tests.
        cache_delete(key=get_muting_users_cache_key(muted_user_id=self.iago.id))

    def test_bot_recipient(self) -> None:
        # Test that bots don't receive any notifications
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
            "bot_type": "1",
        }
        result = self.client_post("/json/bots", bot_info)
        response_dict = self.assert_json_success(result)
        hambot = UserProfile.objects.get(id=response_dict["user_id"])

        # Our setUp and tearDown methods handle client descriptor for Hamlet,
        # but we need one for hambot
        hamlet_client_descriptor = self.client_descriptor
        self.client_descriptor = self.allocate_event_queue(hambot)
        msg_id = self.send_personal_message(self.iago, hambot)
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                hambot.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            # Defaults are all False
            self.assert_maybe_enqueue_notifications_call_args(
                user_id=hambot.id,
                args_dict=args_dict,
                message_id=msg_id,
            )
        self.destroy_event_queue(hambot, self.client_descriptor.event_queue.id)
        self.client_descriptor = hamlet_client_descriptor

    def test_imported_stub_direct_message(self) -> None:
        self.make_user_imported_stub()
        msg_id = self.send_personal_message(self.iago, self.user_profile)
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(self.user_profile.id, self.client_descriptor, True)
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                dm_email_notify=False,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_imported_stub_stream_wildcard_mention(self) -> None:
        self.make_user_imported_stub()
        msg_id = self.send_stream_message(self.iago, "Denmark", content="@**all** what's up?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(self.user_profile.id, self.client_descriptor, True)
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_wildcard_mention_email_notify=False,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_imported_stub_stream_email_notify(self) -> None:
        self.make_user_imported_stub()
        do_change_user_setting(
            self.user_profile, "enable_stream_email_notifications", True, acting_user=None
        )
        msg_id = self.send_stream_message(self.iago, "Denmark", content="what's up everyone?")
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(self.user_profile.id, self.client_descriptor, True)
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                stream_email_notify=False,
                already_notified={"email_notified": False, "push_notified": False},
            )

    def test_imported_stub_followed_topic_email_notify(self) -> None:
        self.make_user_imported_stub()
        do_set_user_topic_visibility_policy(
            self.user_profile,
            get_stream("Denmark", self.user_profile.realm),
            "followed_topic_test",
            visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
        )
        msg_id = self.send_stream_message(
            self.iago, "Denmark", content="what's up everyone?", topic_name="followed_topic_test"
        )
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(self.user_profile.id, self.client_descriptor, True)
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                followed_topic_email_notify=False,
                already_notified={"email_notified": False, "push_notified": False},
            )

    # Internal direct messages
    def test_disable_external_notifications(self) -> None:
        # The disable_external_notifications parameter, used for messages sent by welcome bot,
        # should result in no email/push notifications being sent regardless of the message type.
        with self.captureOnCommitCallbacks(execute=True):
            msg_id = internal_send_private_message(
                self.iago, self.user_profile, "Test Content", disable_external_notifications=True
            )
        assert msg_id is not None
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            missedmessage_hook(
                self.user_profile.id,
                self.client_descriptor.event_queue.contents(include_internal_data=True),
            )
            mock_enqueue.assert_called_once()
            args_dict = mock_enqueue.call_args_list[0][1]

            self.assert_maybe_enqueue_notifications_call_args(
                args_dict=args_dict,
                message_id=msg_id,
                user_id=self.user_profile.id,
                dm_email_notify=True,
                dm_push_notify=True,
                disable_external_notifications=True,
                # disable_external_notifications parameter set to False would have resulted in
                # already_notified={"email_notified": True, "push_notified": True}
                already_notified={"email_notified": False, "push_notified": False},
            )


class FileReloadLogicTest(ZulipTestCase):
    def test_persistent_queue_filename(self) -> None:
        with self.settings(
            JSON_PERSISTENT_QUEUE_FILENAME_PATTERN="/home/zulip/tornado/event_queues%s.json"
        ):
            self.assertEqual(
                persistent_queue_filename(9800), "/home/zulip/tornado/event_queues.json"
            )
            self.assertEqual(
                persistent_queue_filename(9800, last=True),
                "/home/zulip/tornado/event_queues.json.last",
            )
        with self.settings(
            JSON_PERSISTENT_QUEUE_FILENAME_PATTERN="/home/zulip/tornado/event_queues%s.json",
            TORNADO_PROCESSES=4,
        ):
            self.assertEqual(
                persistent_queue_filename(9800), "/home/zulip/tornado/event_queues.9800.json"
            )
            self.assertEqual(
                persistent_queue_filename(9800, last=True),
                "/home/zulip/tornado/event_queues.9800.last.json",
            )


class PruneInternalDataTest(ZulipTestCase):
    def test_prune_internal_data(self) -> None:
        user_profile = self.example_user("hamlet")
        queue_data = dict(
            all_public_streams=True,
            apply_markdown=True,
            client_gravatar=True,
            client_type_name="website",
            event_types=["message"],
            last_connection_time=time.time(),
            queue_timeout=600,
            realm_id=user_profile.realm.id,
            user_profile_id=user_profile.id,
        )
        client = allocate_client_descriptor(queue_data)
        self.assertTrue(client.event_queue.empty())

        self.send_stream_message(
            self.example_user("iago"), "Denmark", content="@**King Hamlet** what's up?"
        )
        self.send_stream_message(
            self.example_user("iago"), "Denmark", content="@**all** what's up?"
        )
        self.send_personal_message(self.example_user("iago"), user_profile)

        events = client.event_queue.contents()
        self.assert_length(events, 3)
        self.assertFalse("internal_data" in events[0])
        self.assertFalse("internal_data" in events[1])
        self.assertFalse("internal_data" in events[2])

        events = client.event_queue.contents(include_internal_data=True)
        self.assertTrue("internal_data" in events[0])
        self.assertTrue("internal_data" in events[1])
        self.assertTrue("internal_data" in events[2])


class EventQueueTest(ZulipTestCase):
    def get_client_descriptor(self) -> ClientDescriptor:
        hamlet = self.example_user("hamlet")
        realm = hamlet.realm
        queue_data = dict(
            all_public_streams=False,
            apply_markdown=False,
            client_gravatar=True,
            client_type_name="website",
            event_types=None,
            last_connection_time=time.time(),
            queue_timeout=0,
            realm_id=realm.id,
            user_profile_id=hamlet.id,
        )

        client = allocate_client_descriptor(queue_data)
        return client

    def verify_to_dict_end_to_end(self, client: ClientDescriptor) -> None:
        client_dict = client.to_dict()
        new_client = ClientDescriptor.from_dict(client_dict)
        self.assertEqual(client.to_dict(), new_client.to_dict())

        client_dict = client.to_dict()
        del client_dict["event_queue"]["newest_pruned_id"]
        new_client = ClientDescriptor.from_dict(client_dict)
        self.assertEqual(client_dict, new_client.to_dict())

    def test_one_event(self) -> None:
        client = self.get_client_descriptor()
        queue = client.event_queue
        in_dict = dict(
            type="arbitrary",
            x="foo",
            y=42,
            z=False,
            timestamp="1",
        )
        out_dict = dict(
            id=0,
            **in_dict,
        )
        queue.push(in_dict)
        self.assertFalse(queue.empty())
        self.verify_to_dict_end_to_end(client)
        self.assertEqual(queue.contents(), [out_dict])
        self.verify_to_dict_end_to_end(client)

    def test_event_collapsing(self) -> None:
        client = self.get_client_descriptor()
        queue = client.event_queue

        """
        The update_message_flags events are special, because
        they can be collapsed together.  Given two umfe's, we:
            * use the latest timestamp
            * concatenate the messages
        """

        def umfe(timestamp: int, messages: list[int]) -> dict[str, Any]:
            return dict(
                type="update_message_flags",
                operation="add",
                flag="read",
                all=False,
                timestamp=timestamp,
                messages=messages,
            )

        events = [
            umfe(timestamp=1, messages=[101]),
            umfe(timestamp=2, messages=[201, 202]),
            dict(type="unknown"),
            umfe(timestamp=3, messages=[301, 302, 303]),
            umfe(timestamp=4, messages=[401, 402, 403, 404]),
        ]

        for event in events:
            queue.push(event)

        self.verify_to_dict_end_to_end(client)

        self.assertEqual(
            queue.contents(),
            [
                dict(id=2, type="unknown"),
                dict(
                    id=4,
                    type="update_message_flags",
                    operation="add",
                    flag="read",
                    all=False,
                    timestamp=4,
                    messages=[101, 201, 202, 301, 302, 303, 401, 402, 403, 404],
                ),
            ],
        )

        """
        Note that calling queue.contents() has the side
        effect that we will no longer be able to collapse
        the previous events, so the next event will just
        get added to the queue, rather than collapsed.
        """
        queue.push(
            umfe(timestamp=5, messages=[501, 502, 503, 504, 505]),
        )
        self.assertEqual(
            queue.contents(),
            [
                dict(id=2, type="unknown"),
                dict(
                    id=4,
                    type="update_message_flags",
                    operation="add",
                    flag="read",
                    all=False,
                    timestamp=4,
                    messages=[101, 201, 202, 301, 302, 303, 401, 402, 403, 404],
                ),
                dict(
                    id=5,
                    type="update_message_flags",
                    operation="add",
                    flag="read",
                    all=False,
                    timestamp=5,
                    messages=[501, 502, 503, 504, 505],
                ),
            ],
        )

    def test_flag_add_collapsing(self) -> None:
        client = self.get_client_descriptor()
        queue = client.event_queue
        queue.push(
            {
                "type": "update_message_flags",
                "flag": "read",
                "operation": "add",
                "all": False,
                "messages": [1, 2, 3, 4],
                "timestamp": "1",
            }
        )
        self.verify_to_dict_end_to_end(client)
        queue.push(
            {
                "type": "update_message_flags",
                "flag": "read",
                "all": False,
                "operation": "add",
                "messages": [5, 6],
                "timestamp": "1",
            }
        )
        self.verify_to_dict_end_to_end(client)
        self.assertEqual(
            queue.contents(),
            [
                {
                    "id": 1,
                    "type": "update_message_flags",
                    "all": False,
                    "flag": "read",
                    "operation": "add",
                    "messages": [1, 2, 3, 4, 5, 6],
                    "timestamp": "1",
                }
            ],
        )
        self.verify_to_dict_end_to_end(client)

    def test_flag_remove_collapsing(self) -> None:
        client = self.get_client_descriptor()
        queue = client.event_queue
        queue.push(
            {
                "type": "update_message_flags",
                "flag": "collapsed",
                "operation": "remove",
                "all": False,
                "messages": [1, 2, 3, 4],
                "timestamp": "1",
            }
        )
        self.verify_to_dict_end_to_end(client)
        queue.push(
            {
                "type": "update_message_flags",
                "flag": "collapsed",
                "all": False,
                "operation": "remove",
                "messages": [5, 6],
                "timestamp": "1",
            }
        )
        self.verify_to_dict_end_to_end(client)
        self.assertEqual(
            queue.contents(),
            [
                {
                    "id": 1,
                    "type": "update_message_flags",
                    "all": False,
                    "flag": "collapsed",
                    "operation": "remove",
                    "messages": [1, 2, 3, 4, 5, 6],
                    "timestamp": "1",
                }
            ],
        )
        self.verify_to_dict_end_to_end(client)

    def test_collapse_event(self) -> None:
        """
        This mostly focuses on the internals of
        how we store "virtual_events" that we
        can collapse if subsequent events are
        of the same form.  See the code in
        EventQueue.push for more context.
        """

        event = dict(
            id=0,
            type="update_message_flags",
            operation="add",
            flag="read",
            all=False,
            timestamp=1,
            messages=[101],
        )

        client = self.get_client_descriptor()
        queue = client.event_queue
        queue.push(event)
        # Verify the event is stored as a virtual event
        self.assertEqual(queue.virtual_events, {"flags/add/read": event})
        # And we can reconstruct newest_pruned_id etc.
        self.verify_to_dict_end_to_end(client)

        queue.push({"type": "unknown", "timestamp": "1"})
        self.assertEqual(list(queue.queue), [{"id": 1, "type": "unknown", "timestamp": "1"}])
        self.assertEqual(queue.virtual_events, {"flags/add/read": event})
        # And we can still reconstruct newest_pruned_id etc. correctly
        self.verify_to_dict_end_to_end(client)

        # Verify virtual events are converted to real events by .contents()
        self.assertEqual(
            queue.contents(),
            [
                event,
                {"id": 1, "type": "unknown", "timestamp": "1"},
            ],
        )

        # And now verify to_dict after pruning
        queue.prune(0)
        self.verify_to_dict_end_to_end(client)

        queue.prune(1)
        self.verify_to_dict_end_to_end(client)


class OfflineEventQueueTest(ZulipTestCase):
    """Tests for the offline marking mechanism for long-lived event queues."""

    NOW = time.time()
    LONG_LIVED_EVENT_QUEUE_TIMEOUT_SECS = EVENT_QUEUE_OFFLINE_TIMEOUT_SECS + 10 * 60 * 60

    def allocate_queue(
        self,
        user: UserProfile,
        queue_timeout: int | str | None,
        event_types: list[str] | None = None,
    ) -> ClientDescriptor:
        queue_data: dict[str, Any] = dict(
            all_public_streams=False,
            apply_markdown=True,
            client_gravatar=True,
            client_type_name="ZulipFlutter",
            event_types=["message"] if event_types is None else event_types,
            last_connection_time=time.time(),
            queue_timeout=queue_timeout,
            realm_id=user.realm.id,
            user_profile_id=user.id,
        )
        return allocate_client_descriptor(queue_data)

    @time_machine.travel(NOW, tick=False)
    def test_should_mark_offline(self) -> None:
        hamlet = self.example_user("hamlet")
        client = self.allocate_queue(hamlet, queue_timeout=self.LONG_LIVED_EVENT_QUEUE_TIMEOUT_SECS)
        now = time.time()

        # A connected handler should not be marked offline.
        client.current_handler_id = 999
        self.assertFalse(client.should_mark_offline(now))
        client.current_handler_id = None

        # Already offline queues should not be re-marked.
        client.offline = True
        self.assertFalse(client.should_mark_offline(now))
        client.offline = False

        # An idle queue past the threshold should be marked offline.
        client.last_connection_time = now - EVENT_QUEUE_OFFLINE_TIMEOUT_SECS - 1
        self.assertTrue(client.should_mark_offline(now))

        # Not idle long enough.
        client.last_connection_time = now - EVENT_QUEUE_OFFLINE_TIMEOUT_SECS + 1
        self.assertFalse(client.should_mark_offline(now))

    def test_mark_clients_offline_fires_missedmessage_hook(self) -> None:
        hamlet = self.example_user("hamlet")
        client = self.allocate_queue(hamlet, queue_timeout=self.LONG_LIVED_EVENT_QUEUE_TIMEOUT_SECS)
        self.assertFalse(client.offline)

        iago = self.example_user("iago")
        self.send_personal_message(iago, hamlet)

        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            mark_clients_offline({client.event_queue.id}, {hamlet.id})
            mock_enqueue.assert_called_once()

        self.assertTrue(client.offline)

    def test_mark_clients_offline_skips_offline_queue(self) -> None:
        hamlet = self.example_user("hamlet")
        client = self.allocate_queue(hamlet, queue_timeout=self.LONG_LIVED_EVENT_QUEUE_TIMEOUT_SECS)
        client.offline = True

        iago = self.example_user("iago")
        self.send_personal_message(iago, hamlet)

        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            mark_clients_offline({client.event_queue.id}, {hamlet.id})
            mock_enqueue.assert_not_called()

    def test_last_client_for_user_with_multiple_queues(self) -> None:
        hamlet = self.example_user("hamlet")
        client1 = self.allocate_queue(
            hamlet, queue_timeout=self.LONG_LIVED_EVENT_QUEUE_TIMEOUT_SECS
        )
        client2 = self.allocate_queue(
            hamlet, queue_timeout=self.LONG_LIVED_EVENT_QUEUE_TIMEOUT_SECS
        )

        iago = self.example_user("iago")
        self.send_personal_message(iago, hamlet)

        # Marking only client1 offline: client2 is still active, so
        # last_client_for_user is False and missedmessage_hook
        # short-circuits without sending notifications.
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            mark_clients_offline({client1.event_queue.id}, {hamlet.id})
            mock_enqueue.assert_not_called()

        self.assertTrue(client1.offline)
        self.assertFalse(client2.offline)

        # Now mark client2 offline too: no active queues remain, so
        # last_client_for_user is True and notifications are sent.
        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            mark_clients_offline({client2.event_queue.id}, {hamlet.id})
            mock_enqueue.assert_called_once()

    def test_receiver_is_off_zulip_with_offline_queue(self) -> None:
        hamlet = self.example_user("hamlet")
        client = self.allocate_queue(hamlet, queue_timeout=self.LONG_LIVED_EVENT_QUEUE_TIMEOUT_SECS)

        # With an active queue, user is not "off Zulip".
        self.assertFalse(receiver_is_off_zulip(hamlet.id))

        # After marking offline, user should be "off Zulip".
        client.offline = True
        self.assertTrue(receiver_is_off_zulip(hamlet.id))

    @time_machine.travel(NOW, tick=False)
    def test_gc_event_queues(self) -> None:
        hamlet = self.example_user("hamlet")
        add_client_gc_hook(missedmessage_hook)

        # A queue that will expire after DEFAULT_EVENT_QUEUE_TIMEOUT_SECS.
        client = self.allocate_queue(hamlet, queue_timeout=DEFAULT_EVENT_QUEUE_TIMEOUT_SECS)
        # A longer-lived queue that should be marked offline but not removed.
        long_lived_client = self.allocate_queue(
            hamlet, queue_timeout=self.LONG_LIVED_EVENT_QUEUE_TIMEOUT_SECS
        )

        iago = self.example_user("iago")
        self.send_personal_message(iago, hamlet)

        queue_id = client.event_queue.id
        long_lived_queue_id = long_lived_client.event_queue.id
        self.assertIn(queue_id, clients)
        self.assertIn(long_lived_queue_id, clients)

        # Set both queues idle past the EVENT_QUEUE_OFFLINE_TIMEOUT_SECS.
        last_connection_time = time.time() - EVENT_QUEUE_OFFLINE_TIMEOUT_SECS - 1
        client.last_connection_time = last_connection_time
        long_lived_client.last_connection_time = last_connection_time

        with mock.patch("zerver.tornado.event_queue.maybe_enqueue_notifications") as mock_enqueue:
            gc_event_queues(port=9993)

            # The queue with default timeout is removed.
            # The long-lived queue still exist but marked offline.
            self.assertNotIn(queue_id, clients)
            self.assertIn(long_lived_queue_id, clients)
            self.assertTrue(long_lived_client.offline)

            # missedmessage_hook is called twice: once for the
            # expired queue (via gc_hooks) and once for the
            # long-lived queue (via mark_clients_offline).
            # But maybe_enqueue_notifications only fires once.
            # For the expired queue, the long-lived queue is still active so
            # last_client_for_user is False and it short-circuits.
            mock_enqueue.assert_called_once()

    @time_machine.travel(NOW, tick=False)
    def test_gc_multiple_queue_configurations(self) -> None:
        hamlet = self.example_user("hamlet")
        iago = self.example_user("iago")
        gc_hook = mock.Mock(wraps=missedmessage_hook)
        add_client_gc_hook(gc_hook)

        configurations = [
            (
                "message queue expires before non-message queue",
                [["message"], ["presence"]],
                [[0], [1]],
            ),
            (
                "multiple message queues expire in the same sweep",
                [["message"], ["message"]],
                [[0, 1]],
            ),
            (
                "message and non-message queues expire in the same sweep",
                [["message"], ["presence"]],
                [[0, 1]],
            ),
        ]

        for name, event_types_by_queue, expiration_batches in configurations:
            gc_hook.reset_mock()
            with self.subTest(name):
                queue_clients = [
                    self.allocate_queue(
                        hamlet,
                        queue_timeout=DEFAULT_EVENT_QUEUE_TIMEOUT_SECS,
                        event_types=event_types,
                    )
                    for event_types in event_types_by_queue
                ]
                message_id = self.send_personal_message(iago, hamlet)

                with mock.patch(
                    "zerver.tornado.event_queue.maybe_enqueue_notifications"
                ) as mock_enqueue:
                    for expiration_batch in expiration_batches:
                        for client_index in expiration_batch:
                            queue_clients[client_index].last_connection_time = (
                                time.time() - DEFAULT_EVENT_QUEUE_TIMEOUT_SECS - 1
                            )
                        gc_event_queues(port=9993)

                for client in queue_clients:
                    self.assertNotIn(client.event_queue.id, clients)
                gc_hook.assert_called_once()
                user_id, messages = gc_hook.call_args.args
                self.assertEqual(user_id, hamlet.id)
                self.assertEqual([event["message"]["id"] for event in messages], [message_id])
                mock_enqueue.assert_called_once()

    def test_aggregates_messages_from_multiple_queues(self) -> None:
        hamlet = self.example_user("hamlet")
        gc_hook = mock.Mock()
        add_client_gc_hook(gc_hook)

        message_configurations = [
            ("only one queue has messages", [[1], []], [1]),
            ("queues have unique messages", [[1], [2]], [1, 2]),
            ("queues have overlapping messages", [[1, 2], [2, 3]], [1, 2, 3]),
        ]

        with mock.patch("zerver.tornado.event_queue.missedmessage_hook") as missedmessage_hook:
            operations: list[tuple[str, Callable[[set[str]], None], mock.Mock, bool]] = [
                (
                    "garbage collection",
                    lambda queue_ids: do_gc_event_queues(queue_ids, {hamlet.id}, {hamlet.realm.id}),
                    gc_hook,
                    False,
                ),
                (
                    "mark offline",
                    lambda queue_ids: mark_clients_offline(queue_ids, {hamlet.id}),
                    missedmessage_hook,
                    True,
                ),
            ]

            for operation_name, operation, hook, queues_remain in operations:
                for (
                    configuration_name,
                    message_ids_by_queue,
                    expected_message_ids,
                ) in message_configurations:
                    gc_hook.reset_mock()
                    missedmessage_hook.reset_mock()
                    with self.subTest(operation=operation_name, configuration=configuration_name):
                        message_clients = [
                            self.allocate_queue(
                                hamlet,
                                queue_timeout=DEFAULT_EVENT_QUEUE_TIMEOUT_SECS,
                                event_types=["message"],
                            )
                            for _ in message_ids_by_queue
                        ]
                        for client, message_ids in zip(
                            message_clients, message_ids_by_queue, strict=True
                        ):
                            for message_id in message_ids:
                                client.event_queue.push(
                                    {"type": "message", "message": {"id": message_id}}
                                )

                        queue_ids = {client.event_queue.id for client in message_clients}
                        operation(queue_ids)

                        hook.assert_called_once()
                        user_id, messages = hook.call_args.args
                        self.assertEqual(user_id, hamlet.id)
                        self.assertCountEqual(
                            [event["message"]["id"] for event in messages],
                            expected_message_ids,
                        )

                        for client in message_clients:
                            self.assertEqual(client.event_queue.id in clients, queues_remain)
                        if queues_remain:
                            for client in message_clients:
                                self.assertTrue(client.offline)
                            do_gc_event_queues(queue_ids, {hamlet.id}, {hamlet.realm.id})

    def test_idle_queue_timeout_resolution(self) -> None:
        hamlet = self.example_user("hamlet")

        # None resolves to the default timeout.
        client = self.allocate_queue(hamlet, queue_timeout=None)
        self.assertEqual(client.queue_timeout, DEFAULT_EVENT_QUEUE_TIMEOUT_SECS)

        # "mobile" resolves to the mobile timeout.
        client = self.allocate_queue(hamlet, queue_timeout="mobile")
        self.assertEqual(client.queue_timeout, MOBILE_EVENT_QUEUE_TIMEOUT_SECS)

        # Explicit integer is used as-is.
        client = self.allocate_queue(hamlet, queue_timeout=3600)
        self.assertEqual(client.queue_timeout, 3600)

        # Values above the max are capped.
        client = self.allocate_queue(hamlet, queue_timeout=MAX_QUEUE_TIMEOUT_SECS + 1000)
        self.assertEqual(client.queue_timeout, MAX_QUEUE_TIMEOUT_SECS)
