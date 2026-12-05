from datetime import timedelta
from email.headerregistry import Address
from typing import Any
from unittest import mock

import orjson
from django.conf import settings
from django.db.models import Q, QuerySet
from django.test import override_settings
from django.utils.timezone import now as timezone_now

from zerver.actions.create_realm import do_create_realm
from zerver.actions.create_user import do_create_user
from zerver.actions.message_delete import do_delete_messages
from zerver.actions.message_send import (
    build_message_send_dict,
    check_message,
    check_send_stream_message,
    do_send_messages,
    extract_private_recipients,
    extract_stream_indicator,
    filter_presence_idle_user_ids,
    internal_prep_private_message,
    internal_prep_private_messages,
    internal_prep_stream_message,
    internal_prep_stream_message_by_name,
    internal_send_group_direct_message,
    internal_send_private_message,
    internal_send_stream_message,
    internal_send_stream_message_by_name,
    send_rate_limited_pm_notification_to_bot_owner,
)
from zerver.actions.realm_linkifiers import do_add_linkifier
from zerver.actions.realm_settings import (
    do_change_realm_permission_group_setting,
    do_set_realm_property,
)
from zerver.actions.streams import (
    do_change_stream_group_based_setting,
    do_change_stream_permission,
    do_deactivate_stream,
    do_set_stream_property,
)
from zerver.actions.user_groups import add_subgroups_to_user_group, check_add_user_group
from zerver.actions.user_settings import do_change_user_setting
from zerver.actions.user_topics import do_set_user_topic_visibility_policy
from zerver.actions.users import do_change_can_forge_sender, do_deactivate_user
from zerver.lib.addressee import Addressee
from zerver.lib.cache import cache_get, to_dict_cache_key_id
from zerver.lib.exceptions import (
    DirectMessageInitiationError,
    DirectMessagePermissionError,
    JsonableError,
    MessagesNotAllowedInEmptyTopicError,
    TopicsNotAllowedError,
)
from zerver.lib.message import get_raw_unread_data, get_recent_private_conversations
from zerver.lib.message_cache import MessageDict
from zerver.lib.per_request_cache import flush_per_request_caches
from zerver.lib.stream_subscription import create_stream_subscription
from zerver.lib.streams import create_stream_if_needed
from zerver.lib.test_classes import ZulipTestCase
from zerver.lib.test_helpers import (
    get_user_messages,
    make_client,
    message_stream_count,
    most_recent_message,
    most_recent_usermessage,
    reset_email_visibility_to_everyone_in_zulip_realm,
)
from zerver.lib.timestamp import datetime_to_timestamp
from zerver.lib.types import UserGroupMembersData
from zerver.models import (
    Message,
    NamedUserGroup,
    Realm,
    RealmDomain,
    Recipient,
    Stream,
    Subscription,
    UserMessage,
    UserPresence,
    UserProfile,
    UserTopic,
)
from zerver.models.constants import MAX_TOPIC_NAME_LENGTH
from zerver.models.groups import SystemGroups
from zerver.models.realms import RealmTopicsPolicyEnum, get_realm
from zerver.models.recipients import (
    DirectMessageGroup,
    get_direct_message_group,
    get_or_create_direct_message_group,
)
from zerver.models.streams import StreamTopicsPolicyEnum, get_stream
from zerver.models.users import get_system_bot, get_user_by_delivery_email, is_cross_realm_bot_email


class MessagePOSTTest(ZulipTestCase):
    def _send_and_verify_message(
        self,
        user: UserProfile,
        stream_name: str,
        error_msg: str | None = None,
        *,
        allow_unsubscribed_sender: bool = False,
        topic_name: str = "test",
    ) -> None:
        if error_msg is None:
            msg_id = self.send_stream_message(
                user,
                stream_name,
                allow_unsubscribed_sender=allow_unsubscribed_sender,
                topic_name=topic_name,
            )
            result = self.api_get(user, "/api/v1/messages/" + str(msg_id))
            self.assert_json_success(result)
        else:
            with self.assertRaisesRegex(JsonableError, error_msg):
                self.send_stream_message(
                    user, stream_name, allow_unsubscribed_sender=allow_unsubscribed_sender
                )

    def test_message_to_stream_by_name(self) -> None:
        """
        Sending a message to a stream to which you are subscribed is
        successful.
        """
        recipient_type_name = ["stream", "channel"]
        self.login("hamlet")

        for recipient_type in recipient_type_name:
            result = self.client_post(
                "/json/messages",
                {
                    "type": recipient_type,
                    "to": orjson.dumps("Verona").decode(),
                    "content": "Test message",
                    "topic": "Test topic",
                },
            )
            self.assert_json_success(result)

    def test_api_message_to_stream_by_name(self) -> None:
        """
        Same as above, but for the API view
        """
        recipient_type_name = ["stream", "channel"]
        user = self.example_user("hamlet")

        for recipient_type in recipient_type_name:
            result = self.api_post(
                user,
                "/api/v1/messages",
                {
                    "type": recipient_type,
                    "to": orjson.dumps("Verona").decode(),
                    "content": "Test message",
                    "topic": "Test topic",
                },
            )
            self.assert_json_success(result)

    def test_message_to_stream_with_nonexistent_id(self) -> None:
        cordelia = self.example_user("cordelia")
        bot = self.create_test_bot(
            short_name="whatever",
            user_profile=cordelia,
        )
        result = self.api_post(
            bot,
            "/api/v1/messages",
            {
                "type": "channel",
                "to": orjson.dumps([99999]).decode(),
                "content": "Stream message by ID.",
                "topic": "Test topic for stream ID message",
            },
        )
        self.assert_json_error(result, "Channel with ID '99999' does not exist")

        msg = self.get_last_message()
        expected = (
            "Your bot `whatever-bot@zulip.testserver` tried to send a message to "
            "channel ID 99999, but there is no channel with that ID."
        )
        self.assertEqual(msg.content, expected)

    def test_message_to_stream_with_no_subscribers(self) -> None:
        """
        Sending a message to an empty stream succeeds, but sends a warning
        to the owner.
        """
        realm = get_realm("zulip")
        cordelia = self.example_user("cordelia")
        bot = self.create_test_bot(
            short_name="whatever",
            user_profile=cordelia,
        )
        stream = create_stream_if_needed(realm, "Acropolis")[0]
        result = self.api_post(
            bot,
            "/api/v1/messages",
            {
                "type": "channel",
                "to": orjson.dumps(stream.name).decode(),
                "content": "Stream message to an empty stream by name.",
                "topic": "Test topic for empty stream name message",
            },
        )
        self.assert_json_success(result)

        msg = self.get_last_message()
        expected = "Stream message to an empty stream by name."
        self.assertEqual(msg.content, expected)

        msg = self.get_second_to_last_message()
        expected = (
            "Your bot `whatever-bot@zulip.testserver` tried to send a message to "
            "channel #**Acropolis**. The channel exists but does not have any subscribers."
        )
        self.assertEqual(msg.content, expected)

    def test_message_to_stream_with_no_subscribers_by_id(self) -> None:
        """
        Sending a message to an empty stream succeeds, but sends a warning
        to the owner.
        """
        realm = get_realm("zulip")
        cordelia = self.example_user("cordelia")
        bot = self.create_test_bot(
            short_name="whatever",
            user_profile=cordelia,
        )
        stream = create_stream_if_needed(realm, "Acropolis")[0]
        result = self.api_post(
            bot,
            "/api/v1/messages",
            {
                "type": "channel",
                "to": orjson.dumps([stream.id]).decode(),
                "content": "Stream message to an empty stream by id.",
                "topic": "Test topic for empty stream id message",
            },
        )
        self.assert_json_success(result)

        msg = self.get_last_message()
        expected = "Stream message to an empty stream by id."
        self.assertEqual(msg.content, expected)

        msg = self.get_second_to_last_message()
        expected = (
            "Your bot `whatever-bot@zulip.testserver` tried to send a message to "
            "channel #**Acropolis**. The channel exists but does not have any subscribers."
        )
        self.assertEqual(msg.content, expected)

    def test_message_to_stream_by_id(self) -> None:
        """
        Sending a message to a stream (by stream ID) to which you are
        subscribed is successful.
        """
        recipient_type_name = ["stream", "channel"]
        self.login("hamlet")
        realm = get_realm("zulip")
        stream = get_stream("Verona", realm)

        for recipient_type in recipient_type_name:
            content = f"Stream message by ID, type parameter: {recipient_type}."
            result = self.client_post(
                "/json/messages",
                {
                    "type": recipient_type,
                    "to": orjson.dumps([stream.id]).decode(),
                    "content": content,
                    "topic": "Test topic for stream ID message",
                },
            )
            self.assert_json_success(result)
            sent_message = self.get_last_message()
            self.assertEqual(sent_message.content, content)

    def test_can_send_message_group_permission(self) -> None:
        realm = get_realm("zulip")

        desdemona = self.example_user("desdemona")
        iago = self.example_user("iago")
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        othello = self.example_user("othello")
        polonius = self.example_user("polonius")

        desdemona_owned_bot = self.create_test_bot(
            short_name="whatever1",
            full_name="whatever1",
            user_profile=desdemona,
        )
        iago_owned_bot = self.create_test_bot(
            short_name="whatever2",
            full_name="whatever2",
            user_profile=iago,
        )
        cordelia_owned_bot = self.create_test_bot(
            short_name="whatever3",
            full_name="whatever3",
            user_profile=cordelia,
        )
        othello_owned_bot = self.create_test_bot(
            short_name="whatever4",
            full_name="whatever4",
            user_profile=othello,
        )
        notification_bot = get_system_bot("notification-bot@zulip.com", realm.id)

        bot_without_owner = do_create_user(
            email="free-bot@zulip.testserver",
            password="",
            realm=realm,
            full_name="freebot",
            bot_type=UserProfile.DEFAULT_BOT,
            acting_user=None,
        )

        stream_name = "Verona"
        stream = get_stream(stream_name, realm)

        nobody_group = NamedUserGroup.objects.get(
            name=SystemGroups.NOBODY, realm_for_sharding=realm, is_system_group=True
        )
        do_change_stream_group_based_setting(
            stream, "can_send_message_group", nobody_group, acting_user=iago
        )

        self._send_and_verify_message(
            desdemona, stream_name, "You do not have permission to post in this channel."
        )
        self._send_and_verify_message(
            desdemona_owned_bot, stream_name, "You do not have permission to post in this channel."
        )
        self._send_and_verify_message(
            bot_without_owner, stream_name, "You do not have permission to post in this channel."
        )

        # Cross realm bots should be allowed
        internal_send_stream_message(
            notification_bot, stream, "Test topic", "Test message by notification bot"
        )
        self.assertEqual(self.get_last_message().content, "Test message by notification bot")

        owners_group = NamedUserGroup.objects.get(
            name=SystemGroups.OWNERS, realm_for_sharding=realm, is_system_group=True
        )
        do_change_stream_group_based_setting(
            stream, "can_send_message_group", owners_group, acting_user=iago
        )

        self._send_and_verify_message(
            iago, stream_name, "You do not have permission to post in this channel."
        )
        self._send_and_verify_message(
            iago_owned_bot, stream_name, "You do not have permission to post in this channel."
        )
        self._send_and_verify_message(
            bot_without_owner, stream_name, "You do not have permission to post in this channel."
        )

        self._send_and_verify_message(desdemona, stream_name)
        self._send_and_verify_message(desdemona_owned_bot, stream_name)

        # Cross realm bots should be allowed
        internal_send_stream_message(
            notification_bot, stream, "Test topic", "Test message by notification bot"
        )
        self.assertEqual(self.get_last_message().content, "Test message by notification bot")

        hamletcharacters_group = NamedUserGroup.objects.get(
            name="hamletcharacters", realm_for_sharding=realm
        )
        do_change_stream_group_based_setting(
            stream, "can_send_message_group", hamletcharacters_group, acting_user=iago
        )

        self._send_and_verify_message(
            desdemona, stream_name, "You do not have permission to post in this channel."
        )
        self._send_and_verify_message(
            desdemona_owned_bot, stream_name, "You do not have permission to post in this channel."
        )
        self._send_and_verify_message(
            iago, stream_name, "You do not have permission to post in this channel."
        )
        self._send_and_verify_message(
            iago_owned_bot, stream_name, "You do not have permission to post in this channel."
        )
        self._send_and_verify_message(
            bot_without_owner, stream_name, "You do not have permission to post in this channel."
        )

        self._send_and_verify_message(hamlet, stream_name)
        self._send_and_verify_message(cordelia, stream_name)
        self._send_and_verify_message(cordelia_owned_bot, stream_name)

        # Cross realm bots should be allowed
        internal_send_stream_message(
            notification_bot, stream, "Test topic", "Test message by notification bot"
        )
        self.assertEqual(self.get_last_message().content, "Test message by notification bot")

        setting_group_member_dict = UserGroupMembersData(
            direct_members=[othello.id], direct_subgroups=[owners_group.id]
        )
        do_change_stream_group_based_setting(
            stream, "can_send_message_group", setting_group_member_dict, acting_user=iago
        )

        self._send_and_verify_message(
            iago, stream_name, "You do not have permission to post in this channel."
        )
        self._send_and_verify_message(
            iago_owned_bot, stream_name, "You do not have permission to post in this channel."
        )
        self._send_and_verify_message(
            hamlet, stream_name, "You do not have permission to post in this channel."
        )
        self._send_and_verify_message(
            cordelia, stream_name, "You do not have permission to post in this channel."
        )
        self._send_and_verify_message(
            cordelia_owned_bot, stream_name, "You do not have permission to post in this channel."
        )
        self._send_and_verify_message(
            bot_without_owner, stream_name, "You do not have permission to post in this channel."
        )

        self._send_and_verify_message(desdemona, stream_name)
        self._send_and_verify_message(desdemona_owned_bot, stream_name)
        self._send_and_verify_message(othello, stream_name)
        self._send_and_verify_message(othello_owned_bot, stream_name)

        # Cross realm bots should be allowed
        internal_send_stream_message(
            notification_bot, stream, "Test topic", "Test message by notification bot"
        )
        self.assertEqual(self.get_last_message().content, "Test message by notification bot")

        everyone_group = NamedUserGroup.objects.get(
            name=SystemGroups.EVERYONE, realm_for_sharding=realm, is_system_group=True
        )
        do_change_stream_group_based_setting(
            stream, "can_send_message_group", everyone_group, acting_user=iago
        )
        self._send_and_verify_message(othello, stream_name)
        self._send_and_verify_message(othello_owned_bot, stream_name)
        self._send_and_verify_message(iago, stream_name)
        self._send_and_verify_message(iago_owned_bot, stream_name)
        self._send_and_verify_message(polonius, stream_name)
        self._send_and_verify_message(bot_without_owner, stream_name)

        # Cross realm bots should be allowed
        internal_send_stream_message(
            notification_bot, stream, "Test topic", "Test message by notification bot"
        )
        self.assertEqual(self.get_last_message().content, "Test message by notification bot")

    def test_can_send_message_group_permission_for_streams(self) -> None:
        realm = get_realm("zulip")
        othello = self.example_user("othello")

        stream_name = "private_stream"
        stream = self.make_stream(
            stream_name, realm, invite_only=True, history_public_to_subscribers=True
        )
        self._send_and_verify_message(
            othello, stream_name, "Not authorized to send to channel 'private_stream"
        )

        othello_group_member_dict = UserGroupMembersData(
            direct_members=[othello.id], direct_subgroups=[]
        )
        do_change_stream_group_based_setting(
            stream, "can_send_message_group", othello_group_member_dict, acting_user=othello
        )

        self.subscribe(othello, stream_name)
        self._send_and_verify_message(othello, stream_name)
        self.unsubscribe(othello, stream_name)

        do_change_stream_group_based_setting(
            stream, "can_add_subscribers_group", othello_group_member_dict, acting_user=othello
        )
        self._send_and_verify_message(othello, stream_name, allow_unsubscribed_sender=True)

        # history_public_to_subscribers is False
        do_change_stream_permission(
            stream,
            invite_only=True,
            history_public_to_subscribers=False,
            is_web_public=False,
            acting_user=othello,
        )
        self._send_and_verify_message(
            othello,
            stream_name,
            "Not authorized to send to channel 'private_stream",
            allow_unsubscribed_sender=True,
        )

        # invite_only should not matter while sending message, since we
        # might add the ability for guests to join public channels via
        # `can_join_group` in the future and in that case
        # `history_public_to_subscribers` might be a relevant property
        # for public channels
        guest_user = self.example_user("polonius")
        guest_user_group_member_dict = UserGroupMembersData(
            direct_members=[guest_user.id], direct_subgroups=[]
        )
        do_change_stream_group_based_setting(
            stream, "can_send_message_group", guest_user_group_member_dict, acting_user=othello
        )

        do_change_stream_permission(
            stream,
            invite_only=False,
            history_public_to_subscribers=True,
            is_web_public=False,
            acting_user=othello,
        )
        self._send_and_verify_message(
            guest_user,
            stream_name,
            "Not authorized to send to channel 'private_stream",
            allow_unsubscribed_sender=True,
        )
        # Guest not subscribed to a public stream should be able to
        # send a message to that channel if they are part of both a
        # group providing content access and `can_send_message_group`
        # for that channel and `history_public_to_subscribers` is
        # True.
        #
        # But can_add_subscribers_group has !allow_everyone_group.
        do_change_stream_group_based_setting(
            stream, "can_add_subscribers_group", guest_user_group_member_dict, acting_user=othello
        )
        self._send_and_verify_message(
            guest_user,
            stream_name,
            "Not authorized to send to channel 'private_stream",
            allow_unsubscribed_sender=True,
        )

    def test_can_create_topic_group_permission(self) -> None:
        realm = get_realm("zulip")

        desdemona = self.example_user("desdemona")
        iago = self.example_user("iago")
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        othello = self.example_user("othello")
        polonius = self.example_user("polonius")

        desdemona_owned_bot = self.create_test_bot(
            short_name="whatever1",
            full_name="whatever1",
            user_profile=desdemona,
        )
        iago_owned_bot = self.create_test_bot(
            short_name="whatever2",
            full_name="whatever2",
            user_profile=iago,
        )
        cordelia_owned_bot = self.create_test_bot(
            short_name="whatever3",
            full_name="whatever3",
            user_profile=cordelia,
        )
        othello_owned_bot = self.create_test_bot(
            short_name="whatever4",
            full_name="whatever4",
            user_profile=othello,
        )
        notification_bot = get_system_bot("notification-bot@zulip.com", realm.id)

        bot_without_owner = do_create_user(
            email="free-bot@zulip.testserver",
            password="",
            realm=realm,
            full_name="freebot",
            bot_type=UserProfile.DEFAULT_BOT,
            acting_user=None,
        )
        can_create_topic_error_msg = (
            "You do not have permission to create new topics in this channel."
        )

        stream_name = "Verona"
        stream = get_stream(stream_name, realm)

        def check_sending_message_for_can_create_topic_group(
            sender: UserProfile,
            topic_name: str = "new_topic",
            expect_fail: bool = False,
        ) -> None:
            if expect_fail:
                self._send_and_verify_message(
                    sender,
                    stream_name,
                    can_create_topic_error_msg,
                    topic_name=topic_name,
                )
                return

            if is_cross_realm_bot_email(sender.delivery_email):
                internal_send_stream_message(
                    notification_bot, stream, topic_name, "Message from notification bot."
                )
                message = self.get_last_message()
                self.assertEqual(message.content, "Message from notification bot.")
            else:
                self._send_and_verify_message(sender, stream_name, topic_name=topic_name)

            sent_message = self.get_last_message()
            # Delete last sent message, so that the topic used for testing
            # new topics is empty.
            do_delete_messages(realm, [sent_message], acting_user=None)

        self._send_and_verify_message(desdemona, stream_name, topic_name="existing topic")

        # Set topic creation settings to nobody group.
        nobody_group = NamedUserGroup.objects.get(
            name=SystemGroups.NOBODY, realm=realm, is_system_group=True
        )
        do_change_stream_group_based_setting(
            stream, "can_create_topic_group", nobody_group, acting_user=iago
        )

        check_sending_message_for_can_create_topic_group(desdemona, expect_fail=True)
        check_sending_message_for_can_create_topic_group(desdemona_owned_bot, expect_fail=True)
        check_sending_message_for_can_create_topic_group(bot_without_owner, expect_fail=True)

        # Cross realm bots should be allowed
        check_sending_message_for_can_create_topic_group(notification_bot)

        # Sending message to an existing topic should be allowed.
        check_sending_message_for_can_create_topic_group(desdemona, topic_name="existing topic")
        check_sending_message_for_can_create_topic_group(
            desdemona_owned_bot, topic_name="existing topic"
        )
        check_sending_message_for_can_create_topic_group(cordelia, topic_name="existing topic")
        check_sending_message_for_can_create_topic_group(
            bot_without_owner, topic_name="existing topic"
        )

        owners_group = NamedUserGroup.objects.get(
            name=SystemGroups.OWNERS, realm=realm, is_system_group=True
        )
        do_change_stream_group_based_setting(
            stream, "can_create_topic_group", owners_group, acting_user=iago
        )

        check_sending_message_for_can_create_topic_group(iago, expect_fail=True)
        check_sending_message_for_can_create_topic_group(iago_owned_bot, expect_fail=True)
        check_sending_message_for_can_create_topic_group(bot_without_owner, expect_fail=True)

        check_sending_message_for_can_create_topic_group(desdemona)
        check_sending_message_for_can_create_topic_group(desdemona_owned_bot)

        # Cross realm bots should be allowed
        check_sending_message_for_can_create_topic_group(notification_bot)

        # Sending message to an existing topic should be allowed.
        check_sending_message_for_can_create_topic_group(iago, topic_name="existing topic")
        check_sending_message_for_can_create_topic_group(
            iago_owned_bot, topic_name="existing topic"
        )
        check_sending_message_for_can_create_topic_group(
            bot_without_owner, topic_name="existing topic"
        )

        hamletcharacters_group = NamedUserGroup.objects.get(name="hamletcharacters", realm=realm)
        do_change_stream_group_based_setting(
            stream, "can_create_topic_group", hamletcharacters_group, acting_user=iago
        )

        check_sending_message_for_can_create_topic_group(desdemona, expect_fail=True)
        check_sending_message_for_can_create_topic_group(desdemona_owned_bot, expect_fail=True)
        check_sending_message_for_can_create_topic_group(iago, expect_fail=True)
        check_sending_message_for_can_create_topic_group(iago_owned_bot, expect_fail=True)
        check_sending_message_for_can_create_topic_group(bot_without_owner, expect_fail=True)

        check_sending_message_for_can_create_topic_group(hamlet)
        check_sending_message_for_can_create_topic_group(cordelia)
        check_sending_message_for_can_create_topic_group(cordelia_owned_bot)

        # Cross realm bots should be allowed
        check_sending_message_for_can_create_topic_group(notification_bot)

        # Sending message to an existing topic should be allowed.
        check_sending_message_for_can_create_topic_group(desdemona, topic_name="existing topic")
        check_sending_message_for_can_create_topic_group(
            desdemona_owned_bot, topic_name="existing topic"
        )
        check_sending_message_for_can_create_topic_group(iago, topic_name="existing topic")
        check_sending_message_for_can_create_topic_group(
            iago_owned_bot, topic_name="existing topic"
        )
        check_sending_message_for_can_create_topic_group(
            bot_without_owner, topic_name="existing topic"
        )

        setting_group_member_dict = UserGroupMembersData(
            direct_members=[othello.id], direct_subgroups=[owners_group.id]
        )
        do_change_stream_group_based_setting(
            stream, "can_create_topic_group", setting_group_member_dict, acting_user=iago
        )

        check_sending_message_for_can_create_topic_group(iago, expect_fail=True)
        check_sending_message_for_can_create_topic_group(iago_owned_bot, expect_fail=True)
        check_sending_message_for_can_create_topic_group(hamlet, expect_fail=True)
        check_sending_message_for_can_create_topic_group(cordelia, expect_fail=True)
        check_sending_message_for_can_create_topic_group(cordelia_owned_bot, expect_fail=True)
        check_sending_message_for_can_create_topic_group(bot_without_owner, expect_fail=True)

        check_sending_message_for_can_create_topic_group(desdemona)
        check_sending_message_for_can_create_topic_group(desdemona_owned_bot)
        check_sending_message_for_can_create_topic_group(othello)
        check_sending_message_for_can_create_topic_group(othello_owned_bot)

        # Cross realm bots should be allowed
        check_sending_message_for_can_create_topic_group(notification_bot)

        # Sending message to an existing topic should be allowed.
        check_sending_message_for_can_create_topic_group(iago, topic_name="existing topic")
        check_sending_message_for_can_create_topic_group(
            iago_owned_bot, topic_name="existing topic"
        )
        check_sending_message_for_can_create_topic_group(hamlet, topic_name="existing topic")
        check_sending_message_for_can_create_topic_group(cordelia, topic_name="existing topic")
        check_sending_message_for_can_create_topic_group(
            cordelia_owned_bot, topic_name="existing topic"
        )
        check_sending_message_for_can_create_topic_group(
            bot_without_owner, topic_name="existing topic"
        )

        everyone_group = NamedUserGroup.objects.get(
            name=SystemGroups.EVERYONE, realm=realm, is_system_group=True
        )
        do_change_stream_group_based_setting(
            stream, "can_create_topic_group", everyone_group, acting_user=iago
        )
        check_sending_message_for_can_create_topic_group(othello)
        check_sending_message_for_can_create_topic_group(othello_owned_bot)
        check_sending_message_for_can_create_topic_group(iago)
        check_sending_message_for_can_create_topic_group(iago_owned_bot)
        check_sending_message_for_can_create_topic_group(polonius)
        check_sending_message_for_can_create_topic_group(bot_without_owner)

        # Cross realm bots should be allowed
        check_sending_message_for_can_create_topic_group(notification_bot)

    def test_api_message_with_default_to(self) -> None:
        """
        Sending messages without a to field should be sent to the default
        stream for the user_profile.
        """
        user = self.example_user("hamlet")
        user.default_sending_stream_id = get_stream("Verona", user.realm).id
        user.save()
        # The `to` field is required according to OpenAPI specification
        result = self.api_post(
            user,
            "/api/v1/messages",
            {
                "type": "channel",
                "content": "Test message no to",
                "topic": "Test topic",
            },
            intentionally_undocumented=True,
        )
        self.assert_json_success(result)

        sent_message = self.get_last_message()
        self.assertEqual(sent_message.content, "Test message no to")

    def test_message_to_nonexistent_stream(self) -> None:
        """
        Sending a message to a nonexistent stream fails.
        """
        self.login("hamlet")
        self.assertFalse(Stream.objects.filter(name="nonexistent_stream"))
        result = self.client_post(
            "/json/messages",
            {
                "type": "channel",
                "to": orjson.dumps("nonexistent_stream").decode(),
                "content": "Test message",
                "topic": "Test topic",
            },
        )
        self.assert_json_error(result, "Channel 'nonexistent_stream' does not exist")

    def test_message_to_nonexistent_stream_with_bad_characters(self) -> None:
        """
        Nonexistent stream name with bad characters should be escaped properly.
        """
        self.login("hamlet")
        self.assertFalse(Stream.objects.filter(name="""&<"'><non-existent>"""))
        result = self.client_post(
            "/json/messages",
            {
                "type": "channel",
                "to": orjson.dumps("""&<"'><non-existent>""").decode(),
                "content": "Test message",
                "topic": "Test topic",
            },
        )
        self.assert_json_error(
            result, "Channel '&amp;&lt;&quot;&#x27;&gt;&lt;non-existent&gt;' does not exist"
        )

    def test_message_to_stream_with_automatically_change_visibility_policy(self) -> None:
        """
        Sending a message to a stream with the automatic follow/unmute policy
        enabled results in including an extra optional parameter in the response.
        """
        user = self.example_user("hamlet")
        do_change_user_setting(
            user,
            "automatically_follow_topics_policy",
            UserProfile.AUTOMATICALLY_CHANGE_VISIBILITY_POLICY_ON_SEND,
            acting_user=None,
        )
        result = self.api_post(
            user,
            "/api/v1/messages",
            {
                "type": "channel",
                "to": orjson.dumps("Verona").decode(),
                "content": "Test message",
                "topic": "Test topic",
            },
        )
        content = self.assert_json_success(result)
        assert "automatic_new_visibility_policy" in content
        self.assertEqual(content["automatic_new_visibility_policy"], 3)

        # Hamlet sends another message to the same topic. There will be no change in the visibility
        # policy, so the 'automatic_new_visibility_policy' parameter should be absent in the result.
        result = self.api_post(
            user,
            "/api/v1/messages",
            {
                "type": "channel",
                "to": orjson.dumps("Verona").decode(),
                "content": "Another Test message",
                "topic": "Test topic",
            },
        )
        content = self.assert_json_success(result)
        assert "automatic_new_visibility_policy" not in content

    def test_message_url_in_api_response(self) -> None:
        hamlet = self.example_user("hamlet")
        othello = self.example_user("othello")

        # A subscribed sender has metadata access, so the URL includes the
        # channel name and message_link is the "Copy link to message" Markdown.
        stream = get_stream("Verona", hamlet.realm)
        result = self.api_post(
            hamlet,
            "/api/v1/messages",
            {
                "type": "channel",
                "to": orjson.dumps(stream.name).decode(),
                "content": "Test message",
                "topic": "Test topic",
            },
        )
        response_dict = self.assert_json_success(result)
        message_id = response_dict["id"]
        self.assertEqual(
            response_dict["message_url"],
            f"http://zulip.testserver/#narrow/channel/{stream.id}-{stream.name}"
            f"/topic/Test.20topic/near/{message_id}",
        )
        # message_link embeds the same absolute URL as message_url, so the
        # link stays valid when used outside Zulip.
        self.assertEqual(
            response_dict["message_link"],
            f"[#{stream.name} > Test topic @ 💬]({response_dict['message_url']})",
        )

        # A DM has no channel name to protect and no standard label, so
        # message_link is just the URL.
        result = self.api_post(
            hamlet,
            "/api/v1/messages",
            {
                "type": "direct",
                "content": "Test message",
                "to": orjson.dumps([othello.id]).decode(),
            },
        )
        response_dict = self.assert_json_success(result)
        message_id = response_dict["id"]
        dm_slug = ",".join(str(user_id) for user_id in sorted([hamlet.id, othello.id]))
        self.assertEqual(
            response_dict["message_url"],
            f"http://zulip.testserver/#narrow/dm/{dm_slug}/near/{message_id}",
        )
        self.assertEqual(response_dict["message_link"], response_dict["message_url"])

        # A bot posting to a private channel via its owner's subscription
        # (without being subscribed itself) can send but lacks metadata
        # access, so it gets an ID-only URL with the channel name omitted.
        private_stream = self.make_stream("private channel", invite_only=True)
        self.subscribe(hamlet, private_stream.name)
        bot = self.create_test_bot("writeonly", hamlet)
        # Resolving metadata access for such a bot must not add a query:
        # it reaches the check without its group memberships loaded, and we
        # treat those as empty rather than looking them up.
        flush_per_request_caches()
        with self.assert_database_query_count(17):
            result = self.api_post(
                bot,
                "/api/v1/messages",
                {
                    "type": "channel",
                    "to": orjson.dumps(private_stream.name).decode(),
                    "content": "Test message",
                    "topic": "Test topic",
                },
            )
        response_dict = self.assert_json_success(result)
        message_id = response_dict["id"]
        self.assertEqual(
            response_dict["message_url"],
            f"http://zulip.testserver/#narrow/channel/{private_stream.id}"
            f"/topic/Test.20topic/near/{message_id}",
        )
        self.assertNotIn("private", response_dict["message_url"])
        self.assertEqual(response_dict["message_link"], response_dict["message_url"])

        # A sender whose metadata access comes solely from a group (here
        # can_subscribe_group), without being directly subscribed, still
        # sees the channel name: the send path resolves metadata access
        # from the recursive group memberships it already looked up to
        # authorize the send, so the URL includes the channel name.
        group_access_stream = self.make_stream(
            "group access channel", invite_only=True, history_public_to_subscribers=True
        )
        othello_group = check_add_user_group(
            othello.realm, "othello_group", [othello], acting_user=othello
        )
        do_change_stream_group_based_setting(
            group_access_stream,
            "can_subscribe_group",
            othello_group,
            acting_user=othello,
        )
        result = self.api_post(
            othello,
            "/api/v1/messages",
            {
                "type": "channel",
                "to": orjson.dumps(group_access_stream.name).decode(),
                "content": "Test message",
                "topic": "Test topic",
            },
        )
        response_dict = self.assert_json_success(result)
        message_id = response_dict["id"]
        self.assertEqual(
            response_dict["message_url"],
            f"http://zulip.testserver/#narrow/channel/{group_access_stream.id}-group-access-channel"
            f"/topic/Test.20topic/near/{message_id}",
        )
        self.assertEqual(
            response_dict["message_link"],
            f"[#{group_access_stream.name} > Test topic @ 💬]({response_dict['message_url']})",
        )

        # A long-term-idle subscriber still gets the channel name. Idle
        # subscribers are omitted from the send-recipient rows, but the send
        # path confirms the sender's subscription while authorizing the
        # message, so metadata access is resolved from that rather than the
        # rows.
        idle_stream = self.make_stream("idle private channel", invite_only=True)
        self.subscribe(othello, idle_stream.name)
        othello.long_term_idle = True
        othello.save(update_fields=["long_term_idle"])
        result = self.api_post(
            othello,
            "/api/v1/messages",
            {
                "type": "channel",
                "to": orjson.dumps(idle_stream.name).decode(),
                "content": "Test message",
                "topic": "Test topic",
            },
        )
        response_dict = self.assert_json_success(result)
        message_id = response_dict["id"]
        self.assertEqual(
            response_dict["message_url"],
            f"http://zulip.testserver/#narrow/channel/{idle_stream.id}-idle-private-channel"
            f"/topic/Test.20topic/near/{message_id}",
        )
        self.assertEqual(
            response_dict["message_link"],
            f"[#{idle_stream.name} > Test topic @ 💬]({response_dict['message_url']})",
        )

    def test_personal_message(self) -> None:
        """
        Sending a personal message to a valid username is successful.
        """
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        othello = self.example_user("othello")
        result = self.client_post(
            "/json/messages",
            {
                "type": "direct",
                "content": "Test message",
                "to": orjson.dumps([othello.email]).decode(),
            },
        )
        self.assert_json_success(result)
        message_id = orjson.loads(result.content)["id"]

        recent_conversations = get_recent_private_conversations(user_profile)
        self.assert_length(recent_conversations, 1)
        user_id_set = next(iter(recent_conversations))
        self.assertEqual(user_id_set, {othello.id})
        self.assertEqual(recent_conversations[user_id_set], message_id)

        # Now send a message to yourself and see how that interacts with the data structure
        result = self.client_post(
            "/json/messages",
            {
                "type": "direct",
                "content": "Test message",
                "to": orjson.dumps([user_profile.email]).decode(),
            },
        )
        self.assert_json_success(result)
        self_message_id = orjson.loads(result.content)["id"]

        recent_conversations = get_recent_private_conversations(user_profile)
        self.assert_length(recent_conversations, 2)
        self.assertEqual(recent_conversations[frozenset([othello.id])], message_id)

        # Now verify we have the appropriate self-pm data structure
        self.assertEqual(recent_conversations[frozenset()], self_message_id)

    def test_personal_message_by_id(self) -> None:
        """
        Sending a personal message to a valid user ID is successful
        for both valid strings for `type` parameter.
        """
        hamlet = self.example_user("hamlet")
        othello = self.example_user("othello")

        self.login("hamlet")
        recipient_type_name = ["direct", "private"]

        for type in recipient_type_name:
            result = self.client_post(
                "/json/messages",
                {
                    "type": type,
                    "content": "Test message",
                    "to": orjson.dumps([othello.id]).decode(),
                },
            )
            self.assert_json_success(result)

            msg = self.get_last_message()
            self.assertEqual("Test message", msg.content)
            self.assertEqual(msg.recipient_id, self.get_dm_group_recipient(hamlet, othello).id)

    def test_group_personal_message_by_id(self) -> None:
        """
        Sending a personal message to a valid user ID is successful
        for both valid strings for `type` parameter.
        """
        self.login("hamlet")
        recipient_type_name = ["direct", "private"]

        for type in recipient_type_name:
            result = self.client_post(
                "/json/messages",
                {
                    "type": type,
                    "content": "Test message",
                    "to": orjson.dumps(
                        [self.example_user("othello").id, self.example_user("cordelia").id]
                    ).decode(),
                },
            )
            self.assert_json_success(result)

            msg = self.get_last_message()
            self.assertEqual("Test message", msg.content)
            direct_message_group = get_or_create_direct_message_group(
                [
                    self.example_user("hamlet").id,
                    self.example_user("othello").id,
                    self.example_user("cordelia").id,
                ]
            )
            self.assertEqual(msg.recipient_id, direct_message_group.recipient_id)

    def test_personal_message_copying_self(self) -> None:
        """
        Sending a personal message to yourself plus another user is successful,
        and counts as a message just to that user.
        """
        hamlet = self.example_user("hamlet")
        othello = self.example_user("othello")
        self.login_user(hamlet)
        result = self.client_post(
            "/json/messages",
            {
                "type": "direct",
                "content": "Test message",
                "to": orjson.dumps([hamlet.id, othello.id]).decode(),
            },
        )
        self.assert_json_success(result)
        msg = self.get_last_message()
        # Verify that we're actually on the "recipient list"
        self.assertEqual(msg.recipient, self.get_dm_group_recipient(hamlet, othello))

    def test_personal_message_to_nonexistent_user(self) -> None:
        """
        Sending a personal message to an invalid email returns error JSON.
        """
        self.login("hamlet")
        result = self.client_post(
            "/json/messages",
            {
                "type": "direct",
                "content": "Test message",
                "to": orjson.dumps(["nonexistent"]).decode(),
            },
        )
        self.assert_json_error(result, "Invalid email 'nonexistent'")

    def test_personal_message_to_deactivated_user(self) -> None:
        """
        Sending a personal message to a deactivated user returns error JSON.
        """
        othello = self.example_user("othello")
        cordelia = self.example_user("cordelia")
        do_deactivate_user(othello, acting_user=None)
        self.login("hamlet")

        result = self.client_post(
            "/json/messages",
            {
                "type": "direct",
                "content": "Test message",
                "to": orjson.dumps([othello.id]).decode(),
            },
        )
        self.assert_json_error(result, f"'{othello.email}' is no longer using Zulip.")

        result = self.client_post(
            "/json/messages",
            {
                "type": "direct",
                "content": "Test message",
                "to": orjson.dumps([othello.id, cordelia.id]).decode(),
            },
        )
        self.assert_json_error(result, f"'{othello.email}' is no longer using Zulip.")

    def test_personal_message_to_inaccessible_users(self) -> None:
        othello = self.example_user("othello")
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        iago = self.example_user("iago")

        self.set_up_db_for_testing_user_access()
        self.login("polonius")

        result = self.client_post(
            "/json/messages",
            {
                "type": "direct",
                "content": "Test direct message",
                "to": orjson.dumps([othello.id]).decode(),
            },
        )
        self.assert_json_error(
            result, "You do not have permission to access some of the recipients."
        )

        result = self.client_post(
            "/json/messages",
            {
                "type": "direct",
                "content": "Test direct message",
                "to": orjson.dumps([hamlet.id]).decode(),
            },
        )
        self.assert_json_success(result)
        msg = self.get_last_message()
        self.assertEqual(msg.content, "Test direct message")

        result = self.client_post(
            "/json/messages",
            {
                "type": "direct",
                "content": "Test group direct message",
                "to": orjson.dumps([othello.id, cordelia.id]).decode(),
            },
        )
        self.assert_json_error(
            result, "You do not have permission to access some of the recipients."
        )

        result = self.client_post(
            "/json/messages",
            {
                "type": "direct",
                "content": "Test group direct message",
                "to": orjson.dumps([hamlet.id, cordelia.id]).decode(),
            },
        )
        self.assert_json_error(
            result, "You do not have permission to access some of the recipients."
        )

        result = self.client_post(
            "/json/messages",
            {
                "type": "direct",
                "content": "Test group direct message",
                "to": orjson.dumps([hamlet.id, iago.id]).decode(),
            },
        )
        self.assert_json_success(result)
        msg = self.get_last_message()
        self.assertEqual(msg.content, "Test group direct message")

    def test_invalid_type(self) -> None:
        """
        Sending a message of unknown type returns error JSON.
        """
        self.login("hamlet")
        othello = self.example_user("othello")
        result = self.client_post(
            "/json/messages",
            {
                "type": "invalid type",
                "content": "Test message",
                "to": orjson.dumps([othello.email]).decode(),
            },
        )
        self.assert_json_error(result, "Invalid type")

    def test_empty_message(self) -> None:
        """
        Sending a message that is empty or only whitespace should fail
        """
        self.login("hamlet")
        othello = self.example_user("othello")
        result = self.client_post(
            "/json/messages",
            {"type": "direct", "content": " ", "to": orjson.dumps([othello.email]).decode()},
        )
        self.assert_json_error(result, "Message must not be empty")

    def test_missing_topic(self) -> None:
        """
        Sending a message without topic should fail
        """
        self.login("hamlet")
        result = self.client_post(
            "/json/messages",
            {"type": "channel", "to": orjson.dumps("Verona").decode(), "content": "Test message"},
        )
        self.assert_json_error(result, "Missing topic")

    def test_invalid_topic(self) -> None:
        """
        Sending a message with invalid 'Cc', 'Cs' and 'Cn' category of unicode characters
        """
        # For 'Cc' category
        self.login("hamlet")
        result = self.client_post(
            "/json/messages",
            {
                "type": "channel",
                "to": orjson.dumps("Verona").decode(),
                "topic": "Test\n\rTopic",
                "content": "Test message",
            },
        )
        self.assert_json_error(result, "Invalid character in topic, at position 5!")

        # For 'Cn' category
        result = self.client_post(
            "/json/messages",
            {
                "type": "channel",
                "to": orjson.dumps("Verona").decode(),
                "topic": "Test\ufffeTopic",
                "content": "Test message",
            },
        )
        self.assert_json_error(result, "Invalid character in topic, at position 5!")

        # Make sure that a stream message cannot be sent with topic set
        # to Message.DM_TOPIC.
        result = self.client_post(
            "/json/messages",
            {
                "type": "channel",
                "to": orjson.dumps("Verona").decode(),
                "topic": f"{Message.DM_TOPIC}",
                "content": "Test message",
            },
        )
        self.assert_json_error(result, "Invalid character in topic, at position 1!")

    def test_invalid_recipient_type(self) -> None:
        """
        Messages other than the type of "direct", "private", "channel" or "stream" are invalid.
        """
        self.login("hamlet")
        result = self.client_post(
            "/json/messages",
            {
                "type": "invalid",
                "to": orjson.dumps("Verona").decode(),
                "content": "Test message",
                "topic": "Test topic",
            },
        )
        self.assert_json_error(result, "Invalid type")

    def test_private_message_without_recipients(self) -> None:
        """
        Sending a direct message without recipients should fail
        """
        self.login("hamlet")
        result = self.client_post(
            "/json/messages",
            {"type": "direct", "content": "Test content", "to": orjson.dumps("").decode()},
        )
        self.assert_json_error(result, "Message must have recipients")

    def test_forged_direct_message(self) -> None:
        """
        A user with can_forge_sender can send a direct message as another
        user in their organization.
        """
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        othello = self.example_user("othello")
        do_change_can_forge_sender(cordelia, True)

        result = self.api_post(
            cordelia,
            "/api/v1/messages",
            {
                "type": "direct",
                "sender": hamlet.email,
                "content": "Test message",
                "to": orjson.dumps([cordelia.id, othello.id]).decode(),
            },
        )
        self.assert_json_success(result)

        message = self.get_last_message()
        self.assertEqual(message.sender_id, hamlet.id)
        self.assertEqual(message.content, "Test message")

    def test_forged_direct_message_without_permission(self) -> None:
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")

        result = self.api_post(
            cordelia,
            "/api/v1/messages",
            {
                "type": "direct",
                "sender": hamlet.email,
                "content": "Test message",
                "to": orjson.dumps([cordelia.id]).decode(),
            },
        )
        self.assert_json_error(result, "User not authorized for this query")

    def test_forged_direct_message_to_conversation_one_is_not_in(self) -> None:
        """
        Forging a direct message is limited to conversations that the
        forging user is part of themselves.
        """
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        othello = self.example_user("othello")
        do_change_can_forge_sender(cordelia, True)

        result = self.api_post(
            cordelia,
            "/api/v1/messages",
            {
                "type": "direct",
                "sender": hamlet.email,
                "content": "Test message",
                "to": orjson.dumps([othello.id]).decode(),
            },
        )
        self.assert_json_error(result, "User not authorized for this query")

    def test_forged_direct_message_with_forged_flag(self) -> None:
        """
        Setting the `forged` flag lifts the restriction to conversations
        that the forging user is part of themselves.
        """
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        othello = self.example_user("othello")
        do_change_can_forge_sender(cordelia, True)

        result = self.api_post(
            cordelia,
            "/api/v1/messages",
            {
                "type": "direct",
                "sender": hamlet.email,
                "forged": "true",
                "content": "Test message",
                "to": orjson.dumps([othello.id]).decode(),
            },
        )
        self.assert_json_success(result)

        direct_message_group = get_or_create_direct_message_group([hamlet.id, othello.id])
        message = self.get_last_message()
        self.assertEqual(message.sender_id, hamlet.id)
        self.assertEqual(message.recipient_id, direct_message_group.recipient_id)

    def test_forged_sender_must_be_an_existing_user(self) -> None:
        cordelia = self.example_user("cordelia")
        do_change_can_forge_sender(cordelia, True)

        result = self.api_post(
            cordelia,
            "/api/v1/messages",
            {
                "type": "direct",
                "sender": "irc-user@irc.zulip.com",
                "content": "Test message",
                "to": orjson.dumps([cordelia.id]).decode(),
            },
        )
        self.assert_json_error(result, "No such user")

    def test_forged_sender_cannot_be_in_another_organization(self) -> None:
        cordelia = self.example_user("cordelia")
        do_change_can_forge_sender(cordelia, True)

        result = self.api_post(
            cordelia,
            "/api/v1/messages",
            {
                "type": "direct",
                "sender": self.mit_email("sipbtest"),
                "content": "Test message",
                "to": orjson.dumps([cordelia.id]).decode(),
            },
        )
        self.assert_json_error(result, "No such user")

    def test_message_with_null_bytes(self) -> None:
        """
        A message with null bytes in it is handled.
        """
        self.login("hamlet")
        post_data = {
            "type": "channel",
            "to": orjson.dumps("Verona").decode(),
            "content": "  I like null bytes \x00 in my content",
            "topic": "Test topic",
        }
        result = self.client_post("/json/messages", post_data)
        self.assert_json_error(result, "Message must not contain null bytes")

    def test_strip_message(self) -> None:
        """
        A message with mixed whitespace at the end is cleaned up.
        """
        self.login("hamlet")
        post_data = {
            "type": "channel",
            "to": orjson.dumps("Verona").decode(),
            "content": "  I like whitespace at the end! \n\n \n",
            "topic": "Test topic",
        }
        result = self.client_post("/json/messages", post_data)
        self.assert_json_success(result)
        sent_message = self.get_last_message()
        self.assertEqual(sent_message.content, "  I like whitespace at the end!")

        # Test if it removes the new line from the beginning of the message.
        post_data = {
            "type": "channel",
            "to": orjson.dumps("Verona").decode(),
            "content": "\nAvoid the new line at the beginning of the message.",
            "topic": "Test topic",
        }
        result = self.client_post("/json/messages", post_data)
        self.assert_json_success(result)
        sent_message = self.get_last_message()
        self.assertEqual(
            sent_message.content, "Avoid the new line at the beginning of the message."
        )

    @override_settings(MAX_MESSAGE_LENGTH=25)
    def test_long_message(self) -> None:
        """
        Sending a message longer than the maximum message length succeeds but is
        truncated.
        """
        self.login("hamlet")
        MAX_MESSAGE_LENGTH = settings.MAX_MESSAGE_LENGTH
        long_message = "A" * (MAX_MESSAGE_LENGTH + 1)
        post_data = {
            "type": "channel",
            "to": orjson.dumps("Verona").decode(),
            "content": long_message,
            "topic": "Test topic",
        }
        result = self.client_post("/json/messages", post_data)
        self.assert_json_success(result)

        sent_message = self.get_last_message()
        self.assertEqual(
            sent_message.content, "A" * (MAX_MESSAGE_LENGTH - 20) + "\n[message truncated]"
        )

    def test_long_topic(self) -> None:
        """
        Sending a message with a topic longer than the maximum topic length
        succeeds, but the topic is truncated.
        """
        self.login("hamlet")
        long_topic_name = "A" * (MAX_TOPIC_NAME_LENGTH + 1)
        post_data = {
            "type": "channel",
            "to": orjson.dumps("Verona").decode(),
            "content": "test content",
            "topic": long_topic_name,
        }
        result = self.client_post("/json/messages", post_data)
        self.assert_json_success(result)

        sent_message = self.get_last_message()
        self.assertEqual(sent_message.topic_name(), "A" * (MAX_TOPIC_NAME_LENGTH - 3) + "...")

    def test_send_forged_message_as_not_superuser(self) -> None:
        self.login("hamlet")
        result = self.client_post(
            "/json/messages",
            {
                "type": "channel",
                "to": orjson.dumps("Verona").decode(),
                "content": "Test message",
                "topic": "Test topic",
                "forged": "true",
            },
        )
        self.assert_json_error(result, "User not authorized for this query")

    def test_forged_channel_message(self) -> None:
        hamlet = self.example_user("hamlet")
        bot = self.create_test_bot(short_name="forger", user_profile=self.example_user("cordelia"))
        do_change_can_forge_sender(bot, True)
        self.subscribe(bot, "Verona")

        # A forged message can carry the timestamp of the message that
        # it was copied from, in both the modern and legacy spellings.
        for forged_value in ["true", "yes"]:
            fake_date_sent = timezone_now() - timedelta(minutes=37)
            fake_timestamp = datetime_to_timestamp(fake_date_sent)

            result = self.api_post(
                bot,
                "/api/v1/messages",
                {
                    "type": "channel",
                    "forged": forged_value,
                    "time": fake_timestamp,
                    "sender": hamlet.email,
                    "content": "Test message",
                    "topic": "forged",
                    "to": orjson.dumps("Verona").decode(),
                },
            )
            self.assert_json_success(result)

            message = self.get_last_message()
            self.assertEqual(message.sender_id, hamlet.id)
            self.assertEqual(int(datetime_to_timestamp(message.date_sent)), int(fake_timestamp))

    def test_send_message_in_archived_stream(self) -> None:
        self.login("hamlet")
        stream_name = "archived stream"
        stream = self.make_stream(stream_name)
        result = self.client_post(
            "/json/messages",
            {
                "type": "channel",
                "to": orjson.dumps([stream.id]).decode(),
                "content": "Test message",
                "topic": "Test topic",
            },
        )
        self.assert_json_success(result)

        do_deactivate_stream(stream, acting_user=None)

        result = self.client_post(
            "/json/messages",
            {
                "type": "channel",
                "to": orjson.dumps([stream.id]).decode(),
                "content": "Second Test message",
                "topic": "Test topic",
            },
        )
        self.assert_json_error(result, f"Not authorized to send to channel '{stream.name}'")

    def test_unsubscribed_can_forge_sender(self) -> None:
        reset_email_visibility_to_everyone_in_zulip_realm()

        cordelia = self.example_user("cordelia")
        stream_name = "private_stream"
        self.make_stream(stream_name, invite_only=True)

        self.unsubscribe(cordelia, stream_name)

        # As long as Cordelia can_forge_sender, she can send messages
        # to ANY stream, even one she is not subscribed to, and she
        # can do it for herself or on behalf of another user.

        def test_with(sender_email: str, client: str, forged: bool) -> None:
            payload = dict(
                type="channel",
                to=orjson.dumps(stream_name).decode(),
                client=client,
                topic="whatever",
                content="whatever",
                forged=orjson.dumps(forged).decode(),
            )

            # Only pass the 'sender' property when forging a sender.
            if forged:
                payload["sender"] = sender_email

            cordelia.can_forge_sender = False
            cordelia.save()

            result = self.api_post(cordelia, "/api/v1/messages", payload)
            self.assert_json_error_contains(result, "authorized")

            cordelia.can_forge_sender = True
            cordelia.save()

            result = self.api_post(cordelia, "/api/v1/messages", payload)
            self.assert_json_success(result)

        test_with(
            sender_email=cordelia.email,
            client="test suite",
            forged=False,
        )

        test_with(
            sender_email=self.example_user("hamlet").email,
            client="test suite",
            forged=True,
        )

    def test_bot_can_send_to_owner_stream(self) -> None:
        cordelia = self.example_user("cordelia")
        bot = self.create_test_bot(
            short_name="whatever",
            user_profile=cordelia,
        )

        stream_name = "private_stream"
        self.make_stream(stream_name, invite_only=True)

        payload = dict(
            type="channel",
            to=orjson.dumps(stream_name).decode(),
            topic="whatever",
            content="whatever",
        )

        result = self.api_post(bot, "/api/v1/messages", payload)
        self.assert_json_error_contains(result, "Not authorized to send")

        # We subscribe the bot owner! (aka cordelia)
        assert bot.bot_owner is not None
        self.subscribe(bot.bot_owner, stream_name)

        result = self.api_post(bot, "/api/v1/messages", payload)
        self.assert_json_success(result)

    def test_cross_realm_bots_can_use_api_on_own_subdomain(self) -> None:
        # Cross realm bots should use internal_send_*_message, not the API:
        internal_realm = get_realm("zulipinternal")
        notification_bot = self.notification_bot(internal_realm)
        stream = self.make_stream("notify_channel", internal_realm)

        result = self.api_post(
            notification_bot,
            "/api/v1/messages",
            {
                "type": "channel",
                "to": orjson.dumps("notify_channel").decode(),
                "content": "Test message",
                "topic": "Test topic",
            },
            subdomain="zulipinternal",
        )

        self.assert_json_success(result)
        message = self.get_last_message()

        self.assertEqual(message.content, "Test message")
        self.assertEqual(message.sender, notification_bot)
        self.assertEqual(message.recipient.type_id, stream.id)

    def test_guest_user(self) -> None:
        sender = self.example_user("polonius")

        stream_name = "public stream"
        self.make_stream(stream_name, invite_only=False)
        payload = dict(
            type="channel",
            to=orjson.dumps(stream_name).decode(),
            topic="whatever",
            content="whatever",
        )

        # Guest user can't send message to unsubscribed public streams
        result = self.api_post(sender, "/api/v1/messages", payload)
        self.assert_json_error(result, "Not authorized to send to channel 'public stream'")

        self.subscribe(sender, stream_name)
        # Guest user can send message to subscribed public streams
        result = self.api_post(sender, "/api/v1/messages", payload)
        self.assert_json_success(result)


class StreamMessagesTest(ZulipTestCase):
    def assert_stream_message(
        self, stream_name: str, topic_name: str = "test topic", content: str = "test content"
    ) -> None:
        """
        Check that messages sent to a stream reach all subscribers to that stream.
        """
        realm = get_realm("zulip")
        subscribers = self.users_subscribed_to_stream(stream_name, realm)

        old_subscriber_messages = list(map(message_stream_count, subscribers))

        non_subscribers = [
            user_profile
            for user_profile in UserProfile.objects.all()
            if user_profile not in subscribers
        ]
        old_non_subscriber_messages = list(map(message_stream_count, non_subscribers))

        non_bot_subscribers = [
            user_profile for user_profile in subscribers if not user_profile.is_bot
        ]
        a_subscriber = non_bot_subscribers[0]
        self.login_user(a_subscriber)
        self.send_stream_message(a_subscriber, stream_name, content=content, topic_name=topic_name)

        # Did all of the subscribers get the message?
        new_subscriber_messages = list(map(message_stream_count, subscribers))

        # Did non-subscribers not get the message?
        new_non_subscriber_messages = list(map(message_stream_count, non_subscribers))

        self.assertEqual(old_non_subscriber_messages, new_non_subscriber_messages)
        self.assertEqual(new_subscriber_messages, [elt + 1 for elt in old_subscriber_messages])

    def test_performance(self) -> None:
        """
        This test is part of the automated test suite, but
        it is more intended as an aid to measuring the
        performance of do_send_messages() with consistent
        data setup across different commits.  You can modify
        the values below and run just this test, and then
        comment out the print statement toward the bottom.
        """
        num_messages = 2
        num_extra_users = 10

        sender = self.example_user("cordelia")
        realm = sender.realm
        message_content = "whatever"
        stream = get_stream("Denmark", realm)
        topic_name = "lunch"
        recipient = stream.recipient
        assert recipient is not None
        sending_client = make_client(name="test suite")

        for i in range(num_extra_users):
            # Make every other user be idle.
            long_term_idle = i % 2 > 0

            email = f"foo{i}@example.com"
            user = UserProfile.objects.create(
                realm=realm,
                email=email,
                delivery_email=email,
                long_term_idle=long_term_idle,
            )
            create_stream_subscription(user_profile=user, recipient=recipient, stream=stream)

        def send_test_message() -> None:
            message = Message(
                sender=sender,
                recipient=recipient,
                realm=stream.realm,
                content=message_content,
                date_sent=timezone_now(),
                sending_client=sending_client,
            )
            message.set_topic_name(topic_name)
            message_dict = build_message_send_dict(message=message)
            do_send_messages([message_dict])

        before_um_count = UserMessage.objects.count()

        for i in range(num_messages):
            send_test_message()

        after_um_count = UserMessage.objects.count()
        ums_created = after_um_count - before_um_count

        num_active_users = num_extra_users / 2
        self.assertTrue(ums_created > (num_active_users * num_messages))

    def test_not_too_many_queries(self) -> None:
        recipient_list = [
            self.example_user("hamlet"),
            self.example_user("iago"),
            self.example_user("cordelia"),
            self.example_user("othello"),
        ]
        for user_profile in recipient_list:
            self.subscribe(user_profile, "Denmark")

        sender = self.example_user("hamlet")
        user = self.example_user("othello")
        sending_client = make_client(name="test suite")
        stream_name = "Denmark"
        topic_name = "foo"
        content = "whatever"

        # Note: We don't need to assert the db query count for each possible
        # combination of 'automatically_follow_topics_policy' and 'automatically_unmute_topics_in_muted_streams_policy',
        # as the query count depends only on the actions, i.e., 'ON_INITIATION',
        # 'ON_PARTICIPATION', and 'NEVER', and is independent of the final visibility_policy set.
        # Asserting query count using one of the above-mentioned settings fulfils our purpose.

        # To get accurate count of the queries, we should make sure that
        # caches don't come into play. If we count queries while caches are
        # filled, we will get a lower count. Caches are not supposed to be
        # persistent, so our test can also fail if cache is invalidated
        # during the course of the unit test.
        flush_per_request_caches()
        do_change_user_setting(
            user_profile=sender,
            setting_name="automatically_follow_topics_policy",
            setting_value=UserProfile.AUTOMATICALLY_CHANGE_VISIBILITY_POLICY_NEVER,
            acting_user=None,
        )
        with self.assert_database_query_count(12):
            check_send_stream_message(
                sender=sender,
                client=sending_client,
                stream_name=stream_name,
                topic_name=topic_name,
                body=content,
            )

        do_change_user_setting(
            user_profile=sender,
            setting_name="automatically_follow_topics_policy",
            setting_value=UserProfile.AUTOMATICALLY_CHANGE_VISIBILITY_POLICY_ON_INITIATION,
            acting_user=None,
        )
        # There will be an increase in the query count of 5 while sending
        # the first message to a topic.
        # 5 queries: 1 to check if it is the first message in the topic +
        # 1 to check if the topic is already followed + 3 to follow the topic.
        flush_per_request_caches()
        with self.assert_database_query_count(17):
            check_send_stream_message(
                sender=sender,
                client=sending_client,
                stream_name=stream_name,
                topic_name="new topic",
                body=content,
            )

        do_change_user_setting(
            user_profile=sender,
            setting_name="automatically_follow_topics_policy",
            setting_value=UserProfile.AUTOMATICALLY_CHANGE_VISIBILITY_POLICY_ON_PARTICIPATION,
            acting_user=None,
        )
        self.send_stream_message(self.example_user("iago"), stream_name, "Hello", "topic 2")
        # There will be an increase in the query count of 4 while sending
        # a message to a topic with visibility policy other than FOLLOWED.
        # 1 to check if the topic is already followed + 3 queries to follow the topic.
        flush_per_request_caches()
        with self.assert_database_query_count(16):
            check_send_stream_message(
                sender=sender,
                client=sending_client,
                stream_name=stream_name,
                topic_name="topic 2",
                body=content,
            )
        # If the topic is already FOLLOWED, there will be an increase in the query
        # count of 1 to check if the topic is already followed.
        flush_per_request_caches()
        with self.assert_database_query_count(13):
            check_send_stream_message(
                sender=sender,
                client=sending_client,
                stream_name=stream_name,
                topic_name="topic 2",
                body=content,
            )

        realm = get_realm("zulip")
        subscribers = self.users_subscribed_to_stream(stream_name, realm)

        for user in subscribers:
            do_change_user_setting(
                user_profile=user,
                setting_name="automatically_follow_topics_where_mentioned",
                setting_value=True,
                acting_user=None,
            )
        # There will be an increase in the query count of 5 while sending
        # a message with a mention to a topic if visibility policy for the
        # mentioned user is other than FOLLOWED.
        # 1 to get the user_id of the mentioned user + 1 to check if the topic
        # is already followed + 3 queries to follow the topic.
        flush_per_request_caches()
        with self.assert_database_query_count(21):
            check_send_stream_message(
                sender=sender,
                client=sending_client,
                stream_name=stream_name,
                topic_name="topic 2",
                body="@**" + user.full_name + "**",
            )
        # If the topic is already FOLLOWED, there will be an increase in the query
        # count of 2.
        # 1 to get the user_id of the mentioned user + 1 to check if the topic is
        # already followed.
        flush_per_request_caches()
        with self.assert_database_query_count(18):
            check_send_stream_message(
                sender=sender,
                client=sending_client,
                stream_name=stream_name,
                topic_name="topic 2",
                body="@**" + user.full_name + "**",
            )

        flush_per_request_caches()
        with self.assert_database_query_count(15):
            check_send_stream_message(
                sender=sender,
                client=sending_client,
                stream_name=stream_name,
                topic_name="topic 2",
                body="@**all**",
            )

        # Query count increases if can_send_message_group setting is
        # set to something other than "Everyone" group.
        stream = get_stream(stream_name, realm)
        members_group = NamedUserGroup.objects.get(
            name=SystemGroups.MEMBERS, realm_for_sharding=realm, is_system_group=True
        )
        do_change_stream_group_based_setting(
            stream,
            "can_send_message_group",
            members_group,
            acting_user=self.example_user("iago"),
        )
        flush_per_request_caches()

        with self.assert_database_query_count(16):
            check_send_stream_message(
                sender=sender,
                client=sending_client,
                stream_name=stream_name,
                topic_name="topic 2",
                body="@**all**",
            )

    def test_stream_message_dict(self) -> None:
        user_profile = self.example_user("iago")
        self.subscribe(user_profile, "Denmark")
        self.send_stream_message(
            self.example_user("hamlet"), "Denmark", content="whatever", topic_name="my topic"
        )
        message = most_recent_message(user_profile)
        dct = MessageDict.ids_to_dict([message.id])[0]
        MessageDict.post_process_dicts(
            [dct],
            apply_markdown=True,
            client_gravatar=False,
            allow_empty_topic_name=True,
            realm=user_profile.realm,
        )
        self.assertEqual(dct["display_recipient"], "Denmark")

        stream = get_stream("Denmark", user_profile.realm)
        self.assertEqual(dct["stream_id"], stream.id)

    def test_stream_message_unicode(self) -> None:
        receiving_user_profile = self.example_user("iago")
        sender = self.example_user("hamlet")
        self.subscribe(receiving_user_profile, "Denmark")
        self.send_stream_message(sender, "Denmark", content="whatever", topic_name="my topic")
        message = most_recent_message(receiving_user_profile)
        self.assertEqual(
            repr(message),
            f"<Message: Denmark / my topic / <UserProfile: {sender.email} {sender.realm!r}>>",
        )

    def test_message_mentions(self) -> None:
        user_profile = self.example_user("iago")
        self.subscribe(user_profile, "Denmark")
        self.send_stream_message(
            self.example_user("hamlet"), "Denmark", content="test @**Iago** rules"
        )
        message = most_recent_message(user_profile)
        assert UserMessage.objects.get(
            user_profile=user_profile, message=message
        ).flags.mentioned.is_set

    def test_is_private_flag(self) -> None:
        user_profile = self.example_user("iago")
        self.subscribe(user_profile, "Denmark")

        self.send_stream_message(self.example_user("hamlet"), "Denmark", content="test")
        message = most_recent_message(user_profile)
        self.assertFalse(
            UserMessage.objects.get(
                user_profile=user_profile, message=message
            ).flags.is_private.is_set
        )

        self.send_personal_message(self.example_user("hamlet"), user_profile, content="test")
        message = most_recent_message(user_profile)
        self.assertTrue(
            UserMessage.objects.get(
                user_profile=user_profile, message=message
            ).flags.is_private.is_set
        )

    def test_is_channel_message(self) -> None:
        user_profile = self.example_user("iago")
        self.subscribe(user_profile, "Denmark")

        self.send_stream_message(self.example_user("hamlet"), "Denmark", content="test")
        message = most_recent_message(user_profile)
        self.assertTrue(message.is_channel_message)

        self.send_personal_message(self.example_user("hamlet"), user_profile, content="test")
        message = most_recent_message(user_profile)
        self.assertFalse(message.is_channel_message)

    def test_realm_guest_user_ids_in_message_event(self) -> None:
        hamlet = self.example_user("hamlet")
        polonius = self.example_user("polonius")

        # Events for public channel messages include all active guest
        # users in the realm, whether or not they are subscribed.
        stream_name = "Test stream"
        self.subscribe(hamlet, stream_name)
        with self.capture_send_event_calls(expected_num_events=1) as events:
            self.send_stream_message(
                hamlet,
                stream_name,
                content="test",
                skip_capture_on_commit_callbacks=True,
            )
        self.assertEqual(events[0]["event"]["realm_guest_user_ids"], [polonius.id])

        # The field is not attached to events for private channel
        # messages or direct messages as we do not send events to
        # clients in realm_clients_all_streams for these messages.
        private_stream_name = "Private test stream"
        self.make_stream(private_stream_name, invite_only=True)
        self.subscribe(hamlet, private_stream_name)
        with self.capture_send_event_calls(expected_num_events=1) as events:
            self.send_stream_message(
                hamlet,
                private_stream_name,
                content="test",
                skip_capture_on_commit_callbacks=True,
            )
        self.assertNotIn("realm_guest_user_ids", events[0]["event"])

        with self.capture_send_event_calls(expected_num_events=1) as events:
            self.send_personal_message(
                hamlet,
                polonius,
                content="test",
                skip_capture_on_commit_callbacks=True,
            )
        self.assertNotIn("realm_guest_user_ids", events[0]["event"])

    def test_dm_mention_disabled_user_ids_in_message_event(self) -> None:
        """
        Message events list the users with DM and mention notifications
        disabled only if the message could notify them, so that events
        for messages to large channels stay small.
        """
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        othello = self.example_user("othello")
        stream_name = "Test stream"
        for user in [hamlet, cordelia, othello]:
            self.subscribe(user, stream_name)
        for user in [cordelia, othello]:
            do_change_user_setting(
                user, "enable_offline_email_notifications", False, acting_user=None
            )
            do_change_user_setting(
                user, "enable_offline_push_notifications", False, acting_user=None
            )

        def get_dm_mention_disabled_user_ids(content: str) -> set[int]:
            with self.capture_send_event_calls(expected_num_events=1) as events:
                self.send_stream_message(
                    hamlet, stream_name, content=content, skip_capture_on_commit_callbacks=True
                )
            event = events[0]["event"]
            # Cordelia and Othello disabled both kinds of notifications.
            self.assertCountEqual(
                event["dm_mention_push_disabled_user_ids"],
                event["dm_mention_email_disabled_user_ids"],
            )
            return set(event["dm_mention_email_disabled_user_ids"])

        # Without a mention, the message can't notify anyone.
        self.assertEqual(get_dm_mention_disabled_user_ids("hi"), set())
        # A group mention can notify only the group's members, and
        # Othello isn't in hamletcharacters.
        self.assertEqual(get_dm_mention_disabled_user_ids("@*hamletcharacters*"), {cordelia.id})
        # A channel wildcard mention can notify every subscriber.
        self.assertEqual(get_dm_mention_disabled_user_ids("@**all**"), {cordelia.id, othello.id})
        # A topic wildcard mention can notify only the topic's
        # participants. Cordelia becomes one by sending a message to the
        # topic, but Othello hasn't yet.
        self.send_stream_message(cordelia, stream_name)
        self.assertEqual(get_dm_mention_disabled_user_ids("@**topic**"), {cordelia.id})
        # Users who turn off wildcard mention notifications get them
        # only in topics they follow.
        self.send_stream_message(othello, stream_name)
        do_change_user_setting(othello, "wildcard_mentions_notify", False, acting_user=None)
        self.assertEqual(get_dm_mention_disabled_user_ids("@**all**"), {cordelia.id})
        self.assertEqual(get_dm_mention_disabled_user_ids("@**topic**"), {cordelia.id})
        do_set_user_topic_visibility_policy(
            othello,
            get_stream(stream_name, othello.realm),
            "test",
            visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
        )
        self.assertEqual(get_dm_mention_disabled_user_ids("@**all**"), {cordelia.id, othello.id})
        self.assertEqual(get_dm_mention_disabled_user_ids("@**topic**"), {cordelia.id, othello.id})

        # A direct message can notify all its recipients.
        with self.capture_send_event_calls(expected_num_events=1) as events:
            self.send_group_direct_message(
                hamlet, [cordelia, othello], skip_capture_on_commit_callbacks=True
            )
        self.assertCountEqual(
            events[0]["event"]["dm_mention_email_disabled_user_ids"], [cordelia.id, othello.id]
        )

    def _send_stream_message(self, user: UserProfile, stream_name: str, content: str) -> set[int]:
        with self.capture_send_event_calls(expected_num_events=1) as events:
            self.send_stream_message(
                user,
                stream_name,
                content=content,
                skip_capture_on_commit_callbacks=True,
            )
        users = events[0]["users"]
        user_ids = {u["id"] for u in users}
        return user_ids

    def test_unsub_mention(self) -> None:
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")

        stream_name = "Test stream"

        self.subscribe(hamlet, stream_name)

        UserMessage.objects.filter(
            user_profile=cordelia,
        ).delete()

        def mention_cordelia() -> set[int]:
            content = "test @**Cordelia, Lear's daughter** rules"

            user_ids = self._send_stream_message(
                user=hamlet,
                stream_name=stream_name,
                content=content,
            )
            return user_ids

        def num_cordelia_messages() -> int:
            return UserMessage.objects.filter(
                user_profile=cordelia,
            ).count()

        user_ids = mention_cordelia()
        self.assertEqual(0, num_cordelia_messages())
        self.assertNotIn(cordelia.id, user_ids)

        # Make sure test isn't too brittle-subscribing
        # Cordelia and mentioning her should give her a
        # message.
        self.subscribe(cordelia, stream_name)
        user_ids = mention_cordelia()
        self.assertIn(cordelia.id, user_ids)
        self.assertEqual(1, num_cordelia_messages())

    def test_message_bot_mentions(self) -> None:
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        realm = hamlet.realm

        stream_name = "Test stream"

        self.subscribe(hamlet, stream_name)

        normal_bot = do_create_user(
            email="normal-bot@zulip.com",
            password="",
            realm=realm,
            full_name="Normal Bot",
            bot_type=UserProfile.DEFAULT_BOT,
            bot_owner=cordelia,
            acting_user=None,
        )

        content = "test @**Normal Bot** rules"

        user_ids = self._send_stream_message(
            user=hamlet,
            stream_name=stream_name,
            content=content,
        )

        self.assertIn(normal_bot.id, user_ids)
        user_message = most_recent_usermessage(normal_bot)
        self.assertEqual(user_message.message.content, content)
        self.assertTrue(user_message.flags.mentioned)

    def send_and_verify_topic_wildcard_mention_message(
        self, sender_name: str, test_fails: bool = False, topic_participant_count: int = 20
    ) -> None:
        sender = self.example_user(sender_name)
        content = "@**topic** test topic wildcard mention"
        participants_user_ids = set(range(topic_participant_count))
        with mock.patch(
            "zerver.actions.message_send.participants_for_topic", return_value=participants_user_ids
        ):
            if not test_fails:
                msg_id = self.send_stream_message(sender, "test_stream", content)
                result = self.api_get(sender, "/api/v1/messages/" + str(msg_id))
                self.assert_json_success(result)

            else:
                with self.assertRaisesRegex(
                    JsonableError,
                    "You do not have permission to use topic wildcard mentions in this topic.",
                ):
                    self.send_stream_message(sender, "test_stream", content)

    def test_topic_wildcard_mention_restrictions(self) -> None:
        cordelia = self.example_user("cordelia")
        iago = self.example_user("iago")
        polonius = self.example_user("polonius")
        shiva = self.example_user("shiva")
        hamlet = self.example_user("hamlet")
        realm = cordelia.realm

        stream_name = "test_stream"
        self.subscribe(cordelia, stream_name)
        self.subscribe(iago, stream_name)
        self.subscribe(polonius, stream_name)
        self.subscribe(shiva, stream_name)
        self.subscribe(hamlet, stream_name)

        administrators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.ADMINISTRATORS, realm_for_sharding=realm, is_system_group=True
        )
        moderators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MODERATORS, realm_for_sharding=realm, is_system_group=True
        )
        members_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MEMBERS, realm_for_sharding=realm, is_system_group=True
        )
        everyone_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.EVERYONE, realm_for_sharding=realm, is_system_group=True
        )
        nobody_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.NOBODY, realm_for_sharding=realm, is_system_group=True
        )

        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            everyone_system_group,
            acting_user=None,
        )
        self.send_and_verify_topic_wildcard_mention_message("polonius")

        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            members_system_group,
            acting_user=None,
        )
        self.send_and_verify_topic_wildcard_mention_message("polonius", test_fails=True)
        # There is no restriction on topics with less than 'Realm.WILDCARD_MENTION_THRESHOLD' participants.
        self.send_and_verify_topic_wildcard_mention_message("polonius", topic_participant_count=10)
        self.send_and_verify_topic_wildcard_mention_message("cordelia")

        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            moderators_system_group,
            acting_user=None,
        )
        self.send_and_verify_topic_wildcard_mention_message("cordelia", test_fails=True)
        self.send_and_verify_topic_wildcard_mention_message("cordelia", topic_participant_count=10)
        self.send_and_verify_topic_wildcard_mention_message("shiva")

        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            administrators_system_group,
            acting_user=None,
        )
        self.send_and_verify_topic_wildcard_mention_message("shiva", test_fails=True)
        # There is no restriction on topics with less than 'Realm.WILDCARD_MENTION_THRESHOLD' participants.
        self.send_and_verify_topic_wildcard_mention_message("shiva", topic_participant_count=10)
        self.send_and_verify_topic_wildcard_mention_message("iago")

        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            nobody_system_group,
            acting_user=None,
        )
        self.send_and_verify_topic_wildcard_mention_message("iago", test_fails=True)
        self.send_and_verify_topic_wildcard_mention_message("iago", topic_participant_count=10)

        # Test for checking setting for non-system user group.
        user_group = check_add_user_group(
            realm, "new_group", [hamlet, cordelia], acting_user=hamlet
        )
        do_change_realm_permission_group_setting(
            realm, "can_mention_many_users_group", user_group, acting_user=None
        )

        # Hamlet and Cordelia are in the allowed user group.
        self.send_and_verify_topic_wildcard_mention_message("hamlet")
        self.send_and_verify_topic_wildcard_mention_message("cordelia")

        # Iago is not in the allowed user group.
        self.send_and_verify_topic_wildcard_mention_message("iago", test_fails=True)
        self.send_and_verify_topic_wildcard_mention_message("iago", topic_participant_count=10)

        # Test for checking the setting for anonymous user group.
        anonymous_user_group = self.create_or_update_anonymous_group_for_setting(
            [hamlet],
            [administrators_system_group],
        )
        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            anonymous_user_group,
            acting_user=None,
        )

        # Hamlet is the direct member of the anonymous user group.
        self.send_and_verify_topic_wildcard_mention_message("hamlet")
        # Iago is in the `administrators_system_group` subgroup.
        self.send_and_verify_topic_wildcard_mention_message("iago")
        # Shiva is not in the anonymous user group.
        self.send_and_verify_topic_wildcard_mention_message("shiva", test_fails=True)
        self.send_and_verify_topic_wildcard_mention_message("shiva", topic_participant_count=10)

    def send_and_verify_stream_wildcard_mention_message(
        self, sender_name: str, test_fails: bool = False, sub_count: int = 16
    ) -> None:
        sender = self.example_user(sender_name)
        content = "@**all** test stream wildcard mention"
        with mock.patch("zerver.lib.message.num_subscribers_for_stream_id", return_value=sub_count):
            if not test_fails:
                msg_id = self.send_stream_message(sender, "test_stream", content)
                result = self.api_get(sender, "/api/v1/messages/" + str(msg_id))
                self.assert_json_success(result)

            else:
                with self.assertRaisesRegex(
                    JsonableError,
                    "You do not have permission to use channel wildcard mentions in this channel.",
                ):
                    self.send_stream_message(sender, "test_stream", content)

    def test_stream_wildcard_mention_restrictions(self) -> None:
        cordelia = self.example_user("cordelia")
        iago = self.example_user("iago")
        polonius = self.example_user("polonius")
        shiva = self.example_user("shiva")
        hamlet = self.example_user("hamlet")
        realm = cordelia.realm

        stream_name = "test_stream"
        self.subscribe(cordelia, stream_name)
        self.subscribe(iago, stream_name)
        self.subscribe(polonius, stream_name)
        self.subscribe(shiva, stream_name)
        self.subscribe(hamlet, stream_name)

        administrators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.ADMINISTRATORS, realm_for_sharding=realm, is_system_group=True
        )
        moderators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MODERATORS, realm_for_sharding=realm, is_system_group=True
        )
        members_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MEMBERS, realm_for_sharding=realm, is_system_group=True
        )
        everyone_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.EVERYONE, realm_for_sharding=realm, is_system_group=True
        )
        nobody_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.NOBODY, realm_for_sharding=realm, is_system_group=True
        )

        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            everyone_system_group,
            acting_user=None,
        )
        self.send_and_verify_stream_wildcard_mention_message("polonius")

        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            members_system_group,
            acting_user=None,
        )
        self.send_and_verify_stream_wildcard_mention_message("polonius", test_fails=True)
        # There is no restriction on small streams.
        self.send_and_verify_stream_wildcard_mention_message("polonius", sub_count=10)
        self.send_and_verify_stream_wildcard_mention_message("cordelia")

        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            moderators_system_group,
            acting_user=None,
        )
        self.send_and_verify_stream_wildcard_mention_message("cordelia", test_fails=True)
        self.send_and_verify_stream_wildcard_mention_message("cordelia", sub_count=10)
        self.send_and_verify_stream_wildcard_mention_message("shiva")

        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            administrators_system_group,
            acting_user=None,
        )
        self.send_and_verify_stream_wildcard_mention_message("shiva", test_fails=True)
        # There is no restriction on small streams.
        self.send_and_verify_stream_wildcard_mention_message("shiva", sub_count=10)
        self.send_and_verify_stream_wildcard_mention_message("iago")

        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            nobody_system_group,
            acting_user=None,
        )
        self.send_and_verify_stream_wildcard_mention_message("iago", test_fails=True)
        self.send_and_verify_stream_wildcard_mention_message("iago", sub_count=10)

        # Test for checking setting for non-system user group.
        user_group = check_add_user_group(
            realm, "new_group", [hamlet, cordelia], acting_user=hamlet
        )
        do_change_realm_permission_group_setting(
            realm, "can_mention_many_users_group", user_group, acting_user=None
        )

        # Hamlet and Cordelia are in the allowed user group.
        self.send_and_verify_stream_wildcard_mention_message("hamlet")
        self.send_and_verify_stream_wildcard_mention_message("cordelia")

        # Iago is not in the allowed user group.
        self.send_and_verify_stream_wildcard_mention_message("iago", test_fails=True)
        self.send_and_verify_stream_wildcard_mention_message("iago", sub_count=10)

        # Test for checking the setting for anonymous user group.
        anonymous_user_group = self.create_or_update_anonymous_group_for_setting(
            [hamlet],
            [administrators_system_group],
        )
        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            anonymous_user_group,
            acting_user=None,
        )

        # Hamlet is the direct member of the anonymous user group.
        self.send_and_verify_stream_wildcard_mention_message("hamlet")
        # Iago is in the `administrators_system_group` subgroup.
        self.send_and_verify_stream_wildcard_mention_message("iago")
        # Shiva is not in the anonymous user group.
        self.send_and_verify_stream_wildcard_mention_message("shiva", test_fails=True)
        self.send_and_verify_stream_wildcard_mention_message("shiva", sub_count=10)

    def test_channel_level_stream_wildcard_mention_restrictions(self) -> None:
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        iago = self.example_user("iago")
        realm = cordelia.realm

        stream_name = "test_stream"
        self.subscribe(cordelia, stream_name)
        self.subscribe(hamlet, stream_name)
        self.subscribe(iago, stream_name)
        stream = get_stream(stream_name, realm)

        nobody_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.NOBODY, realm_for_sharding=realm, is_system_group=True
        )
        members_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MEMBERS, realm_for_sharding=realm, is_system_group=True
        )

        # Set org-level to Nobody so only channel-level matters.
        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            nobody_system_group,
            acting_user=None,
        )

        # Channel-level set to Members: members like cordelia can mention.
        do_change_stream_group_based_setting(
            stream,
            "can_mention_many_users_group",
            members_system_group,
            acting_user=iago,
        )
        self.send_and_verify_stream_wildcard_mention_message("cordelia")
        # Iago is an admin, and admins are included in the Members system group.
        self.send_and_verify_stream_wildcard_mention_message("iago")

        # Channel-level set to Nobody: all mentions blocked (org-level also Nobody).
        do_change_stream_group_based_setting(
            stream,
            "can_mention_many_users_group",
            nobody_system_group,
            acting_user=iago,
        )
        self.send_and_verify_stream_wildcard_mention_message("cordelia", test_fails=True)
        self.send_and_verify_stream_wildcard_mention_message("iago", test_fails=True)
        # Small streams are always allowed.
        self.send_and_verify_stream_wildcard_mention_message("cordelia", sub_count=10)

    def test_channel_level_wildcard_mention_falls_back_to_realm(self) -> None:
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        iago = self.example_user("iago")
        realm = cordelia.realm

        stream_name = "test_stream"
        self.subscribe(cordelia, stream_name)
        self.subscribe(hamlet, stream_name)
        self.subscribe(iago, stream_name)
        stream = get_stream(stream_name, realm)

        members_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MEMBERS, realm_for_sharding=realm, is_system_group=True
        )
        nobody_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.NOBODY, realm_for_sharding=realm, is_system_group=True
        )
        administrators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.ADMINISTRATORS, realm_for_sharding=realm, is_system_group=True
        )

        # Org-level: Admins only. Channel-level: Members.
        # Cordelia (member) is allowed via channel-level even though not in org-level group.
        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            administrators_system_group,
            acting_user=None,
        )
        do_change_stream_group_based_setting(
            stream,
            "can_mention_many_users_group",
            members_system_group,
            acting_user=iago,
        )
        # Cordelia is in Members (channel-level), hence allowed.
        self.send_and_verify_stream_wildcard_mention_message("cordelia")
        # Iago is in Admins (org-level), hence allowed.
        self.send_and_verify_stream_wildcard_mention_message("iago")

        # Org-level: Members. Channel-level: Nobody.
        # Cordelia is blocked by channel-level Nobody, but org-level Members still grants access.
        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            members_system_group,
            acting_user=None,
        )
        do_change_stream_group_based_setting(
            stream,
            "can_mention_many_users_group",
            nobody_system_group,
            acting_user=iago,
        )
        # Cordelia is in Members (org-level), still allowed even though channel says Nobody.
        self.send_and_verify_stream_wildcard_mention_message("cordelia")

    def test_channel_level_topic_wildcard_mention_restrictions(self) -> None:
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        iago = self.example_user("iago")
        realm = cordelia.realm

        stream_name = "test_stream"
        self.subscribe(cordelia, stream_name)
        self.subscribe(hamlet, stream_name)
        self.subscribe(iago, stream_name)
        stream = get_stream(stream_name, realm)

        nobody_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.NOBODY, realm_for_sharding=realm, is_system_group=True
        )
        members_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MEMBERS, realm_for_sharding=realm, is_system_group=True
        )

        # Org-level Nobody, channel-level Members: members can use @topic.
        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            nobody_system_group,
            acting_user=None,
        )
        do_change_stream_group_based_setting(
            stream,
            "can_mention_many_users_group",
            members_system_group,
            acting_user=iago,
        )
        self.send_and_verify_topic_wildcard_mention_message("cordelia")

        # Channel-level Nobody: @topic blocked.
        do_change_stream_group_based_setting(
            stream,
            "can_mention_many_users_group",
            nobody_system_group,
            acting_user=iago,
        )
        self.send_and_verify_topic_wildcard_mention_message("cordelia", test_fails=True)
        # Small topics are always allowed.
        self.send_and_verify_topic_wildcard_mention_message("cordelia", topic_participant_count=10)

    def test_topic_wildcard_mentioned_flag(self) -> None:
        # For topic wildcard mentions, the 'topic_wildcard_mentioned' flag should be
        # set for all the user messages for topic participants, irrespective of
        # their notifications settings.
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        iago = self.example_user("iago")

        for user_profile in [cordelia, hamlet, iago]:
            self.subscribe(user_profile, "Denmark")

        #   user   | topic participant |  wildcard_mentions_notify setting
        # -------- | ----------------- | ----------------------------------
        # cordelia |        YES        |                True
        #  hamlet  |        YES        |                False
        #   iago   |        NO         |                True
        self.send_stream_message(cordelia, "Denmark", content="test", topic_name="topic-1")
        do_change_user_setting(cordelia, "wildcard_mentions_notify", True, acting_user=None)
        self.send_stream_message(hamlet, "Denmark", content="Hi @**topic**", topic_name="topic-1")
        message = most_recent_message(cordelia)
        self.assertTrue(
            UserMessage.objects.get(
                user_profile=cordelia, message=message
            ).flags.topic_wildcard_mentioned.is_set
        )

        self.send_stream_message(hamlet, "Denmark", content="test", topic_name="topic-2")
        do_change_user_setting(hamlet, "wildcard_mentions_notify", False, acting_user=None)
        self.send_stream_message(cordelia, "Denmark", content="Hi @**topic**", topic_name="topic-2")
        message = most_recent_message(hamlet)
        self.assertTrue(
            UserMessage.objects.get(
                user_profile=hamlet, message=message
            ).flags.topic_wildcard_mentioned.is_set
        )

        do_change_user_setting(iago, "wildcard_mentions_notify", True, acting_user=None)
        self.send_stream_message(hamlet, "Denmark", content="Hi @**topic**", topic_name="topic-3")
        message = most_recent_message(iago)
        self.assertFalse(
            UserMessage.objects.get(
                user_profile=iago, message=message
            ).flags.topic_wildcard_mentioned.is_set
        )

    def test_user_group_mentions_via_subgroup(self) -> None:
        user_profile = self.example_user("iago")
        self.subscribe(user_profile, "Denmark")
        my_group = check_add_user_group(
            user_profile.realm, "my_group", [user_profile], acting_user=user_profile
        )
        my_group_via_subgroup = check_add_user_group(
            user_profile.realm, "my_group_via_subgroup", [], acting_user=user_profile
        )
        add_subgroups_to_user_group(my_group_via_subgroup, [my_group], acting_user=None)

        self.send_stream_message(
            self.example_user("hamlet"), "Denmark", content="test @*my_group_via_subgroup* mention"
        )

        message = most_recent_message(user_profile)
        assert UserMessage.objects.get(
            user_profile=user_profile, message=message
        ).flags.mentioned.is_set

    def test_user_group_mention_restrictions(self) -> None:
        iago = self.example_user("iago")
        shiva = self.example_user("shiva")
        cordelia = self.example_user("cordelia")
        othello = self.example_user("othello")
        self.subscribe(iago, "test_stream")
        self.subscribe(shiva, "test_stream")
        self.subscribe(othello, "test_stream")
        self.subscribe(cordelia, "test_stream")

        leadership = check_add_user_group(
            othello.realm, "leadership", [othello], acting_user=othello
        )
        support = check_add_user_group(othello.realm, "support", [othello], acting_user=othello)

        moderators_system_group = NamedUserGroup.objects.get(
            realm_for_sharding=iago.realm, name=SystemGroups.MODERATORS, is_system_group=True
        )

        content = "Test mentioning user group @*leadership*"
        msg_id = self.send_stream_message(cordelia, "test_stream", content)
        result = self.api_get(cordelia, "/api/v1/messages/" + str(msg_id))
        self.assert_json_success(result)

        leadership.can_mention_group = moderators_system_group
        leadership.save()
        with self.assertRaisesRegex(
            JsonableError,
            f"You are not allowed to mention user group '{leadership.name}'.",
        ):
            self.send_stream_message(cordelia, "test_stream", content)

        # The restriction does not apply on silent mention.
        content = "Test mentioning user group @_*leadership*"
        msg_id = self.send_stream_message(cordelia, "test_stream", content)
        result = self.api_get(cordelia, "/api/v1/messages/" + str(msg_id))
        self.assert_json_success(result)

        content = "Test mentioning user group @*leadership*"
        msg_id = self.send_stream_message(shiva, "test_stream", content)
        result = self.api_get(shiva, "/api/v1/messages/" + str(msg_id))
        self.assert_json_success(result)

        msg_id = self.send_stream_message(iago, "test_stream", content)
        result = self.api_get(iago, "/api/v1/messages/" + str(msg_id))
        self.assert_json_success(result)

        test = check_add_user_group(shiva.realm, "test", [shiva], acting_user=shiva)
        add_subgroups_to_user_group(leadership, [test], acting_user=None)
        support.can_mention_group = leadership
        support.save()

        content = "Test mentioning user group @*support*"
        with self.assertRaisesRegex(
            JsonableError,
            f"You are not allowed to mention user group '{support.name}'.",
        ):
            self.send_stream_message(iago, "test_stream", content)

        msg_id = self.send_stream_message(othello, "test_stream", content)
        result = self.api_get(othello, "/api/v1/messages/" + str(msg_id))
        self.assert_json_success(result)

        msg_id = self.send_stream_message(shiva, "test_stream", content)
        result = self.api_get(shiva, "/api/v1/messages/" + str(msg_id))
        self.assert_json_success(result)

        content = "Test mentioning user group @*support* @*leadership*"
        with self.assertRaisesRegex(
            JsonableError,
            f"You are not allowed to mention user group '{support.name}'.",
        ):
            self.send_stream_message(iago, "test_stream", content)

        with self.assertRaisesRegex(
            JsonableError,
            f"You are not allowed to mention user group '{leadership.name}'.",
        ):
            self.send_stream_message(othello, "test_stream", content)

        msg_id = self.send_stream_message(shiva, "test_stream", content)
        result = self.api_get(shiva, "/api/v1/messages/" + str(msg_id))
        self.assert_json_success(result)

        # Test system bots.
        content = "Test mentioning user group @*support*"
        members_group = NamedUserGroup.objects.get(
            name=SystemGroups.MEMBERS, realm_for_sharding=iago.realm, is_system_group=True
        )
        support.can_mention_group = members_group
        support.save()

        internal_realm = get_realm(settings.SYSTEM_BOT_REALM)
        system_bot = get_system_bot(settings.EMAIL_GATEWAY_BOT, internal_realm.id)
        with self.assertRaisesRegex(
            JsonableError,
            f"You are not allowed to mention user group '{support.name}'.",
        ):
            self.send_stream_message(system_bot, "test_stream", content, recipient_realm=iago.realm)

        everyone_group = NamedUserGroup.objects.get(
            name=SystemGroups.EVERYONE, realm_for_sharding=iago.realm, is_system_group=True
        )
        support.can_mention_group = everyone_group
        support.save()

        msg_id = self.send_stream_message(
            system_bot, "test_stream", content, recipient_realm=iago.realm
        )
        result = self.api_get(shiva, "/api/v1/messages/" + str(msg_id))
        self.assert_json_success(result)

        # Test all the cases when can_mention_group is not a named user group.
        content = "Test mentioning user group @*leadership*"
        user_group = self.create_or_update_anonymous_group_for_setting(
            [othello], [moderators_system_group]
        )
        leadership.can_mention_group = user_group
        leadership.save()

        msg_id = self.send_stream_message(othello, "test_stream", content)
        result = self.api_get(cordelia, "/api/v1/messages/" + str(msg_id))
        self.assert_json_success(result)

        msg_id = self.send_stream_message(shiva, "test_stream", content)
        result = self.api_get(cordelia, "/api/v1/messages/" + str(msg_id))
        self.assert_json_success(result)

        msg_id = self.send_stream_message(iago, "test_stream", content)
        result = self.api_get(cordelia, "/api/v1/messages/" + str(msg_id))
        self.assert_json_success(result)

        with self.assertRaisesRegex(
            JsonableError,
            f"You are not allowed to mention user group '{leadership.name}'.",
        ):
            self.send_stream_message(cordelia, "test_stream", content)

        with self.assertRaisesRegex(
            JsonableError,
            f"You are not allowed to mention user group '{leadership.name}'.",
        ):
            self.send_stream_message(system_bot, "test_stream", content, recipient_realm=iago.realm)

        content = "Test mentioning user group @_*leadership*"
        msg_id = self.send_stream_message(shiva, "test_stream", content)
        result = self.api_get(cordelia, "/api/v1/messages/" + str(msg_id))
        self.assert_json_success(result)

        # Test mentioning system groups where can_mention_group is
        # set to "Nobody" group.
        self.assertEqual(
            moderators_system_group.can_mention_group.named_user_group.name, SystemGroups.NOBODY
        )
        content = "Test mentioning user group @*role:moderators*"

        with self.assertRaisesRegex(
            JsonableError,
            f"You are not allowed to mention user group '{moderators_system_group.name}'.",
        ):
            self.send_stream_message(iago, "test_stream", content)

        # silent mentioning system groups is allowed.
        content = "Test mentioning user group @_*role:moderators*"
        msg_id = self.send_stream_message(iago, "test_stream", content)
        result = self.api_get(cordelia, "/api/v1/messages/" + str(msg_id))
        self.assert_json_success(result)

    def test_stream_message_forging(self) -> None:
        user = self.mit_user("starnine")
        self.subscribe(user, "Verona")

        do_change_can_forge_sender(user, True)
        result = self.api_post(
            user,
            "/api/v1/messages",
            {
                "type": "channel",
                "to": orjson.dumps("Verona").decode(),
                "sender": self.mit_email("sipbtest"),
                "topic": "announcement",
                "content": "Everyone knows Iago rules",
                "forged": "true",
            },
            subdomain="zephyr",
        )
        self.assert_json_success(result)

        do_change_can_forge_sender(user, False)
        result = self.api_post(
            user,
            "/api/v1/messages",
            {
                "type": "channel",
                "to": orjson.dumps("Verona").decode(),
                "sender": self.mit_email("sipbtest"),
                "topic": "announcement",
                "content": "Everyone knows Iago rules",
                "forged": "true",
            },
            subdomain="zephyr",
        )
        self.assert_json_error(result, "User not authorized for this query")

    def test_message_to_stream(self) -> None:
        """
        If you send a message to a stream, everyone subscribed to the stream
        receives the messages.
        """
        self.assert_stream_message("Scotland")

    def test_non_ascii_stream_message(self) -> None:
        """
        Sending a stream message containing non-ASCII characters in the stream
        name, topic, or message body succeeds.
        """
        self.login("hamlet")

        # Subscribe everyone to a stream with non-ASCII characters.
        non_ascii_stream_name = "hümbüǵ"
        realm = get_realm("zulip")
        stream = self.make_stream(non_ascii_stream_name)
        for user_profile in UserProfile.objects.filter(is_active=True, is_bot=False, realm=realm)[
            0:3
        ]:
            self.subscribe(user_profile, stream.name)

        self.assert_stream_message(non_ascii_stream_name, topic_name="hümbüǵ", content="hümbüǵ")

    def test_get_raw_unread_data_for_group_direct_messages(self) -> None:
        users = [
            self.example_user("hamlet"),
            self.example_user("cordelia"),
            self.example_user("iago"),
            self.example_user("prospero"),
            self.example_user("othello"),
        ]

        message1_id = self.send_group_direct_message(users[0], users, "test content 1")
        message2_id = self.send_group_direct_message(users[0], users, "test content 2")

        msg_data = get_raw_unread_data(users[1])

        # both the messages are present in msg_data
        self.assertIn(message1_id, msg_data["huddle_dict"].keys())
        self.assertIn(message2_id, msg_data["huddle_dict"].keys())

        # only these two messages are present in msg_data
        self.assert_length(msg_data["huddle_dict"].keys(), 2)

        recent_conversations = get_recent_private_conversations(users[1])
        user_set = frozenset(user.id for user in users if user != users[1])
        self.assertEqual(recent_conversations[user_set], message2_id)

    def test_get_raw_unread_data_for_1_to_1_dms_using_group_direct_message(self) -> None:
        sender = self.example_user("hamlet")
        receiver = self.example_user("cordelia")

        message1_id = self.send_personal_message(sender, receiver, "test content 1")
        message2_id = self.send_personal_message(sender, receiver, "test content 2")

        msg_data = get_raw_unread_data(receiver)

        self.assert_length(msg_data["pm_dict"].keys(), 2)
        self.assert_length(msg_data["huddle_dict"].keys(), 0)

        self.assertIn(message1_id, msg_data["pm_dict"].keys())
        self.assertIn(message2_id, msg_data["pm_dict"].keys())

        recent_conversations = get_recent_private_conversations(receiver)
        self.assertEqual(recent_conversations[frozenset([sender.id])], message2_id)

    def test_stream_becomes_active_on_message_send(self) -> None:
        # Mark a stream as inactive
        stream = self.make_stream("inactive_stream")
        stream.is_recently_active = False
        stream.save(update_fields=["is_recently_active"])

        # Send a message to the stream
        sender = self.example_user("hamlet")
        self.subscribe(sender, stream.name)
        # One message send event and one stream property update event.
        with self.capture_send_event_calls(expected_num_events=2) as events:
            self.send_stream_message(sender, stream.name, skip_capture_on_commit_callbacks=True)

        has_stream_update_event = False
        for event in events:
            if event["event"]["type"] == "stream":
                stream_update_event = event["event"]
                has_stream_update_event = True
                self.assertEqual(stream_update_event["op"], "update")
                self.assertEqual(stream_update_event["property"], "is_recently_active")
                self.assertEqual(stream_update_event["value"], True)
        self.assertTrue(has_stream_update_event)

        # The stream should now be active
        stream.refresh_from_db()
        self.assertEqual(stream.is_recently_active, True)


class DoSendMessagesTest(ZulipTestCase):
    def test_events_for_several_messages(self) -> None:
        """
        Each event and cached message dict should have its own
        message's data, including the poll's widget submessage.

        Notification Bot is a cross-realm bot, so its channel messages
        are rendered with the channel's realm. Only the zulip realm has
        a linkifier matching "#1234", so topic links show which realm
        rendered each message.

        Hamlet is active and Othello idle, so only the DMs to Othello
        and the message mentioning him list an idle user. Othello is
        subscribed to Verona, but the poll doesn't notify him. Only
        Hamlet and Othello would be notified if idle, so only their
        presence is checked.
        """
        realm = get_realm("zulip")
        hamlet = self.example_user("hamlet")
        othello = self.example_user("othello")
        iago = self.example_user("iago")
        notification_bot = self.notification_bot(realm)
        verona = get_stream("Verona", realm)
        lear_stream = self.make_stream("Lear stream", realm=get_realm("lear"))
        do_add_linkifier(
            realm, "#(?P<id>[0-9]+)", "https://trac.example.com/ticket/{id}", acting_user=None
        )

        UserPresence.objects.all().delete()
        now = timezone_now()
        UserPresence.objects.create(
            user_profile=hamlet, realm=realm, last_active_time=now, last_connected_time=now
        )

        send_requests = [
            internal_prep_private_message(iago, hamlet, "Hello, Hamlet!"),
            internal_prep_private_message(notification_bot, othello, "Hello, Othello!"),
            internal_prep_private_message(notification_bot, othello, "Hello again, Othello!"),
            internal_prep_stream_message(
                notification_bot, verona, "#1234", "/poll Lunch?\nPizza\nTacos"
            ),
            internal_prep_stream_message(
                notification_bot, verona, "lunch", "@**Othello, the Moor of Venice**, lunch?"
            ),
            internal_prep_stream_message(notification_bot, lear_stream, "#1234", "Hello, Lear!"),
        ]
        with (
            self.assert_database_query_count(14),
            self.assert_memcached_count(11),
            self.capture_send_event_calls(expected_num_events=6) as events,
            mock.patch(
                "zerver.actions.message_send.filter_presence_idle_user_ids",
                wraps=filter_presence_idle_user_ids,
            ) as filter_presence_mock,
        ):
            do_send_messages(send_requests)

        topic_link = {"text": "#1234", "url": "https://trac.example.com/ticket/1234"}
        self.assertEqual(
            [event["event"]["message_dict"]["topic_links"] for event in events],
            [[], [], [], [topic_link], [], []],
        )
        self.assert_length(events[3]["event"]["message_dict"]["submessages"], 1)

        messages = [Message.objects.get(id=event["event"]["message"]) for event in events]
        for message in messages:
            self.assertEqual(
                cache_get(to_dict_cache_key_id(message.id)),
                MessageDict.messages_to_encoded_cache([message])[message.id],
            )
        for event, message in zip(events, messages, strict=True):
            self.assertEqual(event["event"]["message_dict"], MessageDict.wide_dict(message))

        self.assertEqual(
            [event["event"]["presence_idle_user_ids"] for event in events],
            [[], [othello.id], [othello.id], [], [othello.id], []],
        )
        filter_presence_mock.assert_called_once_with({hamlet.id, othello.id})


class PersonalMessageSendTest(ZulipTestCase):
    def test_personal_to_self(self) -> None:
        """
        If you send a personal to yourself using direct_message_group, only you see it.
        """
        user_profile = self.example_user("hamlet")

        direct_message_group = get_or_create_direct_message_group([user_profile.id])

        other_user_profiles = UserProfile.objects.filter(~Q(id=user_profile.id))
        old_messages = list(map(message_stream_count, other_user_profiles))

        self.login("hamlet")
        self.send_personal_message(user_profile, user_profile)

        new_messages = list(map(message_stream_count, other_user_profiles))
        self.assertEqual(old_messages, new_messages)

        self.assertEqual(
            most_recent_message(user_profile).recipient, direct_message_group.recipient
        )

    def assert_personal(
        self, sender: UserProfile, receiver: UserProfile, content: str = "testcontent"
    ) -> None:
        """
        Send a direct message from `sender_email` to `receiver_email` and check
        that only those two parties actually received the message.
        """
        sender_messages = message_stream_count(sender)
        receiver_messages = message_stream_count(receiver)

        other_user_profiles = UserProfile.objects.filter(~Q(id=sender.id) & ~Q(id=receiver.id))
        old_other_messages = list(map(message_stream_count, other_user_profiles))

        self.send_personal_message(sender, receiver, content)

        # Users outside the conversation don't get the message.
        new_other_messages = list(map(message_stream_count, other_user_profiles))
        self.assertEqual(old_other_messages, new_other_messages)

        # The personal message is in the streams of both the sender and receiver.
        self.assertEqual(message_stream_count(sender), sender_messages + 1)
        self.assertEqual(message_stream_count(receiver), receiver_messages + 1)

        recipient = get_or_create_direct_message_group([sender.id, receiver.id]).recipient

        self.assertEqual(most_recent_message(sender).recipient, recipient)
        self.assertEqual(most_recent_message(receiver).recipient, recipient)
        self.assertEqual(most_recent_message(sender).topic_name(), Message.DM_TOPIC)
        self.assertEqual(most_recent_message(receiver).topic_name(), Message.DM_TOPIC)

    def test_personal(self) -> None:
        """
        If you send a personal using direct_message_group, only you and the recipient see it.
        """
        sender = self.example_user("hamlet")
        receiver = self.example_user("othello")

        get_or_create_direct_message_group([sender.id, receiver.id])

        self.login("hamlet")
        self.assert_personal(
            sender=sender,
            receiver=receiver,
        )

    def test_personal_ratchets_to_existing_direct_message_group(self) -> None:
        """
        When a DM group already exists, it is used for the message.
        """
        sender = self.example_user("hamlet")
        receiver = self.example_user("othello")

        # Simulate a PREFER=True process having created the DM group
        direct_message_group = get_or_create_direct_message_group([sender.id, receiver.id])

        self.login("hamlet")
        self.send_personal_message(sender, receiver)

        message = most_recent_message(sender)
        self.assertEqual(message.recipient.type, Recipient.DIRECT_MESSAGE_GROUP)
        self.assertEqual(message.recipient_id, direct_message_group.recipient_id)

    def test_1_to_1_dm_without_existing_dm_group(self) -> None:
        """
        Sending a 1:1 DM creates a DirectMessageGroup if one doesn't exist.
        """
        sender = self.example_user("hamlet")
        receiver = self.example_user("othello")

        self.login("hamlet")
        self.assert_personal(
            sender=sender,
            receiver=receiver,
        )

        message = most_recent_message(sender)
        self.assertEqual(message.recipient.type, Recipient.DIRECT_MESSAGE_GROUP)

    def test_personal_message(self) -> None:
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        prospero = self.example_user("prospero")

        # A normal user sends a personal message.
        with self.assert_database_query_count(20):
            self.send_personal_message(hamlet, cordelia)

        # Give guests limited user access.
        self.set_up_db_for_testing_user_access()
        polonius = self.example_user("polonius")
        # Make prospero a guest user.
        self.set_user_role(prospero, UserProfile.ROLE_GUEST)

        # A guest with limited user access sends a personal message
        # to another accessible user.
        with self.assert_database_query_count(21):
            self.send_personal_message(polonius, hamlet)

        # A guest with limited user access sends a personal message
        # to themself.
        with self.assert_database_query_count(17):
            self.send_personal_message(polonius, polonius)

        # A guest with limited user access sends a personal message
        # to another accessible guest.
        with self.assert_database_query_count(17):
            self.send_personal_message(polonius, prospero)

    def test_group_direct_message(self) -> None:
        """
        When a guest with limited user access sends a group Direct Message
        to recipients with another guest included, we do extra checks resulting
        in extra queries as opposed to a normal user.
        This test tracks query count for these different cases.
        """
        # Give guests limited user access.
        self.set_up_db_for_testing_user_access()
        polonius = self.example_user("polonius")
        prospero = self.example_user("prospero")

        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        iago = self.example_user("iago")
        bot = self.create_test_bot("test2", cordelia, full_name="Test bot")

        # Make prospero a guest user.
        self.set_user_role(prospero, UserProfile.ROLE_GUEST)

        # Direct message group recipients including a guest (prospero).
        recipients = [cordelia, hamlet, bot, prospero]

        # A normal user sends the first message
        # to a new DirectMessageGroup.
        with self.assert_database_query_count(24):
            self.send_group_direct_message(iago, recipients)

        # A normal user sends a message
        # to an existing DirectMessageGroup.
        with self.assert_database_query_count(16):
            self.send_group_direct_message(iago, recipients)

        # Subscribe polonius to Verona to make the recipients
        # below accessible for polonius.
        self.subscribe(polonius, "Verona")

        # polonius and prospero have already exchanged 1:1 DM
        # via set_up_db_for_testing_user_access;
        # it's very common for a message recipients
        # to have 1:1 DM partners.

        # A guest with limited user access sends the first message
        # to a new DirectMessageGroup.
        with self.assert_database_query_count(26):
            self.send_group_direct_message(polonius, recipients)

        # A guest with limited user access sends a message
        # to an existing DirectMessageGroup.
        with self.assert_database_query_count(18):
            self.send_group_direct_message(polonius, recipients)

    def test_direct_message_initiator_group_setting(self) -> None:
        """
        Tests that direct_message_initiator_group_setting works correctly.
        """
        user_profile = self.example_user("hamlet")
        polonius = self.example_user("polonius")
        admin = self.example_user("iago")
        cordelia = self.example_user("cordelia")
        realm = user_profile.realm
        direct_message_group_1 = [user_profile, admin, polonius]
        direct_message_group_2 = [user_profile, admin, polonius, cordelia]
        administrators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.ADMINISTRATORS, realm_for_sharding=realm, is_system_group=True
        )
        self.login_user(user_profile)
        self.send_personal_message(user_profile, polonius)
        do_change_realm_permission_group_setting(
            realm,
            "direct_message_initiator_group",
            administrators_system_group,
            acting_user=None,
        )

        # We can send to Polonius because we'd previously messaged him.
        self.send_personal_message(user_profile, polonius)
        # Tests if we can send messages to self irrespective of the value of the setting.
        self.send_personal_message(user_profile, user_profile)

        # We cannot send to users with whom we does not have any direct message conversation.
        with self.assertRaises(DirectMessageInitiationError) as direct_message_initiation_error:
            self.send_personal_message(user_profile, cordelia)
        self.assertEqual(
            str(direct_message_initiation_error.exception),
            "You do not have permission to initiate direct message conversations.",
        )
        with self.assertRaises(DirectMessageInitiationError):
            self.send_personal_message(user_profile, admin)

        # Have the administrator send a message, and verify that allows the user to reply.
        self.send_personal_message(admin, user_profile)
        with self.assert_database_query_count(14):
            self.send_personal_message(user_profile, admin)

        # Tests that user cannot initiate direct message thread in groups.
        with self.assertRaises(DirectMessageInitiationError):
            self.send_group_direct_message(user_profile, direct_message_group_1)

        # Have the administrator send a message to the direct message group, and verify
        # that allows the user to reply.
        self.send_group_direct_message(admin, direct_message_group_1)
        with self.assert_database_query_count(15):
            self.send_group_direct_message(user_profile, direct_message_group_1)

        # We cannot sent to `direct_message_group_2` as no message has been sent to this group yet.
        with self.assertRaises(DirectMessageInitiationError):
            self.send_group_direct_message(user_profile, direct_message_group_2)

        bot_profile = self.create_test_bot("testbot", user_profile)
        notification_bot = get_system_bot("notification-bot@zulip.com", user_profile.realm_id)
        # Tests if messages to and from bots are allowed irrespective of the value of the setting.
        self.send_personal_message(user_profile, notification_bot)
        self.send_personal_message(user_profile, bot_profile)
        self.send_personal_message(bot_profile, user_profile)

        # Tests if the permission works when the setting is set to a combination of
        # groups and users.
        user_group = self.create_or_update_anonymous_group_for_setting(
            [user_profile],
            [administrators_system_group],
        )
        do_change_realm_permission_group_setting(
            realm,
            "direct_message_initiator_group",
            user_group,
            acting_user=None,
        )
        with self.assert_database_query_count(14):
            self.send_personal_message(user_profile, cordelia)

        # Test that query count decreases if setting is set to a system group.
        members_group = NamedUserGroup.objects.get(
            name=SystemGroups.MEMBERS, realm_for_sharding=realm, is_system_group=True
        )
        do_change_realm_permission_group_setting(
            realm,
            "direct_message_initiator_group",
            members_group,
            acting_user=None,
        )
        othello = self.example_user("othello")
        with self.assert_database_query_count(19):
            self.send_personal_message(user_profile, othello)

    def test_direct_message_permission_group_setting(self) -> None:
        """
        Tests that direct_message_permission_group_setting works correctly.
        """
        user_profile = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        polonius = self.example_user("polonius")
        admin = self.example_user("iago")
        realm = user_profile.realm
        direct_message_group = [user_profile, cordelia, admin]
        direct_message_group_without_admin = [user_profile, cordelia, polonius]
        administrators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.ADMINISTRATORS, realm_for_sharding=realm, is_system_group=True
        )
        nobody_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.NOBODY, realm_for_sharding=realm, is_system_group=True
        )
        self.login_user(user_profile)
        do_change_realm_permission_group_setting(
            realm,
            "direct_message_permission_group",
            administrators_system_group,
            acting_user=None,
        )
        # Tests if the user is allowed to send to administrators.
        with self.assert_database_query_count(20):
            self.send_personal_message(user_profile, admin)
        self.send_personal_message(admin, user_profile)
        # Tests if we can send messages to self irrespective of the value of the setting.
        self.send_personal_message(user_profile, user_profile)

        # We cannot send direct messages unless one of the recipient is in the
        # `direct_message_permission_group` (in this case, the
        # `administrators_system_group`).
        with self.assertRaises(DirectMessagePermissionError) as direct_message_permission_error:
            self.send_personal_message(user_profile, cordelia)
        self.assertEqual(
            str(direct_message_permission_error.exception),
            "This conversation does not include any users who can authorize it.",
        )

        # We can send to this direct message group as it has administrator as one of the
        # recipient.
        with self.assert_database_query_count(20):
            self.send_group_direct_message(user_profile, direct_message_group)
        self.send_group_direct_message(admin, direct_message_group)

        # But this one does not have an administrator. So, it should throw an error.
        with self.assertRaises(DirectMessagePermissionError):
            self.send_group_direct_message(user_profile, direct_message_group_without_admin)

        bot_profile = self.create_test_bot("testbot", user_profile)
        notification_bot = get_system_bot("notification-bot@zulip.com", user_profile.realm_id)
        # Tests if messages to and from bots are allowed irrespective of the value of the setting.
        self.send_personal_message(user_profile, notification_bot)
        self.send_personal_message(user_profile, bot_profile)
        self.send_personal_message(bot_profile, user_profile)

        # Tests if the permission works when the setting is set to a combination of
        # groups and users.
        user_group = self.create_or_update_anonymous_group_for_setting(
            [user_profile],
            [administrators_system_group],
        )
        do_change_realm_permission_group_setting(
            realm,
            "direct_message_permission_group",
            user_group,
            acting_user=None,
        )
        cordelia.refresh_from_db()

        with self.assertRaises(DirectMessagePermissionError):
            self.send_personal_message(cordelia, polonius)

        with self.assert_database_query_count(14):
            self.send_personal_message(user_profile, cordelia)

        # Test that query count decreases if setting is set to a system group.
        members_group = NamedUserGroup.objects.get(
            name=SystemGroups.MEMBERS, realm_for_sharding=realm, is_system_group=True
        )
        do_change_realm_permission_group_setting(
            realm,
            "direct_message_permission_group",
            members_group,
            acting_user=None,
        )
        with self.assert_database_query_count(13):
            self.send_personal_message(user_profile, cordelia)

        do_change_realm_permission_group_setting(
            realm,
            "direct_message_permission_group",
            nobody_system_group,
            acting_user=None,
        )
        with self.assertRaises(DirectMessagePermissionError) as direct_message_permission_error:
            self.send_personal_message(user_profile, cordelia)
        self.assertEqual(
            str(direct_message_permission_error.exception),
            "Direct messages are disabled in this organization.",
        )

    def test_non_ascii_personal(self) -> None:
        """
        Sending a direct message containing non-ASCII characters succeeds.
        """
        self.login("hamlet")
        self.assert_personal(
            sender=self.example_user("hamlet"),
            receiver=self.example_user("othello"),
            content="hümbüǵ",
        )


class ExtractTest(ZulipTestCase):
    def test_extract_stream_indicator(self) -> None:
        self.assertEqual(
            extract_stream_indicator("development"),
            "development",
        )
        self.assertEqual(
            extract_stream_indicator("commas,are,fine"),
            "commas,are,fine",
        )
        self.assertEqual(
            extract_stream_indicator('"Who hasn\'t done this?"'),
            "Who hasn't done this?",
        )
        self.assertEqual(
            extract_stream_indicator("999"),
            999,
        )

        # For legacy reasons it's plausible that users will
        # put a single stream into an array and then encode it
        # as JSON.  We can probably eliminate this support
        # by mid 2020 at the latest.
        self.assertEqual(
            extract_stream_indicator('["social"]'),
            "social",
        )

        self.assertEqual(
            extract_stream_indicator("[123]"),
            123,
        )

        with self.assertRaisesRegex(JsonableError, "Invalid data type for channel"):
            extract_stream_indicator("{}")

        with self.assertRaisesRegex(JsonableError, "Invalid data type for channel"):
            extract_stream_indicator("[{}]")

        with self.assertRaisesRegex(JsonableError, "Expected exactly one channel"):
            extract_stream_indicator('[1,2,"general"]')

    def test_extract_private_recipients_emails(self) -> None:
        # JSON list w/dups, empties, and trailing whitespace
        s = orjson.dumps([" alice@zulip.com ", " bob@zulip.com ", "   ", "bob@zulip.com"]).decode()
        # sorted() gets confused by extract_private_recipients' return type
        # For testing, ignorance here is better than manual casting
        result = sorted(extract_private_recipients(s))
        self.assertEqual(result, ["alice@zulip.com", "bob@zulip.com"])

        # simple string with one name
        s = "alice@zulip.com    "
        self.assertEqual(extract_private_recipients(s), ["alice@zulip.com"])

        # JSON-encoded string
        s = '"alice@zulip.com"'
        self.assertEqual(extract_private_recipients(s), ["alice@zulip.com"])

        # bare comma-delimited string
        s = "bob@zulip.com, alice@zulip.com"
        result = sorted(extract_private_recipients(s))
        self.assertEqual(result, ["alice@zulip.com", "bob@zulip.com"])

        # JSON-encoded, comma-delimited string
        s = '"bob@zulip.com,alice@zulip.com"'
        result = sorted(extract_private_recipients(s))
        self.assertEqual(result, ["alice@zulip.com", "bob@zulip.com"])

        # Invalid data
        s = orjson.dumps(dict(color="red")).decode()
        with self.assertRaisesRegex(JsonableError, "Invalid data type for recipients"):
            extract_private_recipients(s)

        s = orjson.dumps([{}]).decode()
        with self.assertRaisesRegex(JsonableError, "Invalid data type for recipients"):
            extract_private_recipients(s)

        # Empty list
        self.assertEqual(extract_private_recipients("[]"), [])

        # Heterogeneous lists are not supported
        mixed = orjson.dumps(["eeshan@example.com", 3, 4]).decode()
        with self.assertRaisesRegex(
            JsonableError, "Recipient lists may contain emails or user IDs, but not both."
        ):
            extract_private_recipients(mixed)

    def test_extract_recipient_ids(self) -> None:
        # JSON list w/dups
        s = orjson.dumps([3, 3, 12]).decode()
        result = sorted(extract_private_recipients(s))
        self.assertEqual(result, [3, 12])

        # Invalid data
        ids = orjson.dumps(dict(recipient=12)).decode()
        with self.assertRaisesRegex(JsonableError, "Invalid data type for recipients"):
            extract_private_recipients(ids)

        # Heterogeneous lists are not supported
        mixed = orjson.dumps([3, 4, "eeshan@example.com"]).decode()
        with self.assertRaisesRegex(
            JsonableError, "Recipient lists may contain emails or user IDs, but not both."
        ):
            extract_private_recipients(mixed)


class InternalPrepTest(ZulipTestCase):
    def test_returns_for_internal_sends(self) -> None:
        # For our internal_send_* functions we return
        # if the prep stages fail.  This is mostly defensive
        # code, since we are generally creating the messages
        # ourselves, but we want to make sure that the functions
        # won't actually explode if we give them bad content.
        bad_content = ""
        realm = get_realm("zulip")
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        othello = self.example_user("othello")
        stream = get_stream("Verona", realm)

        with self.assertLogs(level="ERROR") as m:
            internal_send_private_message(
                sender=cordelia,
                recipient_user=hamlet,
                content=bad_content,
            )

        self.assertEqual(
            m.output[0].split("\n")[0],
            "ERROR:root:Error queueing internal message by {}: {}".format(
                "cordelia@zulip.com", "Message must not be empty"
            ),
        )

        with self.assertLogs(level="ERROR") as m:
            internal_send_group_direct_message(
                realm=realm,
                sender=cordelia,
                emails=[hamlet.email, othello.email],
                content=bad_content,
            )

        self.assertEqual(
            m.output[0].split("\n")[0],
            "ERROR:root:Error queueing internal message by {}: {}".format(
                "cordelia@zulip.com", "Message must not be empty"
            ),
        )

        with self.assertLogs(level="ERROR") as m:
            internal_send_stream_message(
                sender=cordelia,
                topic_name="whatever",
                content=bad_content,
                stream=stream,
            )

        self.assertEqual(
            m.output[0].split("\n")[0],
            "ERROR:root:Error queueing internal message by {}: {}".format(
                "cordelia@zulip.com", "Message must not be empty"
            ),
        )

        with self.assertLogs(level="ERROR") as m:
            internal_send_stream_message_by_name(
                realm=realm,
                sender=cordelia,
                stream_name=stream.name,
                topic_name="whatever",
                content=bad_content,
            )

        self.assertEqual(
            m.output[0].split("\n")[0],
            "ERROR:root:Error queueing internal message by {}: {}".format(
                "cordelia@zulip.com", "Message must not be empty"
            ),
        )

    def test_error_handling(self) -> None:
        sender = self.example_user("cordelia")
        recipient_user = self.example_user("hamlet")
        MAX_MESSAGE_LENGTH = settings.MAX_MESSAGE_LENGTH
        content = "x" * (MAX_MESSAGE_LENGTH + 10)

        result = internal_prep_private_message(
            sender=sender, recipient_user=recipient_user, content=content
        )
        assert result is not None
        message = result.message
        self.assertIn("message truncated", message.content)

        # Simulate sending a message to somebody not in the
        # realm of the sender.
        recipient_user = self.mit_user("starnine")
        with self.assertLogs(level="ERROR") as m:
            result = internal_prep_private_message(
                sender=sender, recipient_user=recipient_user, content=content
            )

        self.assertEqual(
            m.output[0].split("\n")[0],
            "ERROR:root:Error queueing internal message by {}: {}".format(
                "cordelia@zulip.com",
                "You can't send direct messages outside of your organization.",
            ),
        )

    def test_ensure_stream_gets_called(self) -> None:
        realm = get_realm("zulip")
        sender = self.example_user("cordelia")
        stream_name = "test_stream"
        topic_name = "whatever"
        content = "hello"

        internal_prep_stream_message_by_name(
            realm=realm,
            sender=sender,
            stream_name=stream_name,
            topic_name=topic_name,
            content=content,
        )

        # This would throw an error if the stream
        # wasn't automatically created.
        Stream.objects.get(name=stream_name, realm_id=realm.id)

    def test_direct_message_to_self_and_bot_in_dm_disabled_org(self) -> None:
        """
        Test that a user can send a direct message to themselves and to a bot in a DM disabled organization
        """
        sender = self.example_user("hamlet")
        nobody_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.NOBODY, realm_for_sharding=sender.realm, is_system_group=True
        )
        do_change_realm_permission_group_setting(
            sender.realm,
            "direct_message_permission_group",
            nobody_system_group,
            acting_user=None,
        )
        sender.realm.save()

        #  Create a non-bot user
        recipient_user = self.example_user("othello")
        recipient_user.realm = sender.realm

        # Create a new bot user
        bot = do_create_user(
            email="test-bot@zulip.com",
            password="",
            realm=sender.realm,
            full_name="Test Bot",
            bot_type=UserProfile.DEFAULT_BOT,
            bot_owner=sender,
            acting_user=None,
        )

        # Test sending a message to self
        result = self.api_post(
            sender,
            "/api/v1/messages",
            {
                "type": "private",
                "to": orjson.dumps([sender.id]).decode(),
                "content": "Test message to self",
            },
        )
        self.assert_json_success(result)

        msg = self.get_last_message()
        expected = "Test message to self"
        self.assertEqual(msg.content, expected)

        # Test sending a message to non-bot user
        result = self.api_post(
            sender,
            "/api/v1/messages",
            {
                "type": "private",
                "to": orjson.dumps([recipient_user.id]).decode(),
                "content": "Test message",
            },
        )
        self.assert_json_error(result, "Direct messages are disabled in this organization.")

        # Test sending a message to the bot
        result = self.api_post(
            sender,
            "/api/v1/messages",
            {
                "type": "private",
                "to": orjson.dumps([bot.id]).decode(),
                "content": "Test message to bot",
            },
        )
        self.assert_json_success(result)

        msg = self.get_last_message()
        expected = "Test message to bot"
        self.assertEqual(msg.content, expected)

    def test_internal_prep_private_messages_notification_data(self) -> None:
        """
        Messages prepared together should get the same recipient and
        the same data about which users to notify as messages prepared
        one at a time, whether they mention the acting user, a bot, or
        nobody.
        """
        realm = get_realm("zulip")
        notification_bot = self.notification_bot(realm)
        iago = self.example_user("iago")
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        othello = self.example_user("othello")
        outgoing_webhook_bot = self.example_user("outgoing_webhook_bot")
        default_bot = self.example_user("default_bot")

        hamlet.long_term_idle = True
        hamlet.save(update_fields=["long_term_idle"])
        do_change_user_setting(
            cordelia, "enable_offline_push_notifications", False, acting_user=None
        )
        do_change_user_setting(
            cordelia, "enable_offline_email_notifications", False, acting_user=None
        )
        do_change_user_setting(
            cordelia, "enable_online_push_notifications", False, acting_user=None
        )
        self.register_push_device_token(othello.id)

        recipient_users_and_contents = [
            (hamlet, f"@_**Iago|{iago.id}** subscribed you to #**Verona**."),
            (cordelia, f"@_**Iago|{iago.id}** subscribed you to #**Verona**."),
            # The bot isn't one of the messages' users or the acting user, so
            # preparing this message makes its own query. Unlike a human's, a
            # bot's row is used even when it isn't a recipient.
            (othello, f"@**Outgoing Webhook|{outgoing_webhook_bot.id}** can help."),
            (default_bot, "Hello, bot!"),
        ]
        batch_send_requests = internal_prep_private_messages(
            realm, notification_bot, recipient_users_and_contents, acting_user=iago
        )
        single_send_requests = [
            internal_prep_private_message(
                notification_bot, recipient_user, content, acting_user=iago
            )
            for recipient_user, content in recipient_users_and_contents
        ]

        for batch_send_request, single_send_request in zip(
            batch_send_requests, single_send_requests, strict=True
        ):
            assert batch_send_request is not None
            assert single_send_request is not None
            for field in [
                "active_user_ids",
                "online_push_user_ids",
                "dm_mention_push_disabled_user_ids",
                "dm_mention_email_disabled_user_ids",
                "um_eligible_user_ids",
                "long_term_idle_user_ids",
                "default_bot_user_ids",
                "message_triggered_bot_tuples",
                "all_bot_user_ids",
                "push_device_registered_user_ids",
            ]:
                self.assertEqual(
                    getattr(batch_send_request, field), getattr(single_send_request, field), field
                )
            self.assertEqual(
                batch_send_request.message.recipient_id, single_send_request.message.recipient_id
            )

        [hamlet_request, cordelia_request, othello_request, bot_request] = batch_send_requests
        assert hamlet_request is not None
        assert cordelia_request is not None
        assert othello_request is not None
        assert bot_request is not None
        self.assertEqual(hamlet_request.long_term_idle_user_ids, {hamlet.id})
        self.assertEqual(cordelia_request.dm_mention_push_disabled_user_ids, {cordelia.id})
        self.assertEqual(cordelia_request.dm_mention_email_disabled_user_ids, {cordelia.id})
        self.assertEqual(cordelia_request.online_push_user_ids, {notification_bot.id})
        self.assertEqual(othello_request.online_push_user_ids, {notification_bot.id, othello.id})
        self.assertEqual(othello_request.push_device_registered_user_ids, {othello.id})
        self.assertEqual(othello_request.active_user_ids, {notification_bot.id, othello.id})
        self.assertEqual(
            othello_request.message_triggered_bot_tuples,
            [(outgoing_webhook_bot.id, UserProfile.OUTGOING_WEBHOOK_BOT)],
        )
        self.assertEqual(bot_request.all_bot_user_ids, {notification_bot.id, default_bot.id})

    def test_internal_prep_private_messages_with_deactivated_user(self) -> None:
        """
        A deactivated user in the batch shouldn't get a message or a DM
        conversation, and the other users should still get theirs. That
        includes a mirror dummy user, whose DM conversation still gets
        the message while the user is inactive.
        """
        realm = get_realm("zulip")
        notification_bot = self.notification_bot(realm)
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        do_deactivate_user(cordelia, acting_user=None)
        mirror_dummy = self.example_user("othello")
        do_deactivate_user(mirror_dummy, acting_user=None)
        mirror_dummy.is_mirror_dummy = True
        mirror_dummy.save(update_fields=["is_mirror_dummy"])

        with self.assertLogs(level="ERROR") as error_log:
            send_requests = internal_prep_private_messages(
                realm,
                notification_bot,
                [
                    (cordelia, "Hello, Cordelia!"),
                    (hamlet, "Hello, Hamlet!"),
                    (mirror_dummy, "Hello, Othello!"),
                ],
            )
        self.assert_length(error_log.output, 1)
        self.assertIn("is no longer using Zulip.", error_log.output[0])
        self.assertIsNone(send_requests[0])
        do_send_messages(send_requests)

        self.assertEqual(most_recent_message(hamlet).content, "Hello, Hamlet!")
        mirror_dummy_group = get_direct_message_group([notification_bot.id, mirror_dummy.id])
        assert mirror_dummy_group is not None
        self.assertEqual(
            Message.objects.filter(
                realm_id=mirror_dummy.realm_id, recipient=mirror_dummy_group.recipient
            )
            .latest("id")
            .content,
            "Hello, Othello!",
        )
        self.assertIsNone(get_direct_message_group([notification_bot.id, cordelia.id]))

    def test_internal_prep_private_messages_with_concurrently_created_group(self) -> None:
        """
        If another request creates a DM conversation after
        internal_prep_private_messages looks for it, the message should
        go to that conversation, which shouldn't be set up again.
        """
        realm = get_realm("zulip")
        notification_bot = self.notification_bot(realm)
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        concurrent_group = get_or_create_direct_message_group([notification_bot.id, hamlet.id])

        real_filter = DirectMessageGroup.objects.filter
        filter_calls = 0

        # The first filter call is the lookup of existing groups, and
        # the second fetches the groups after inserting them.
        def filter_before_concurrent_creation(**kwargs: object) -> QuerySet[DirectMessageGroup]:
            nonlocal filter_calls
            filter_calls += 1
            if filter_calls == 1:
                return real_filter(**kwargs).exclude(id=concurrent_group.id)
            return real_filter(**kwargs)

        with mock.patch.object(
            DirectMessageGroup.objects, "filter", side_effect=filter_before_concurrent_creation
        ):
            send_requests = internal_prep_private_messages(
                realm,
                notification_bot,
                [(hamlet, "Hello, Hamlet!"), (cordelia, "Hello, Cordelia!")],
            )
        self.assertEqual(filter_calls, 2)
        do_send_messages(send_requests)

        for user, content in [(hamlet, "Hello, Hamlet!"), (cordelia, "Hello, Cordelia!")]:
            message = most_recent_message(user)
            self.assertEqual(message.content, content)
            self.assertEqual(
                set(
                    Subscription.objects.filter(recipient_id=message.recipient_id).values_list(
                        "user_profile_id", flat=True
                    )
                ),
                {notification_bot.id, user.id},
            )
        self.assertEqual(most_recent_message(hamlet).recipient_id, concurrent_group.recipient_id)


class TestCrossRealmPMs(ZulipTestCase):
    def make_realm(self, domain: str) -> Realm:
        realm = do_create_realm(
            string_id=domain, name=domain, org_type=Realm.ORG_TYPES["business"]["id"]
        )
        do_set_realm_property(realm, "invite_required", False, acting_user=None)
        RealmDomain.objects.create(realm=realm, domain=domain)
        return realm

    def create_user(self, email: str) -> UserProfile:
        subdomain = Address(addr_spec=email).domain
        self.register(email, "test", subdomain=subdomain)
        # self.register has the side-effect of ending up with a logged in session
        # for the new user. We don't want that in these tests.
        self.logout()

        return get_user_by_delivery_email(email, get_realm(subdomain))

    @override_settings(
        CROSS_REALM_BOT_EMAILS=[
            "notification-bot@zulip.com",
            "welcome-bot@zulip.com",
            "support@3.example.com",
        ]
    )
    def test_realm_scenarios(self) -> None:
        self.make_realm("1.example.com")
        self.make_realm("2.example.com")
        self.make_realm("3.example.com")

        def assert_message_received(to_user: UserProfile, from_user: UserProfile) -> None:
            messages = get_user_messages(to_user)
            self.assertEqual(messages[-1].sender.id, from_user.id)

        def assert_invalid_user() -> Any:
            return self.assertRaisesRegex(JsonableError, "Invalid user ID ")

        user1_email = "user1@1.example.com"
        user1a_email = "user1a@1.example.com"
        user2_email = "user2@2.example.com"
        user3_email = "user3@3.example.com"
        notification_bot_email = "notification-bot@zulip.com"
        support_email = "support@3.example.com"  # note: not zulip.com

        user1 = self.create_user(user1_email)
        user1a = self.create_user(user1a_email)
        user2 = self.create_user(user2_email)
        user3 = self.create_user(user3_email)

        internal_realm = get_realm(settings.SYSTEM_BOT_REALM)
        notification_bot = get_system_bot(notification_bot_email, internal_realm.id)
        with self.settings(
            CROSS_REALM_BOT_EMAILS=["notification-bot@zulip.com", "welcome-bot@zulip.com"]
        ):
            # HACK: We should probably be creating this "bot" user another
            # way, but since you can't register a user with a
            # cross-realm email, we need to hide this for now.
            support_bot = self.create_user(support_email)

        # Users can send a direct message to themselves.
        self.send_personal_message(user1, user1)
        assert_message_received(user1, user1)

        # Users on the same realm can send direct messages to each other.
        self.send_personal_message(user1, user1a)
        assert_message_received(user1a, user1)

        # Cross-realm bots in the zulip.com realm can send a direct message
        # in any realm.
        # (They need lower level APIs to do this.)
        internal_send_private_message(
            sender=notification_bot,
            recipient_user=user2,
            content="bla",
        )
        assert_message_received(user2, notification_bot)

        # All users can send a direct message to cross-realm bots in the
        # zulip.com realm.
        self.send_personal_message(user1, notification_bot)
        assert_message_received(notification_bot, user1)
        # Verify that internal_send_private_message can also successfully
        # be used.
        internal_send_private_message(
            sender=user2,
            recipient_user=notification_bot,
            content="blabla",
        )
        assert_message_received(notification_bot, user2)
        # Users can send a direct message to cross-realm bots on non-zulip
        # realms.
        # (The support bot represents some theoretical bot that we may
        # create in the future that does not have zulip.com as its realm.)
        self.send_personal_message(user1, support_bot)
        assert_message_received(support_bot, user1)

        # Allow sending direct messages to two different cross-realm bots
        # simultaneously.
        # (We don't particularly need this feature, but since users can
        # already individually send direct messages to cross-realm bots,
        # we shouldn't prevent them from sending multiple bots at once.
        # We may revisit this if it's a nuisance for direct message
        # groups.)
        self.send_group_direct_message(user1, [notification_bot, support_bot])
        assert_message_received(notification_bot, user1)
        assert_message_received(support_bot, user1)

        # Prevent old loophole where I could send direct messages to other
        # users as long as I copied a cross-realm bot from the same realm.
        with assert_invalid_user():
            self.send_group_direct_message(user1, [user3, support_bot])

        # Users on three different realms can't send direct messages to
        # each other, even if one of the users is a cross-realm bot.
        with assert_invalid_user():
            self.send_group_direct_message(user1, [user2, notification_bot])

        with assert_invalid_user():
            self.send_group_direct_message(notification_bot, [user1, user2])

        # Users on the different realms cannot send direct messages to
        # each other.
        with assert_invalid_user():
            self.send_personal_message(user1, user2)

        # Users on non-zulip realms can't send direct messages to
        # "ordinary" Zulip users.
        with assert_invalid_user():
            self.send_personal_message(user1, self.example_user("hamlet"))

        # Users on three different realms cannot send direct messages
        # to each other.
        with assert_invalid_user():
            self.send_group_direct_message(user1, [user2, user3])


class TestAddressee(ZulipTestCase):
    def test_addressee_for_user_ids(self) -> None:
        realm = get_realm("zulip")
        user_ids = [
            self.example_user("cordelia").id,
            self.example_user("hamlet").id,
            self.example_user("othello").id,
        ]

        result = Addressee.for_user_ids(user_ids=user_ids, realm=realm)
        user_profiles = result.user_profiles()
        result_user_ids = [user_profiles[0].id, user_profiles[1].id, user_profiles[2].id]

        self.assertEqual(set(result_user_ids), set(user_ids))

    def test_addressee_for_user_ids_nonexistent_id(self) -> None:
        def assert_invalid_user_id() -> Any:
            return self.assertRaisesRegex(JsonableError, "Invalid user ID ")

        with assert_invalid_user_id():
            Addressee.for_user_ids(user_ids=[779], realm=get_realm("zulip"))

    def test_addressee_legacy_build_for_user_ids(self) -> None:
        realm = get_realm("zulip")
        self.login("hamlet")
        user_ids = [self.example_user("cordelia").id, self.example_user("othello").id]

        result = Addressee.legacy_build(
            sender=self.example_user("hamlet"),
            recipient_type_name="private",
            message_to=user_ids,
            topic_name="random_topic",
            realm=realm,
        )
        user_profiles = result.user_profiles()
        result_user_ids = [user_profiles[0].id, user_profiles[1].id]

        self.assertEqual(set(result_user_ids), set(user_ids))

    def test_addressee_legacy_build_for_stream_id(self) -> None:
        realm = get_realm("zulip")
        self.login("iago")
        sender = self.example_user("iago")
        self.subscribe(sender, "Denmark")
        stream = get_stream("Denmark", realm)

        result = Addressee.legacy_build(
            sender=sender,
            recipient_type_name="stream",
            message_to=[stream.id],
            topic_name="random_topic",
            realm=realm,
        )

        stream_id = result.stream_id()
        self.assertEqual(stream.id, stream_id)


class CheckMessageTest(ZulipTestCase):
    def test_basic_check_message_call(self) -> None:
        sender = self.example_user("othello")
        client = make_client(name="test suite")
        stream_name = "España y Francia"
        self.make_stream(stream_name)
        topic_name = "issue"
        message_content = "whatever"
        addressee = Addressee.for_stream_name(stream_name, topic_name)
        ret = check_message(sender, client, addressee, message_content)
        self.assertEqual(ret.message.sender.id, sender.id)

    def test_check_message_normal_user_cant_send_to_stream_in_another_realm(self) -> None:
        mit_user = self.mit_user("sipbtest")

        client = make_client(name="test suite")
        stream = get_stream("Denmark", get_realm("zulip"))
        topic_name = "issue"
        message_content = "whatever"
        addressee = Addressee.for_stream(stream, topic_name)

        with self.assertRaisesRegex(JsonableError, "User not authorized for this query"):
            check_message(
                mit_user,
                client,
                addressee,
                message_content,
            )

    def test_check_message_cant_forge_message_as_other_realm_user(self) -> None:
        """
        Verifies that the .can_forge_sender permission doesn't allow
        forging another realm's user as sender of a message to a stream
        in the forwarder's realm.
        """
        forwarder_user_profile = self.example_user("othello")
        do_change_can_forge_sender(forwarder_user_profile, True)

        mit_user = self.mit_user("sipbtest")
        internal_realm = get_realm("zulipinternal")
        notification_bot = self.notification_bot(internal_realm)

        client = make_client(name="test suite")
        stream = get_stream("Denmark", forwarder_user_profile.realm)
        topic_name = "issue"
        message_content = "whatever"
        addressee = Addressee.for_stream(stream, topic_name)

        with self.assertRaisesRegex(JsonableError, "User not authorized for this query"):
            check_message(
                mit_user,
                client,
                addressee,
                message_content,
                forged=True,
                forwarder_user_profile=forwarder_user_profile,
            )
        with self.assertRaisesRegex(JsonableError, "User not authorized for this query"):
            check_message(
                notification_bot,
                client,
                addressee,
                message_content,
                forged=True,
                forwarder_user_profile=forwarder_user_profile,
            )

    def test_check_message_cant_forge_message_to_stream_in_different_realm(self) -> None:
        """
        Verifies that the .can_forge_sender permission doesn't allow
        forging another realm's user as sender of a message to a stream
        in the forged user's realm..
        """
        forwarder_user_profile = self.example_user("othello")
        do_change_can_forge_sender(forwarder_user_profile, True)

        mit_user = self.mit_user("sipbtest")
        internal_realm = get_realm("zulipinternal")
        notification_bot = self.notification_bot(internal_realm)

        client = make_client(name="test suite")
        stream_name = "España y Francia"
        stream = self.make_stream(stream_name, realm=mit_user.realm)
        self.subscribe(mit_user, stream_name)
        topic_name = "issue"
        message_content = "whatever"
        addressee = Addressee.for_stream(stream, topic_name)

        with self.assertRaisesRegex(JsonableError, "User not authorized for this query"):
            check_message(
                mit_user,
                client,
                addressee,
                message_content,
                forged=True,
                forwarder_user_profile=forwarder_user_profile,
            )
        with self.assertRaisesRegex(JsonableError, "User not authorized for this query"):
            check_message(
                notification_bot,
                client,
                addressee,
                message_content,
                forged=True,
                forwarder_user_profile=forwarder_user_profile,
            )

        # Make sure the special case of sending a message forged as cross-realm bot
        # to a stream in the bot's realm isn't allowed either.
        stream = self.make_stream(stream_name, realm=notification_bot.realm)
        self.subscribe(notification_bot, stream_name)
        addressee = Addressee.for_stream(stream, topic_name)
        with self.assertRaisesRegex(JsonableError, "User not authorized for this query"):
            check_message(
                notification_bot,
                client,
                addressee,
                message_content,
                forged=True,
                forwarder_user_profile=forwarder_user_profile,
            )

    def test_guest_user_can_send_message(self) -> None:
        # Guest users can write to web_public streams.
        sender = self.example_user("polonius")
        client = make_client(name="test suite")
        rome_stream = get_stream("Rome", sender.realm)

        is_sender_subscriber = Subscription.objects.filter(
            user_profile=sender,
            recipient__type_id=rome_stream.id,
        ).exists()
        self.assertFalse(is_sender_subscriber)
        self.assertTrue(rome_stream.is_web_public)

        topic_name = "issue"
        message_content = "whatever"
        addressee = Addressee.for_stream_name(rome_stream.name, topic_name)
        ret = check_message(sender, client, addressee, message_content)
        self.assertEqual(ret.message.sender.id, sender.id)

    def test_bot_pm_feature(self) -> None:
        """We send a direct message to a bot's owner if their bot sends a
        message to an unsubscribed stream"""
        parent = self.example_user("othello")
        bot = do_create_user(
            email="othello-bot@zulip.com",
            password="",
            realm=parent.realm,
            full_name="",
            bot_type=UserProfile.DEFAULT_BOT,
            bot_owner=parent,
            acting_user=None,
        )
        bot.last_reminder = None

        sender = bot
        client = make_client(name="test suite")
        stream_name = "Россия"
        topic_name = "issue"
        addressee = Addressee.for_stream_name(stream_name, topic_name)
        message_content = "whatever"
        old_count = message_stream_count(parent)

        # Try sending to stream that doesn't exist sends a reminder to
        # the sender
        with self.assertRaises(JsonableError):
            check_message(sender, client, addressee, message_content)

        new_count = message_stream_count(parent)
        self.assertEqual(new_count, old_count + 1)
        self.assertIn("that channel does not exist.", most_recent_message(parent).content)

        # Try sending to stream that exists with no subscribers soon
        # after; due to rate-limiting, this should send nothing.
        self.make_stream(stream_name)
        ret = check_message(sender, client, addressee, message_content)
        new_count = message_stream_count(parent)
        self.assertEqual(new_count, old_count + 1)

        # Try sending to stream that exists with no subscribers longer
        # after; this should send an error to the bot owner that the
        # stream doesn't exist
        assert sender.last_reminder is not None
        sender.last_reminder -= timedelta(hours=1)
        sender.save(update_fields=["last_reminder"])
        ret = check_message(sender, client, addressee, message_content)

        new_count = message_stream_count(parent)
        self.assertEqual(new_count, old_count + 2)
        self.assertEqual(ret.message.sender.email, "othello-bot@zulip.com")
        self.assertIn("does not have any subscribers", most_recent_message(parent).content)

    def test_bot_pm_error_handling(self) -> None:
        # This just test some defensive code.
        cordelia = self.example_user("cordelia")
        test_bot = self.create_test_bot(
            short_name="test",
            user_profile=cordelia,
        )
        content = "whatever"
        good_realm = test_bot.realm
        wrong_realm = get_realm("zephyr")
        wrong_sender = cordelia

        send_rate_limited_pm_notification_to_bot_owner(test_bot, wrong_realm, content)
        self.assertEqual(test_bot.last_reminder, None)

        send_rate_limited_pm_notification_to_bot_owner(wrong_sender, good_realm, content)
        self.assertEqual(test_bot.last_reminder, None)

        test_bot.realm.deactivated = True
        send_rate_limited_pm_notification_to_bot_owner(test_bot, good_realm, content)
        self.assertEqual(test_bot.last_reminder, None)

    def test_no_topic_message(self) -> None:
        realm = get_realm("zulip")
        sender = self.example_user("iago")
        client = make_client(name="test suite")
        stream = get_stream("Denmark", realm)
        topic_name = "(no topic)"
        message_content = "whatever"
        addressee = Addressee.for_stream(stream, topic_name)
        self.login_user(sender)

        realm.refresh_from_db()
        ret = check_message(sender, client, addressee, message_content, realm)
        self.assertEqual(ret.message.sender.id, sender.id)

        # User can't send message when stream `topics_policy` is set to `inherit`
        # and realm `topics_policy` is set to `disable_empty_topic`.
        self.login_user(sender)

        realm.refresh_from_db()
        ret = check_message(sender, client, addressee, message_content, realm)
        self.assertEqual(ret.message.sender.id, sender.id)

        # User can't send message when stream `topics_policy` is set to `inherit`
        # and realm `topics_policy` is set to `disable_empty_topic`.
        do_set_realm_property(
            realm, "topics_policy", RealmTopicsPolicyEnum.disable_empty_topic, acting_user=None
        )
        realm.refresh_from_db()
        with self.assertRaisesRegex(
            MessagesNotAllowedInEmptyTopicError,
            "Sending messages to the general chat is not allowed in this channel.",
        ):
            check_message(sender, client, addressee, message_content, realm)

        # User can send message when stream `topics_policy` is set to `allow_empty_topic`.
        do_set_stream_property(
            stream, "topics_policy", StreamTopicsPolicyEnum.allow_empty_topic.value, sender
        )
        realm.refresh_from_db()
        ret = check_message(sender, client, addressee, message_content, realm)
        self.assertEqual(ret.message.sender.id, sender.id)

        # User can't send messages when stream `topics_policy` is set to `disable_empty_topic`.
        do_set_realm_property(
            realm, "topics_policy", RealmTopicsPolicyEnum.allow_empty_topic, acting_user=None
        )
        do_set_stream_property(
            stream, "topics_policy", StreamTopicsPolicyEnum.disable_empty_topic.value, sender
        )
        realm.refresh_from_db()
        with self.assertRaisesRegex(
            MessagesNotAllowedInEmptyTopicError,
            "Sending messages to the general chat is not allowed in this channel.",
        ):
            check_message(sender, client, addressee, message_content, realm)

    def test_empty_topic_message(self) -> None:
        realm = get_realm("zulip")
        sender = self.example_user("iago")
        client = make_client(name="test suite")
        stream = get_stream("Denmark", realm)
        topic_name = ""
        message_content = "whatever"
        addressee = Addressee.for_stream(stream, topic_name)
        self.login_user(sender)

        realm.refresh_from_db()
        ret = check_message(sender, client, addressee, message_content, realm)
        self.assertEqual(ret.message.topic_name(), topic_name)

        # User can't send message when stream `topics_policy` is set to `inherit`
        # and realm `topics_policy` is set to `disable_empty_topic`.
        self.login_user(sender)

        realm.refresh_from_db()
        ret = check_message(sender, client, addressee, message_content, realm)
        self.assertEqual(ret.message.topic_name(), topic_name)

        # User can't send message when stream `topics_policy` is set to `inherit`
        # and realm `topics_policy` is set to `disable_empty_topic`.
        do_set_realm_property(
            realm, "topics_policy", RealmTopicsPolicyEnum.disable_empty_topic, acting_user=None
        )
        realm.refresh_from_db()
        with self.assertRaisesRegex(
            MessagesNotAllowedInEmptyTopicError,
            "Sending messages to the general chat is not allowed in this channel.",
        ):
            check_message(sender, client, addressee, message_content, realm)

        # User can send message when stream `topics_policy` is set to `allow_empty_topic`.
        do_set_stream_property(
            stream, "topics_policy", StreamTopicsPolicyEnum.allow_empty_topic.value, sender
        )
        realm.refresh_from_db()
        ret = check_message(sender, client, addressee, message_content, realm)
        self.assertEqual(ret.message.sender.id, sender.id)

        # User can't send messages when stream `topics_policy` is set to `disable_empty_topic`.
        do_set_realm_property(
            realm, "topics_policy", RealmTopicsPolicyEnum.allow_empty_topic, acting_user=None
        )
        do_set_stream_property(
            stream, "topics_policy", StreamTopicsPolicyEnum.disable_empty_topic.value, sender
        )
        realm.refresh_from_db()
        with self.assertRaisesRegex(
            MessagesNotAllowedInEmptyTopicError,
            "Sending messages to the general chat is not allowed in this channel.",
        ):
            check_message(sender, client, addressee, message_content, realm)

    def test_message_send_in_channel_with_topics_disabled(self) -> None:
        realm = get_realm("zulip")
        sender = self.example_user("iago")
        client = make_client(name="test suite")
        stream = get_stream("Denmark", realm)
        empty_topic = ""
        named_topic = "test topic"
        message_content = "whatever"
        addressee_named_topic = Addressee.for_stream(stream, named_topic)
        addressee_empty_topic = Addressee.for_stream(stream, empty_topic)
        self.login_user(sender)

        realm.refresh_from_db()
        ret = check_message(sender, client, addressee_named_topic, message_content, realm)
        self.assertEqual(ret.message.topic_name(), named_topic)

        ret = check_message(sender, client, addressee_empty_topic, message_content, realm)
        self.assertEqual(ret.message.topic_name(), empty_topic)

        do_set_stream_property(
            stream, "topics_policy", StreamTopicsPolicyEnum.empty_topic_only.value, sender
        )

        # Can only send messages to empty topics when `topics_policy` is set to `empty_topic_only`.
        ret = check_message(sender, client, addressee_empty_topic, message_content, realm)
        self.assertEqual(ret.message.topic_name(), empty_topic)

        with self.assertRaisesRegex(
            TopicsNotAllowedError,
            "Only the general chat topic is allowed in this channel.",
        ):
            check_message(sender, client, addressee_named_topic, message_content, realm)


class SendToStrTest(ZulipTestCase):
    """
    The OpenAPI documentation specifies that the `to` parameter for
    the send message endpoint has to be Json encoded, however to maintain compatibility
    with older API clients, the endpoint also accepts a `str` value for the `to` parameter.
    These tests verify this legacy behavior.
    """

    def test_message_send_to_str_channel(self) -> None:
        self.login("hamlet")
        result = self.client_post(
            "/json/messages",
            {
                "type": "channel",
                "to": "Denmark",
                "content": "Test message",
                "topic": "Test topic",
            },
            intentionally_undocumented=True,
        )
        self.assert_json_success(result)

    def test_message_send_to_str_direct(self) -> None:
        self.login("hamlet")
        othello = self.example_user("othello")
        result = self.client_post(
            "/json/messages",
            {"type": "direct", "content": "Hello", "to": orjson.dumps([othello.email]).decode()},
            intentionally_undocumented=True,
        )
        self.assert_json_success(result)
