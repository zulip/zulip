from io import StringIO
from unittest.mock import patch

from django.core.management import call_command
from django.core.management.base import CommandError

from zerver.actions.realm_settings import (
    do_change_realm_permission_group_setting,
    do_set_realm_property,
)
from zerver.actions.streams import do_change_stream_group_based_setting
from zerver.lib.test_classes import ZulipTestCase
from zerver.models import Message, NamedUserGroup, Reaction
from zerver.models.groups import SystemGroups
from zerver.models.streams import get_stream


class TestGenerateLiveConversations(ZulipTestCase):
    def test_generate_conversation_excluding_selected_user(self) -> None:
        excluded_user = self.example_user("hamlet")
        realm = excluded_user.realm

        # Allow everyone to edit message topics.
        everyone_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.EVERYONE,
            realm_for_sharding=realm,
            is_system_group=True,
        )

        do_change_realm_permission_group_setting(
            realm,
            "can_move_messages_between_topics_group",
            everyone_system_group,
            acting_user=None,
        )

        # Enable message content editing.
        do_set_realm_property(
            realm,
            "allow_message_editing",
            True,
            acting_user=None,
        )

        # Generate one conversation without waiting for typing notifications.
        with patch("zerver.management.commands.generate_live_conversations.time.sleep"):
            call_command(
                "generate_live_conversations",
                f"--exclude-user={excluded_user.delivery_email}",
                stdout=StringIO(),
            )

        # Find the generated and edited message.
        message = Message.objects.get(content__contains="for Live Mode testing.")

        # The excluded user must not be the message sender.
        self.assertNotEqual(message.sender, excluded_user)

        # Verify that the message content was edited.
        self.assertIn("This message was edited by", message.content)

        # Verify that the message was moved to the expected topic.
        self.assertEqual(message.topic_name(), "Live conversation moved")

        # Verify that another user added a reaction.
        reaction = Reaction.objects.get(
            message=message,
            emoji_name="smile",
        )

        self.assertNotEqual(reaction.user_profile, excluded_user)
        self.assertNotEqual(reaction.user_profile, message.sender)

    def test_fails_when_no_user_can_edit_topic(self) -> None:
        excluded_user = self.example_user("hamlet")

        with (
            patch(
                "zerver.management.commands.generate_live_conversations.can_edit_topic",
                return_value=False,
            ),
            self.assertRaisesRegex(
                CommandError,
                "No stream has a topic-edit-capable sender",
            ),
        ):
            call_command(
                "generate_live_conversations",
                f"--exclude-user={excluded_user.delivery_email}",
            )

    def test_fails_when_message_editing_disabled(self) -> None:
        excluded_user = self.example_user("hamlet")

        # Disable message content editing in this realm.
        do_set_realm_property(
            excluded_user.realm,
            "allow_message_editing",
            False,
            acting_user=None,
        )

        with self.assertRaisesRegex(
            CommandError,
            "Message content editing must be enabled",
        ):
            call_command(
                "generate_live_conversations",
                f"--exclude-user={excluded_user.delivery_email}",
            )

    def test_skips_streams_where_users_cannot_post(self) -> None:
        excluded_user = self.example_user("hamlet")
        realm = excluded_user.realm

        everyone_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.EVERYONE,
            realm_for_sharding=realm,
            is_system_group=True,
        )

        nobody_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.NOBODY,
            realm_for_sharding=realm,
            is_system_group=True,
        )

        # Allow everyone to edit message topics.
        do_change_realm_permission_group_setting(
            realm,
            "can_move_messages_between_topics_group",
            everyone_system_group,
            acting_user=None,
        )

        # Enable message content editing.
        do_set_realm_property(
            realm,
            "allow_message_editing",
            True,
            acting_user=None,
        )

        # Prevent everyone from posting in Verona.
        restricted_stream = get_stream("Verona", realm)
        do_change_stream_group_based_setting(
            restricted_stream,
            "can_send_message_group",
            nobody_system_group,
            acting_user=self.example_user("iago"),
        )

        # The generator should choose another stream.
        with patch("zerver.management.commands.generate_live_conversations.time.sleep"):
            call_command(
                "generate_live_conversations",
                f"--exclude-user={excluded_user.delivery_email}",
                stdout=StringIO(),
            )

        message = Message.objects.get(content__contains="for Live Mode testing.")

        self.assertNotEqual(message.sender, excluded_user)
        self.assertNotEqual(message.recipient.type_id, restricted_stream.id)
        self.assertEqual(message.topic_name(), "Live conversation moved")
