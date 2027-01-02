from typing import Any
from unittest import mock

from django.conf import settings

from zerver.actions.realm_settings import do_set_realm_property
from zerver.lib.exceptions import MarkdownRenderingError
from zerver.lib.markdown import MessageRenderingResult, render_message_markdown
from zerver.lib.onboarding import create_if_missing_realm_internal_bots
from zerver.lib.test_classes import ZulipTestCase
from zerver.models import Message, Realm, UserProfile
from zerver.models.realms import get_realm
from zerver.models.users import get_system_bot


class TestRealmInternalBotCreation(ZulipTestCase):
    def test_create_if_missing_realm_internal_bots(self) -> None:
        realm_internal_bots_dict = [
            {"var_name": "TEST_BOT", "email_template": "test-bot@%s", "name": "Test Bot"}
        ]

        def check_test_bot_exists() -> bool:
            all_realms_count = Realm.objects.count()
            all_test_bot_count = UserProfile.objects.filter(
                email="test-bot@zulip.com",
            ).count()
            return all_realms_count == all_test_bot_count

        self.assertFalse(check_test_bot_exists())
        with self.settings(REALM_INTERNAL_BOTS=realm_internal_bots_dict):
            create_if_missing_realm_internal_bots()
        self.assertTrue(check_test_bot_exists())


class TestInitialDirectMessages(ZulipTestCase):
    def test_custom_welcome_message_fails_to_render(self) -> None:
        realm = get_realm("zulip")
        do_set_realm_property(
            realm, "welcome_message_custom_text", "Unrenderable text", acting_user=None
        )

        def render_or_fail(
            message: Message, content: str, *args: Any, **kwargs: Any
        ) -> MessageRenderingResult:
            if "Unrenderable text" in content:
                raise MarkdownRenderingError
            return render_message_markdown(message, content, *args, **kwargs)

        with (
            mock.patch(
                "zerver.actions.message_send.render_message_markdown", side_effect=render_or_fail
            ),
            self.assertLogs(level="ERROR") as error_logs,
        ):
            self.register(self.nonreg_email("newuser"), "password")
        self.assert_length(error_logs.output, 1)
        self.assertIn("Unable to render message", error_logs.output[0])

        # The standard message is still sent.
        message = Message.objects.get(
            realm=realm,
            sender=get_system_bot(settings.WELCOME_BOT, realm.id),
            usermessage__user_profile=self.nonreg_user("newuser"),
        )
        self.assertTrue(message.content.startswith("Hello, and welcome to Zulip!"))
