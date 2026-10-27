import filecmp
import os
from typing import Any, Optional
from unittest.mock import MagicMock, patch

import orjson
from django.core import mail
from django.test import override_settings
from zulip_bots.custom_exceptions import ConfigValidationError

from zerver.actions.bots import do_change_bot_owner, do_change_default_sending_stream
from zerver.actions.realm_settings import (
    do_change_realm_permission_group_setting,
    do_set_realm_property,
    do_set_realm_user_default_setting,
)
from zerver.actions.streams import do_change_stream_permission
from zerver.actions.user_groups import check_add_user_group
from zerver.actions.users import (
    do_change_can_create_users,
    do_change_user_role,
    do_deactivate_user,
    get_service_dicts_for_bots,
    get_services_for_bot,
)
from zerver.lib.bot_config import ConfigError, get_bot_config
from zerver.lib.bot_lib import get_bot_handler
from zerver.lib.event_types import BotServicesEmbedded
from zerver.lib.integrations import EMBEDDED_BOTS, IncomingWebhookIntegration
from zerver.lib.request import RequestNotes
from zerver.lib.test_classes import UploadSerializeMixin, ZulipTestCase
from zerver.lib.test_helpers import avatar_disk_path, get_test_image_file, most_recent_message
from zerver.lib.utils import assert_is_not_none
from zerver.lib.webhooks.common import WebhookConfigOption
from zerver.models import RealmUserDefault, Service, Subscription, UserProfile
from zerver.models.bots import get_bot_services
from zerver.models.groups import NamedUserGroup, SystemGroups
from zerver.models.realms import get_realm
from zerver.models.streams import get_stream
from zerver.models.users import bot_owner_user_ids, get_user, is_cross_realm_bot_email


# A test validator
def _check_string(var_name: str, val: str) -> str | None:
    if val.startswith("_"):
        return f'{var_name} starts with a "_" and is hence invalid.'
    return None


test_sample_config_options = [
    IncomingWebhookIntegration(
        "stripe",
        ["financial"],
        display_name="Stripe",
        config_options=[
            WebhookConfigOption(
                name="stripe_api_key", label="Stripe API key", validator=_check_string
            )
        ],
    ),
    IncomingWebhookIntegration("helloworld", ["misc"], display_name="Hello World"),
]


class BotTest(ZulipTestCase, UploadSerializeMixin):
    def get_bot_user(self, email: str) -> UserProfile:
        realm = get_realm("zulip")
        bot = get_user(email, realm)
        return bot

    def assert_num_bots_equal(self, count: int) -> None:
        result = self.client_get("/json/bots")
        response_dict = self.assert_json_success(result)
        self.assert_length(response_dict["bots"], count)

    def bot_creation_info(self, **extras: Any) -> dict[str, Any]:
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
            "bot_type": "1",
        }
        bot_info.update(extras)
        return bot_info

    def create_bot(self, **extras: Any) -> dict[str, Any]:
        result = self.client_post("/json/bots", self.bot_creation_info(**extras))
        response_dict = self.assert_json_success(result)
        return response_dict

    def test_bot_domain(self) -> None:
        self.login("hamlet")
        self.create_bot()
        self.assertTrue(UserProfile.objects.filter(email="hambot-bot@zulip.testserver").exists())
        # The other cases are hard to test directly, since we don't allow creating bots from
        # the wrong subdomain, and because 'testserver.example.com' is not a valid domain for the bot's email.
        # So we just test the Realm.get_bot_domain function.
        realm = get_realm("zulip")
        self.assertEqual(realm.get_bot_domain(), "zulip.testserver")

    def deactivate_bot(self) -> None:
        email = "hambot-bot@zulip.testserver"
        result = self.client_delete(f"/json/bots/{self.get_bot_user(email).id}")
        self.assert_json_success(result)

    def test_add_bot_with_bad_username(self) -> None:
        self.login("hamlet")
        self.assert_num_bots_equal(0)

        # Invalid username
        bot_info = dict(
            full_name="My bot name",
            short_name="my\nbot",
        )
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_error(result, "Bad name or username")
        self.assert_num_bots_equal(0)

        # Empty username
        bot_info = dict(
            full_name="My bot name",
            short_name="",
        )
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_error(result, "Bad name or username")
        self.assert_num_bots_equal(0)

    def test_add_bot_demo_organization_restrictions(self) -> None:
        demo_owner_account = self.create_demo_organization_owner()
        realm = demo_owner_account.realm
        bot_info = {
            "full_name": "Demo organization bot",
            "short_name": "demobot",
            "bot_type": "1",
        }

        # Confirm owner account has no associated bots.
        result = self.client_get("/json/bots", subdomain=realm.subdomain)
        response_dict = self.assert_json_success(result)
        self.assert_length(response_dict["bots"], 0)

        # Bot creation is restricted before demo organization owner email set.
        result = self.client_post("/json/bots", bot_info, subdomain=realm.subdomain)
        self.assert_json_error(result, "Configure owner account email address.")

        # Set owner email account.
        demo_owner_account.delivery_email = "demo-owner-test@zulip.com"
        demo_owner_account.save()

        result = self.client_post("/json/bots", bot_info, subdomain=realm.subdomain)
        self.assert_json_success(result)

        # Confirm owner account now has one associated bot.
        result = self.client_get("/json/bots", subdomain=realm.subdomain)
        response_dict = self.assert_json_success(result)
        self.assert_length(response_dict["bots"], 1)

    @override_settings(FAKE_EMAIL_DOMAIN="invaliddomain", REALM_HOSTS={"zulip": "127.0.0.1"})
    def test_add_bot_with_invalid_fake_email_domain(self) -> None:
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
            "bot_type": "1",
        }
        result = self.client_post("/json/bots", bot_info)

        error_message = (
            "Can't create bots until FAKE_EMAIL_DOMAIN is correctly configured.\n"
            "Please contact your server administrator."
        )
        self.assert_json_error(result, error_message)
        self.assert_num_bots_equal(0)

    def test_add_bot_with_no_name(self) -> None:
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        bot_info = dict(
            full_name="",
            short_name="bot",
        )
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_error(result, "Name must not be empty!")
        self.assert_num_bots_equal(0)

    def test_json_users_with_bots(self) -> None:
        hamlet = self.example_user("hamlet")
        self.login_user(hamlet)
        self.assert_num_bots_equal(0)

        num_bots = 3
        for i in range(num_bots):
            full_name = f"Bot {i}"
            short_name = f"bot-{i}"
            bot_info = dict(
                full_name=full_name,
                short_name=short_name,
                bot_type=1,
            )
            result = self.client_post("/json/bots", bot_info)
            self.assert_json_success(result)

        self.assert_num_bots_equal(num_bots)

        with self.assert_database_query_count(4):
            users_result = self.client_get("/json/users")

        self.assert_json_success(users_result)

    def test_add_bot(self) -> None:
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        with self.capture_send_event_calls(expected_num_events=4) as events:
            result = self.create_bot()
        self.assert_num_bots_equal(1)

        email = "hambot-bot@zulip.testserver"
        bot = self.get_bot_user(email)

        (event,) = (e for e in events if e["event"]["type"] == "realm_bot")

        self.assertEqual(result["user_id"], bot.id)
        self.assertEqual(
            dict(
                type="realm_bot",
                op="add",
                bot=dict(
                    user_id=bot.id,
                    default_sending_stream=None,
                    default_events_register_stream=None,
                    default_all_public_streams=False,
                    services=[],
                ),
            ),
            event["event"],
        )

        users_result = self.client_get("/json/users")
        members = orjson.loads(users_result.content)["members"]
        [bot_dict] = [m for m in members if m["email"] == "hambot-bot@zulip.testserver"]
        self.assertEqual(bot_dict["bot_owner_id"], self.example_user("hamlet").id)
        self.assertEqual(bot_dict["user_id"], self.get_bot_user(email).id)

    @override_settings(FAKE_EMAIL_DOMAIN="fakedomain.com", REALM_HOSTS={"zulip": "127.0.0.1"})
    def test_add_bot_with_fake_email_domain(self) -> None:
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        self.create_bot()
        self.assert_num_bots_equal(1)

        email = "hambot-bot@fakedomain.com"
        self.get_bot_user(email)

    @override_settings(EXTERNAL_HOST="example.com")
    def test_add_bot_verify_subdomain_in_email_address(self) -> None:
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        self.create_bot()
        self.assert_num_bots_equal(1)

        email = "hambot-bot@zulip.example.com"
        self.get_bot_user(email)

    @override_settings(
        FAKE_EMAIL_DOMAIN="fakedomain.com", REALM_HOSTS={"zulip": "zulip.example.com"}
    )
    def test_add_bot_host_used_as_domain_if_valid(self) -> None:
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        self.create_bot()
        self.assert_num_bots_equal(1)

        email = "hambot-bot@zulip.example.com"
        self.get_bot_user(email)

    def test_add_bot_with_username_in_use(self) -> None:
        hamlet = self.example_user("hamlet")
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        self.create_bot()
        self.assert_num_bots_equal(1)

        # The short_name is used in the email, which we call
        # "Username" for legacy reasons.
        bot_info = dict(
            full_name="whatever",
            short_name="hambot",
        )
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_error(result, "Email is already in use.")

        dup_full_name = "The Bot of Hamlet"

        bot_info = dict(
            full_name=dup_full_name,
            short_name="whatever",
        )
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_error(result, "Name is already in use.")

        # Duplicate names are not allowed for bots even when require_unique_names
        # is false, but this test is added just for completion.
        dup_full_name = hamlet.full_name
        do_set_realm_property(hamlet.realm, "require_unique_names", True, acting_user=None)
        bot_info = dict(
            full_name=dup_full_name,
            short_name="whatever",
        )
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_error(result, "Unique names required in this organization.")

    def test_add_bot_with_user_avatar(self) -> None:
        email = "hambot-bot@zulip.testserver"
        realm = get_realm("zulip")
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        with get_test_image_file("img.png") as fp:
            self.create_bot(file=fp)
            profile = get_user(email, realm)
            # Make sure that avatar image that we've uploaded is same with avatar image in the server
            self.assertTrue(
                filecmp.cmp(fp.name, os.path.splitext(avatar_disk_path(profile))[0] + ".original")
            )
        self.assert_num_bots_equal(1)

        self.assertEqual(profile.avatar_source, UserProfile.AVATAR_FROM_USER)
        self.assertTrue(os.path.exists(avatar_disk_path(profile)))

    def test_add_bot_with_too_many_files(self) -> None:
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        with get_test_image_file("img.png") as fp1, get_test_image_file("img.gif") as fp2:
            bot_info = dict(
                full_name="whatever",
                short_name="whatever",
                file1=fp1,
                file2=fp2,
            )
            result = self.client_post("/json/bots", bot_info)
        self.assert_json_error(result, "You may only upload one file at a time")
        self.assert_num_bots_equal(0)

    def test_add_bot_with_default_sending_stream(self) -> None:
        email = "hambot-bot@zulip.testserver"
        realm = get_realm("zulip")
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        result = self.create_bot(default_sending_stream="Denmark")
        self.assert_num_bots_equal(1)
        self.assertEqual(result["default_sending_stream"], "Denmark")

        profile = get_user(email, realm)
        assert profile.default_sending_stream is not None
        self.assertEqual(profile.default_sending_stream.name, "Denmark")

    def test_add_bot_with_default_sending_stream_not_subscribed(self) -> None:
        email = "hambot-bot@zulip.testserver"
        realm = get_realm("zulip")
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        result = self.create_bot(default_sending_stream="Rome")
        self.assert_num_bots_equal(1)
        self.assertEqual(result["default_sending_stream"], "Rome")

        profile = get_user(email, realm)
        assert profile.default_sending_stream is not None
        self.assertEqual(profile.default_sending_stream.name, "Rome")

    def test_add_bot_email_address_visibility(self) -> None:
        # Test that we don't mangle the email field with
        # email_address_visibility limited to admins
        user = self.example_user("hamlet")
        realm_user_default = RealmUserDefault.objects.get(realm=user.realm)
        do_set_realm_user_default_setting(
            realm_user_default,
            "email_address_visibility",
            RealmUserDefault.EMAIL_ADDRESS_VISIBILITY_ADMINS,
            acting_user=None,
        )
        user.refresh_from_db()

        self.login_user(user)
        self.assert_num_bots_equal(0)
        with self.capture_send_event_calls(expected_num_events=4) as events:
            self.create_bot()
        self.assert_num_bots_equal(1)

        email = "hambot-bot@zulip.testserver"
        bot = self.get_bot_user(email)

        (event,) = (e for e in events if e["event"]["type"] == "realm_bot")
        self.assertEqual(
            dict(
                type="realm_bot",
                op="add",
                bot=dict(
                    user_id=bot.id,
                    default_sending_stream=None,
                    default_events_register_stream=None,
                    default_all_public_streams=False,
                    services=[],
                ),
            ),
            event["event"],
        )

        users_result = self.client_get("/json/users")
        members = orjson.loads(users_result.content)["members"]
        [bot_dict] = [m for m in members if m["email"] == "hambot-bot@zulip.testserver"]
        self.assertEqual(bot_dict["bot_owner_id"], user.id)
        self.assertEqual(bot_dict["user_id"], self.get_bot_user(email).id)

    def test_bot_add_subscription(self) -> None:
        """
        Calling POST /json/users/me/subscriptions should successfully add
        streams, and a stream to the
        list of subscriptions and confirm the right number of events
        are generated.
        When 'principals' has a bot, no notification message event or invitation email
        is sent when add_subscriptions_backend is called in the above API call.
        """
        hamlet = self.example_user("hamlet")
        iago = self.example_user("iago")
        self.login_user(hamlet)

        # Normal user i.e. not a bot.
        request_data = {
            "principals": '["' + iago.email + '"]',
        }
        with self.capture_send_event_calls(expected_num_events=3) as events:
            result = self.subscribe_via_post(hamlet, ["Rome"], request_data)
            self.assert_json_success(result)

        msg_event = [e for e in events if e["event"]["type"] == "message"]
        self.assert_length(msg_event, 1)  # Notification message event is sent.

        # Create a bot.
        self.assert_num_bots_equal(0)
        self.create_bot()
        self.assert_num_bots_equal(1)

        # A bot
        bot_request_data = {
            "principals": '["hambot-bot@zulip.testserver"]',
        }
        with self.capture_send_event_calls(expected_num_events=2) as events_bot:
            result = self.subscribe_via_post(hamlet, ["Rome"], bot_request_data)
            self.assert_json_success(result)

        # No notification message event or invitation email is sent because of bot.
        msg_event = [e for e in events_bot if e["event"]["type"] == "message"]
        self.assert_length(msg_event, 0)
        self.assert_length(events_bot, len(events) - 1)

        # Test runner automatically redirects all sent email to a dummy 'outbox'.
        self.assert_length(mail.outbox, 0)

    def test_add_bot_with_default_sending_stream_private_allowed(self) -> None:
        self.login("hamlet")
        user_profile = self.example_user("hamlet")
        stream = get_stream("Denmark", user_profile.realm)
        self.subscribe(user_profile, stream.name)
        do_change_stream_permission(
            stream,
            invite_only=True,
            history_public_to_subscribers=False,
            is_web_public=False,
            acting_user=user_profile,
        )

        self.assert_num_bots_equal(0)
        with self.capture_send_event_calls(expected_num_events=4) as events:
            result = self.create_bot(default_sending_stream="Denmark")
        self.assert_num_bots_equal(1)
        self.assertEqual(result["default_sending_stream"], "Denmark")

        email = "hambot-bot@zulip.testserver"
        realm = get_realm("zulip")
        profile = get_user(email, realm)
        assert profile.default_sending_stream is not None
        self.assertEqual(profile.default_sending_stream.name, "Denmark")

        (event,) = (e for e in events if e["event"]["type"] == "realm_bot")
        self.assertEqual(
            dict(
                type="realm_bot",
                op="add",
                bot=dict(
                    user_id=profile.id,
                    default_sending_stream="Denmark",
                    default_events_register_stream=None,
                    default_all_public_streams=False,
                    services=[],
                ),
            ),
            event["event"],
        )
        self.assertEqual(event["users"], [user_profile.id])

    def test_add_bot_with_default_sending_stream_private_denied(self) -> None:
        self.login("hamlet")
        realm = self.example_user("hamlet").realm
        stream = get_stream("Denmark", realm)
        self.unsubscribe(self.example_user("hamlet"), "Denmark")
        do_change_stream_permission(
            stream,
            invite_only=True,
            history_public_to_subscribers=False,
            is_web_public=False,
            acting_user=self.example_user("hamlet"),
        )

        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
            "default_sending_stream": "Denmark",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_error(result, "Invalid channel name 'Denmark'")

    def test_add_bot_with_default_events_register_stream(self) -> None:
        bot_email = "hambot-bot@zulip.testserver"
        bot_realm = get_realm("zulip")

        self.login("hamlet")
        self.assert_num_bots_equal(0)
        result = self.create_bot(default_events_register_stream="Denmark")
        self.assert_num_bots_equal(1)
        self.assertEqual(result["default_events_register_stream"], "Denmark")

        profile = get_user(bot_email, bot_realm)
        assert profile.default_events_register_stream is not None
        self.assertEqual(profile.default_events_register_stream.name, "Denmark")

    def test_add_bot_with_default_events_register_stream_private_allowed(self) -> None:
        self.login("hamlet")
        user_profile = self.example_user("hamlet")
        stream = self.subscribe(user_profile, "Denmark")
        do_change_stream_permission(
            stream,
            invite_only=True,
            history_public_to_subscribers=False,
            is_web_public=False,
            acting_user=user_profile,
        )

        self.assert_num_bots_equal(0)
        with self.capture_send_event_calls(expected_num_events=4) as events:
            result = self.create_bot(default_events_register_stream="Denmark")
        self.assert_num_bots_equal(1)
        self.assertEqual(result["default_events_register_stream"], "Denmark")

        bot_email = "hambot-bot@zulip.testserver"
        bot_realm = get_realm("zulip")
        bot_profile = get_user(bot_email, bot_realm)
        assert bot_profile.default_events_register_stream is not None
        self.assertEqual(bot_profile.default_events_register_stream.name, "Denmark")

        (event,) = (e for e in events if e["event"]["type"] == "realm_bot")
        self.assertEqual(
            dict(
                type="realm_bot",
                op="add",
                bot=dict(
                    user_id=bot_profile.id,
                    default_sending_stream=None,
                    default_events_register_stream="Denmark",
                    default_all_public_streams=False,
                    services=[],
                ),
            ),
            event["event"],
        )
        self.assertEqual(event["users"], [user_profile.id])

    def test_add_bot_with_default_events_register_stream_private_denied(self) -> None:
        self.login("hamlet")
        realm = self.example_user("hamlet").realm
        stream = get_stream("Denmark", realm)
        self.unsubscribe(self.example_user("hamlet"), "Denmark")
        do_change_stream_permission(
            stream,
            invite_only=True,
            history_public_to_subscribers=False,
            is_web_public=False,
            acting_user=self.example_user("hamlet"),
        )

        self.assert_num_bots_equal(0)
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
            "default_events_register_stream": "Denmark",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_error(result, "Invalid channel name 'Denmark'")

    def test_add_bot_with_default_all_public_streams(self) -> None:
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        result = self.create_bot(default_all_public_streams=orjson.dumps(True).decode())
        self.assert_num_bots_equal(1)
        self.assertTrue(result["default_all_public_streams"])

        bot_email = "hambot-bot@zulip.testserver"
        bot_realm = get_realm("zulip")
        profile = get_user(bot_email, bot_realm)
        self.assertEqual(profile.default_all_public_streams, True)

    def test_deactivate_bot(self) -> None:
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        self.create_bot()
        self.assert_num_bots_equal(1)
        self.deactivate_bot()
        # You can deactivate the same bot twice.
        self.deactivate_bot()
        self.assert_num_bots_equal(0)

    def test_deactivate_bot_invalid_id(self) -> None:
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        self.create_bot()
        self.assert_num_bots_equal(1)
        invalid_bot_id = 1000
        result = self.client_delete(f"/json/bots/{invalid_bot_id}")
        self.assert_json_error(result, "No such bot")
        self.assert_num_bots_equal(1)

    def test_deactivate_bot_with_no_owners(self) -> None:
        iago = self.example_user("iago")
        self.login("iago")
        self.create_bot()
        self.assert_num_bots_equal(1)

        # Set up the bot to be a private bot, as otherwise realm admins
        # are used as default owners in the absence of .bot_owner_id.
        stream = get_stream("Denmark", get_realm("zulip"))
        do_change_stream_permission(
            stream,
            invite_only=True,
            history_public_to_subscribers=False,
            is_web_public=False,
            acting_user=iago,
        )

        new_bot = assert_is_not_none(UserProfile.objects.last())
        do_change_default_sending_stream(new_bot, stream, acting_user=iago)
        new_bot.bot_owner_id = None
        new_bot.save()

        result = self.client_delete(f"/json/bots/{new_bot.id}")
        self.assert_json_success(result)
        self.assert_num_bots_equal(0)

    def test_deactivate_bot_with_owner_deactivation(self) -> None:
        user = self.example_user("hamlet")
        self.login_user(user)

        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        bot_info = {
            "full_name": "The Another Bot of Hamlet",
            "short_name": "hambot-another",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        self.assertEqual(
            UserProfile.objects.filter(is_bot=True, bot_owner=user, is_active=True).count(), 2
        )

        result = self.client_delete("/json/users/me")
        self.assert_json_success(result)
        user = self.example_user("hamlet")
        self.assertFalse(user.is_active)

        self.login("iago")
        self.assertFalse(
            UserProfile.objects.filter(is_bot=True, bot_owner=user, is_active=True).exists()
        )

    def test_cannot_deactivate_other_realm_bot(self) -> None:
        user = self.mit_user("starnine")
        self.login_user(user)
        bot_info = {
            "full_name": "The Bot in zephyr",
            "short_name": "starn-bot",
            "bot_type": "1",
        }
        result = self.client_post("/json/bots", bot_info, subdomain="zephyr")
        self.assert_json_success(result)
        result = self.client_get("/json/bots", subdomain="zephyr")
        response_dict = self.assert_json_success(result)
        bot_email = response_dict["bots"][0]["username"]
        bot = get_user(bot_email, user.realm)
        self.login("iago")
        result = self.client_delete(f"/json/bots/{bot.id}")
        self.assert_json_error(result, "No such bot")

    def test_bot_deactivation_attacks(self) -> None:
        """You cannot deactivate somebody else's bot."""
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        self.create_bot()
        self.assert_num_bots_equal(1)

        # Have Othello try to deactivate both Hamlet and
        # Hamlet's bot.
        self.login("othello")

        # Cannot deactivate a user as a bot
        result = self.client_delete("/json/bots/{}".format(self.example_user("hamlet").id))
        self.assert_json_error(result, "No such bot")

        email = "hambot-bot@zulip.testserver"
        result = self.client_delete(f"/json/bots/{self.get_bot_user(email).id}")
        self.assert_json_error(result, "Insufficient permission")

        # But we don't actually deactivate the other person's bot.
        self.login("hamlet")
        self.assert_num_bots_equal(1)

        # Cannot deactivate a bot as a user
        result = self.client_delete(f"/json/users/{self.get_bot_user(email).id}")
        self.assert_json_error(result, "No such user")
        self.assert_num_bots_equal(1)

    def test_activate_bot_with_duplicate_name(self) -> None:
        self.login("iago")
        # Create a bot and then deactivate it
        original_name = "Hamlet"
        bot_info = {
            "full_name": original_name,
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_email = "hambot-bot@zulip.testserver"
        bot = self.get_bot_user(bot_email)
        do_deactivate_user(bot, False, acting_user=None)
        self.assertFalse(
            UserProfile.objects.filter(is_bot=True, id=bot.id, is_active=True).exists()
        )

        # Create another bot with the same name
        bot_info2 = {
            "full_name": original_name,
            "short_name": "hambot2",
        }
        result = self.client_post("/json/bots", bot_info2)
        self.assert_json_success(result)
        result = self.client_post(f"/json/users/{bot.id}/reactivate")
        self.assert_json_error(
            result,
            'There is already an active bot named "Hamlet" in this organization. To reactivate this bot, you must rename or deactivate the other one first.',
        )

    def test_bot_permissions(self) -> None:
        self.login("hamlet")
        self.assert_num_bots_equal(0)
        self.create_bot()
        self.assert_num_bots_equal(1)

        # Have Othello try to mess with Hamlet's bots.
        self.login("othello")
        email = "hambot-bot@zulip.testserver"

        result = self.client_post(f"/json/bots/{self.get_bot_user(email).id}/api_key/regenerate")
        self.assert_json_error(result, "Insufficient permission")

        bot_info = {
            "full_name": "Fred",
        }
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_error(result, "Insufficient permission")

    def get_bot(self) -> dict[str, Any]:
        result = self.client_get("/json/bots")
        return self.assert_json_success(result)["bots"][0]

    def test_update_api_key(self) -> None:
        self.login("hamlet")
        self.create_bot()
        bot = self.get_bot()
        old_api_key = bot["api_key"]
        email = "hambot-bot@zulip.testserver"
        result = self.client_post(f"/json/bots/{self.get_bot_user(email).id}/api_key/regenerate")
        new_api_key = self.assert_json_success(result)["api_key"]
        self.assertNotEqual(old_api_key, new_api_key)
        bot = self.get_bot()
        self.assertEqual(new_api_key, bot["api_key"])

    def test_update_api_key_for_invalid_user(self) -> None:
        self.login("hamlet")
        invalid_user_id = 1000
        result = self.client_post(f"/json/bots/{invalid_user_id}/api_key/regenerate")
        self.assert_json_error(result, "No such bot")

    def test_add_bot_with_bot_type_default(self) -> None:
        bot_email = "hambot-bot@zulip.testserver"
        bot_realm = get_realm("zulip")

        self.login("hamlet")
        self.assert_num_bots_equal(0)
        self.create_bot(bot_type=UserProfile.DEFAULT_BOT)
        self.assert_num_bots_equal(1)

        profile = get_user(bot_email, bot_realm)
        self.assertEqual(profile.bot_type, UserProfile.DEFAULT_BOT)

    def test_add_bot_with_bot_type_incoming_webhook(self) -> None:
        bot_email = "hambot-bot@zulip.testserver"
        bot_realm = get_realm("zulip")

        self.login("hamlet")
        self.assert_num_bots_equal(0)
        self.create_bot(bot_type=UserProfile.INCOMING_WEBHOOK_BOT)
        self.assert_num_bots_equal(1)

        profile = get_user(bot_email, bot_realm)
        self.assertEqual(profile.bot_type, UserProfile.INCOMING_WEBHOOK_BOT)

    def test_add_bot_with_bot_type_invalid(self) -> None:
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
            "bot_type": 7,
        }

        self.login("hamlet")
        self.assert_num_bots_equal(0)
        result = self.client_post("/json/bots", bot_info)
        self.assert_num_bots_equal(0)
        self.assert_json_error(result, "Invalid bot type")

    def check_user_can_create_bot(
        self, user: str, bot_name: str, bot_type: int, error_msg: Optional["str"] = None
    ) -> None:
        bot_info = {
            "full_name": bot_name,
            "short_name": bot_name,
            "bot_type": bot_type,
        }
        bot_email = f"{bot_name}-bot@zulip.testserver"
        bot_realm = get_realm("zulip")
        self.login(user)
        result = self.client_post("/json/bots", bot_info)
        if error_msg is not None:
            self.assert_json_error(result, error_msg)
        else:
            self.assert_json_success(result)
            profile = get_user(bot_email, bot_realm)
            self.assertEqual(profile.bot_type, bot_type)
            self.assertEqual(profile.bot_owner, self.example_user(user))

    def test_can_create_write_only_bots_group(self) -> None:
        """
        The `can_create_write_only_bots_group` realm setting works properly.
        """
        realm = get_realm("zulip")
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")

        administrators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.ADMINISTRATORS, realm_for_sharding=realm, is_system_group=True
        )
        moderators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MODERATORS, realm_for_sharding=realm, is_system_group=True
        )
        members_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MEMBERS, realm_for_sharding=realm, is_system_group=True
        )

        do_change_realm_permission_group_setting(
            realm,
            "can_create_bots_group",
            administrators_system_group,
            acting_user=None,
        )

        do_change_realm_permission_group_setting(
            realm,
            "can_create_write_only_bots_group",
            members_system_group,
            acting_user=None,
        )

        self.check_user_can_create_bot("hamlet", "testbot-1", UserProfile.INCOMING_WEBHOOK_BOT)
        self.check_user_can_create_bot(
            "polonius", "testbot-2", UserProfile.INCOMING_WEBHOOK_BOT, "Not allowed for guest users"
        )

        do_change_realm_permission_group_setting(
            realm,
            "can_create_write_only_bots_group",
            moderators_system_group,
            acting_user=None,
        )
        self.check_user_can_create_bot("shiva", "testbot-3", UserProfile.INCOMING_WEBHOOK_BOT)
        self.check_user_can_create_bot("iago", "testbot-4", UserProfile.INCOMING_WEBHOOK_BOT)
        self.check_user_can_create_bot(
            "hamlet", "testbot-5", UserProfile.INCOMING_WEBHOOK_BOT, "Insufficient permission"
        )

        do_change_realm_permission_group_setting(
            realm,
            "can_create_write_only_bots_group",
            administrators_system_group,
            acting_user=None,
        )
        self.check_user_can_create_bot("iago", "testbot-5", UserProfile.INCOMING_WEBHOOK_BOT)
        self.check_user_can_create_bot(
            "shiva", "testbot-6", UserProfile.INCOMING_WEBHOOK_BOT, "Insufficient permission"
        )

        # Test for checking setting for non-system user group.
        user_group = check_add_user_group(
            realm, "new_group", [hamlet, cordelia], acting_user=hamlet
        )
        do_change_realm_permission_group_setting(
            realm, "can_create_write_only_bots_group", user_group, acting_user=None
        )

        # Hamlet and Cordelia are in the allowed user group, so can create bots.
        self.check_user_can_create_bot("hamlet", "testbot-6", UserProfile.INCOMING_WEBHOOK_BOT)
        self.check_user_can_create_bot("cordelia", "testbot-7", UserProfile.INCOMING_WEBHOOK_BOT)

        # Shiva is not in the allowed user group, so cannot create bots.
        self.check_user_can_create_bot(
            "shiva", "testbot-8", UserProfile.INCOMING_WEBHOOK_BOT, "Insufficient permission"
        )
        # Iago is not in `can_create_write_only_bots_group` but is in `can_create_bots_group`,
        # so can create any bot.
        self.check_user_can_create_bot("iago", "testbot-8", UserProfile.INCOMING_WEBHOOK_BOT)

        # Test for checking the setting for anonymous user group.
        anonymous_user_group = self.create_or_update_anonymous_group_for_setting(
            [hamlet],
            [administrators_system_group],
        )
        do_change_realm_permission_group_setting(
            realm,
            "can_create_write_only_bots_group",
            anonymous_user_group,
            acting_user=None,
        )

        # Hamlet is the direct member of the anonymous user group, so can create bots.
        self.check_user_can_create_bot("hamlet", "testbot-9", UserProfile.INCOMING_WEBHOOK_BOT)
        # Iago is in the `administrators_system_group` subgroup, so can create bots.
        self.check_user_can_create_bot("iago", "testbot-10", UserProfile.INCOMING_WEBHOOK_BOT)
        # Shiva is not in the anonymous user group, so cannot create bots.
        self.check_user_can_create_bot(
            "shiva", "testbot-11", UserProfile.INCOMING_WEBHOOK_BOT, "Insufficient permission"
        )

        do_change_realm_permission_group_setting(
            realm,
            "can_create_write_only_bots_group",
            moderators_system_group,
            acting_user=None,
        )

        # Iago is in `can_create_bots_group`, so can create any bot.
        self.check_user_can_create_bot("iago", "testbot-11", UserProfile.DEFAULT_BOT)
        self.check_user_can_create_bot("iago", "testbot-12", UserProfile.INCOMING_WEBHOOK_BOT)
        # Shiva is only in `can_create_write_only_bots_group`, so can only create
        # "INCOMING_WEBHOOK_BOT".
        self.check_user_can_create_bot(
            "shiva", "testbot-13", UserProfile.DEFAULT_BOT, "Insufficient permission"
        )
        self.check_user_can_create_bot("shiva", "testbot-13", UserProfile.INCOMING_WEBHOOK_BOT)
        # Hamlet is in neither of the group, so cannot create any bot.
        self.check_user_can_create_bot(
            "hamlet", "testbot-14", UserProfile.DEFAULT_BOT, "Insufficient permission"
        )
        self.check_user_can_create_bot(
            "hamlet", "testbot-14", UserProfile.INCOMING_WEBHOOK_BOT, "Insufficient permission"
        )

    def test_can_create_bots_group(self) -> None:
        """
        The `can_create_bots_group` realm setting works properly.
        """
        realm = get_realm("zulip")
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")

        administrators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.ADMINISTRATORS, realm_for_sharding=realm, is_system_group=True
        )
        moderators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MODERATORS, realm_for_sharding=realm, is_system_group=True
        )
        members_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MEMBERS, realm_for_sharding=realm, is_system_group=True
        )

        do_change_realm_permission_group_setting(
            realm,
            "can_create_bots_group",
            members_system_group,
            acting_user=None,
        )

        self.check_user_can_create_bot("hamlet", "testbot-1", UserProfile.DEFAULT_BOT)
        self.check_user_can_create_bot(
            "polonius", "testbot-2", UserProfile.DEFAULT_BOT, "Not allowed for guest users"
        )

        do_change_realm_permission_group_setting(
            realm,
            "can_create_bots_group",
            moderators_system_group,
            acting_user=None,
        )
        self.check_user_can_create_bot("shiva", "testbot-3", UserProfile.DEFAULT_BOT)
        self.check_user_can_create_bot("iago", "testbot-4", UserProfile.DEFAULT_BOT)
        self.check_user_can_create_bot(
            "hamlet", "testbot-5", UserProfile.DEFAULT_BOT, "Insufficient permission"
        )

        do_change_realm_permission_group_setting(
            realm,
            "can_create_bots_group",
            administrators_system_group,
            acting_user=None,
        )
        self.check_user_can_create_bot("iago", "testbot-5", UserProfile.DEFAULT_BOT)
        self.check_user_can_create_bot(
            "shiva", "testbot-6", UserProfile.DEFAULT_BOT, "Insufficient permission"
        )

        # Test for checking setting for non-system user group.
        user_group = check_add_user_group(
            realm, "new_group", [hamlet, cordelia], acting_user=hamlet
        )
        do_change_realm_permission_group_setting(
            realm, "can_create_bots_group", user_group, acting_user=None
        )

        # Hamlet and Cordelia are in the allowed user group, so can create bots.
        self.check_user_can_create_bot("hamlet", "testbot-6", UserProfile.DEFAULT_BOT)
        self.check_user_can_create_bot("cordelia", "testbot-7", UserProfile.DEFAULT_BOT)

        # Iago is not in the allowed user group, so cannot create bots.
        self.check_user_can_create_bot(
            "iago", "testbot-8", UserProfile.DEFAULT_BOT, "Insufficient permission"
        )

        # Test for checking the setting for anonymous user group.
        anonymous_user_group = self.create_or_update_anonymous_group_for_setting(
            [hamlet],
            [administrators_system_group],
        )
        do_change_realm_permission_group_setting(
            realm,
            "can_create_bots_group",
            anonymous_user_group,
            acting_user=None,
        )

        # Hamlet is the direct member of the anonymous user group, so can create bots.
        self.check_user_can_create_bot("hamlet", "testbot-8", UserProfile.DEFAULT_BOT)
        # Iago is in the `administrators_system_group` subgroup, so can create bots.
        self.check_user_can_create_bot("iago", "testbot-9", UserProfile.DEFAULT_BOT)
        # Shiva is not in the anonymous user group, so cannot create bots.
        self.check_user_can_create_bot(
            "shiva", "testbot-10", UserProfile.DEFAULT_BOT, "Insufficient permission"
        )

    def test_reactivating_bot_with_deactivated_owner(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "Test bot",
            "short_name": "testbot",
            "bot_type": "1",
        }
        result = self.client_post("/json/bots", bot_info)
        bot_id = result.json()["user_id"]

        test_bot = UserProfile.objects.get(id=bot_id, is_bot=True)
        private_stream = self.make_stream("private_stream", invite_only=True)
        public_stream = self.make_stream("public_stream")
        self.subscribe(test_bot, "private_stream")
        self.subscribe(self.example_user("hamlet"), "private_stream")
        self.subscribe(test_bot, "public_stream")
        self.subscribe(self.example_user("hamlet"), "public_stream")

        private_stream_test = self.make_stream("private_stream_test", invite_only=True)
        self.subscribe(self.example_user("iago"), "private_stream_test")
        self.subscribe(test_bot, "private_stream_test")

        api_key = test_bot.api_key
        do_deactivate_user(test_bot, acting_user=None)

        # Reactivating a bot whose owner is active keeps its API key.
        result = self.client_post(f"/json/users/{bot_id}/reactivate")
        self.assert_json_success(result)
        test_bot.refresh_from_db()
        self.assertEqual(test_bot.api_key, api_key)
        do_deactivate_user(test_bot, acting_user=None)

        # Deactivate the bot owner
        do_deactivate_user(self.example_user("hamlet"), acting_user=None)

        self.login("iago")
        with self.capture_send_event_calls(expected_num_events=7) as events:
            result = self.client_post(f"/json/users/{bot_id}/reactivate")
        self.assert_json_success(result)
        test_bot = UserProfile.objects.get(id=bot_id, is_bot=True)
        assert test_bot.bot_owner is not None
        self.assertEqual(test_bot.bot_owner.id, self.example_user("iago").id)
        self.assertNotEqual(test_bot.api_key, api_key)

        # There is no realm_bot delete event, since the previous
        # owner is deactivated.
        self.assertEqual(events[0]["event"]["type"], "realm_user")
        self.assertEqual(events[0]["event"]["person"], {"user_id": bot_id, "is_active": True})
        self.assertEqual(events[1]["event"]["type"], "realm_user")
        self.assertEqual(
            events[1]["event"]["person"],
            {"user_id": bot_id, "bot_owner_id": self.example_user("iago").id},
        )
        for event in events[2:5]:
            self.assertEqual(event["event"]["type"], "subscription")
            self.assertEqual(event["event"]["op"], "peer_add")
        for event in events[5:]:
            self.assertEqual(event["event"]["type"], "user_group")
            self.assertEqual(event["event"]["op"], "add_members")

        self.assertTrue(
            Subscription.objects.filter(
                user_profile=test_bot, recipient__type_id=private_stream.id, active=True
            ).exists()
        )
        self.assertTrue(
            Subscription.objects.filter(
                user_profile=test_bot, recipient__type_id=private_stream_test.id, active=True
            ).exists()
        )
        self.assertTrue(
            Subscription.objects.filter(
                user_profile=test_bot, recipient__type_id=public_stream.id, active=True
            ).exists()
        )

    def test_patch_bot_full_name(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_info = {
            "full_name": "Fred",
        }
        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_success(result)

        bot = self.get_bot()
        self.assertEqual("Fred", bot["full_name"])

    def test_patch_bot_full_name_in_use(self) -> None:
        self.login("hamlet")

        original_name = "The Bot of Hamlet"

        bot_info = {
            "full_name": original_name,
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        bot_email = "hambot-bot@zulip.testserver"
        bot = self.get_bot_user(bot_email)
        url = f"/json/bots/{bot.id}"

        # It doesn't matter whether a name is taken by a human
        # or a bot, we can't use it.
        already_taken_name = self.example_user("cordelia").full_name

        bot_info = {
            "full_name": already_taken_name,
        }
        result = self.client_patch(url, bot_info)
        self.assert_json_error(result, "Name is already in use.")

        # We can use our own name (with extra whitespace), and the
        # server should silently do nothing.
        original_name_with_padding = "   " + original_name + " "
        bot_info = {
            "full_name": original_name_with_padding,
        }
        result = self.client_patch(url, bot_info)
        self.assert_json_success(result)

        bot = self.get_bot_user(bot_email)
        self.assertEqual(bot.full_name, original_name)

        # And let's do a sanity check with an actual name change
        # after our various attempts that either failed or did
        # nothing.
        bot_info = {
            "full_name": "Hal",
        }
        result = self.client_patch(url, bot_info)
        self.assert_json_success(result)

        bot = self.get_bot_user(bot_email)
        self.assertEqual(bot.full_name, "Hal")

    def test_patch_bot_full_name_non_bot(self) -> None:
        self.login("iago")
        bot_info = {
            "full_name": "Fred",
        }
        result = self.client_patch("/json/bots/{}".format(self.example_user("hamlet").id), bot_info)
        self.assert_json_error(result, "No such bot")

    def test_patch_bot_short_name(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        email = "hambot-bot@zulip.testserver"
        bot = self.get_bot_user(email)

        # Bot owner can change short_name
        bot_info = {
            "short_name": "newbot",
        }
        result = self.client_patch(f"/json/bots/{bot.id}", bot_info)
        self.assert_json_success(result)

        bot.refresh_from_db()
        self.assertEqual(bot.email, "newbot-bot@zulip.testserver")

    def test_patch_bot_short_name_admin(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        email = "hambot-bot@zulip.testserver"
        bot = self.get_bot_user(email)

        # Admin can change any bot's short_name
        self.login("iago")
        bot_info = {
            "short_name": "adminchanged",
        }
        result = self.client_patch(f"/json/bots/{bot.id}", bot_info)
        self.assert_json_success(result)

        bot.refresh_from_db()
        self.assertEqual(bot.email, "adminchanged-bot@zulip.testserver")

    def test_patch_bot_short_name_unauthorized(self) -> None:
        self.login("hamlet")
        self.create_bot()
        email = "hambot-bot@zulip.testserver"
        bot = self.get_bot_user(email)

        # Non-owner, non-admin cannot change
        self.login("cordelia")
        bot_info = {
            "short_name": "unauthorized",
        }
        result = self.client_patch(f"/json/bots/{bot.id}", bot_info)
        self.assert_json_error(result, "Insufficient permission")

    def test_patch_bot_short_name_duplicate(self) -> None:
        self.login("hamlet")
        # Create first bot
        bot_info = {
            "full_name": "Bot 1",
            "short_name": "bot1",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        # Create second bot
        bot_info = {
            "full_name": "Bot 2",
            "short_name": "bot2",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot2 = self.get_bot_user("bot2-bot@zulip.testserver")

        # Try to change bot2's short_name to bot1's
        bot_info = {
            "short_name": "bot1",
        }
        result = self.client_patch(f"/json/bots/{bot2.id}", bot_info)
        self.assert_json_error(result, "Email address already in use")

    def test_patch_bot_short_name_invalid(self) -> None:
        self.login("hamlet")
        self.create_bot()
        email = "hambot-bot@zulip.testserver"
        bot = self.get_bot_user(email)

        # Empty short_name should fail
        bot_info = {
            "short_name": "",
        }
        result = self.client_patch(f"/json/bots/{bot.id}", bot_info)
        self.assert_json_error(result, "Bad name or username")

    def test_patch_bot_short_name_no_change(self) -> None:
        self.login("hamlet")
        self.create_bot()
        email = "hambot-bot@zulip.testserver"
        bot = self.get_bot_user(email)

        # Changing to the same short_name should be a no-op
        bot_info = {
            "short_name": "hambot",
        }
        result = self.client_patch(f"/json/bots/{bot.id}", bot_info)
        self.assert_json_success(result)

        bot.refresh_from_db()
        self.assertEqual(bot.email, "hambot-bot@zulip.testserver")

    def test_patch_bot_short_name_invalid_fake_email_domain(self) -> None:
        self.login("hamlet")
        # Create bot first without the invalid domain setting
        self.create_bot()
        email = "hambot-bot@zulip.testserver"
        bot = self.get_bot_user(email)

        # Now try to change short_name with invalid FAKE_EMAIL_DOMAIN
        with override_settings(
            FAKE_EMAIL_DOMAIN="invaliddomain", REALM_HOSTS={"zulip": "127.0.0.1"}
        ):
            bot_info = {
                "short_name": "newbot",
            }
            result = self.client_patch(f"/json/bots/{bot.id}", bot_info)
            error_message = (
                "Can't change bot email until FAKE_EMAIL_DOMAIN is correctly configured.\n"
                "Please contact your server administrator."
            )
            self.assert_json_error(result, error_message)

    def test_patch_bot_owner(self) -> None:
        self.login("hamlet")
        hamlet = self.example_user("hamlet")
        othello = self.example_user("othello")

        bot_info: dict[str, object] = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_info = {
            "bot_owner_id": othello.id,
        }
        email = "hambot-bot@zulip.testserver"
        bot = self.get_bot_user(email)

        # A bot's owner cannot transfer ownership unless they are an
        # organization administrator.
        result = self.client_patch(f"/json/bots/{bot.id}", bot_info)
        self.assert_json_error(result, "Must be an organization administrator")
        bot.refresh_from_db()
        self.assertEqual(bot.bot_owner, hamlet)

        self.login("iago")
        result = self.client_patch(f"/json/bots/{bot.id}", bot_info)
        self.assert_json_success(result)

        # Test bot's owner has been changed successfully.
        self.assertEqual(self.get_bot_user(email).bot_owner, othello)

        self.login("othello")
        bot_dict = self.get_bot()
        self.assertEqual("The Bot of Hamlet", bot_dict["full_name"])

    def test_patch_bot_owner_bad_user_id(self) -> None:
        self.login("iago")
        self.create_bot()
        self.assert_num_bots_equal(1)

        email = "hambot-bot@zulip.testserver"
        profile = get_user("hambot-bot@zulip.testserver", get_realm("zulip"))

        bad_bot_owner_id = 999999
        bot_info = {
            "bot_owner_id": bad_bot_owner_id,
        }
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_error(result, "Failed to change owner, no such user")
        profile = get_user("hambot-bot@zulip.testserver", get_realm("zulip"))
        self.assertEqual(profile.bot_owner, self.example_user("iago"))

    def test_patch_bot_owner_deactivated(self) -> None:
        self.login("iago")
        self.create_bot()
        self.assert_num_bots_equal(1)

        target_user_profile = self.example_user("othello")
        do_deactivate_user(target_user_profile, acting_user=None)
        target_user_profile = self.example_user("othello")
        self.assertFalse(target_user_profile.is_active)
        bot_info = {
            "bot_owner_id": self.example_user("othello").id,
        }

        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_error(result, "Failed to change owner, user is deactivated")
        profile = self.get_bot_user(email)
        self.assertEqual(profile.bot_owner, self.example_user("iago"))

    def test_patch_bot_owner_must_be_in_same_realm(self) -> None:
        self.login("iago")
        self.create_bot()
        self.assert_num_bots_equal(1)

        bot_info = {
            "bot_owner_id": self.mit_user("starnine").id,
        }

        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_error(result, "Failed to change owner, no such user")
        profile = self.get_bot_user(email)
        self.assertEqual(profile.bot_owner, self.example_user("iago"))

    def test_patch_bot_owner_noop(self) -> None:
        self.login("hamlet")
        self.create_bot()
        self.assert_num_bots_equal(1)

        bot_info = {
            "bot_owner_id": self.example_user("hamlet").id,
        }

        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)

        # Check that we're still the owner
        self.assert_json_success(result)
        profile = self.get_bot_user(email)
        self.assertEqual(profile.bot_owner, self.example_user("hamlet"))

    def test_patch_bot_owner_a_bot(self) -> None:
        self.login("iago")
        self.create_bot()
        self.assert_num_bots_equal(1)

        bot_info: dict[str, object] = {
            "full_name": "Another Bot of Hamlet",
            "short_name": "hamelbot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        bot_info = {
            "bot_owner_id": self.get_bot_user("hamelbot-bot@zulip.testserver").id,
        }
        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_error(result, "Failed to change owner, bots can't own other bots")
        profile = get_user(email, get_realm("zulip"))
        self.assertEqual(profile.bot_owner, self.example_user("iago"))

    def test_patch_bot_owner_notification(self) -> None:
        hamlet = self.example_user("hamlet")
        iago = self.example_user("iago")
        othello = self.example_user("othello")
        self.login("hamlet")
        self.create_bot()
        bot = self.get_bot_user("hambot-bot@zulip.testserver")
        bot_mention = f"@_**{bot.full_name}|{bot.id}**"
        new_api_key_text = (
            "You can [generate a new API key](/help/manage-a-bot#get-a-bots-api-key) "
            "to revoke their access, but any integrations using the current key will "
            "stop working until they're updated."
        )

        self.login("iago")
        result = self.client_patch(f"/json/bots/{bot.id}", {"bot_owner_id": othello.id})
        self.assert_json_success(result)
        bot.refresh_from_db()
        self.assertEqual(bot.bot_owner, othello)
        message = most_recent_message(othello)
        self.assertEqual(message.sender.email, "notification-bot@zulip.com")
        self.assertEqual(
            message.content,
            f"@_**{iago.full_name}|{iago.id}** made you the owner of {bot_mention}.\n\n"
            f"The bot's previous owner, @_**{hamlet.full_name}|{hamlet.id}**, "
            f"may still have a copy of its API key. {new_api_key_text}",
        )

        do_change_bot_owner(bot, iago, acting_user=iago)
        message = most_recent_message(iago)
        self.assertEqual(message.sender.email, "notification-bot@zulip.com")
        self.assertEqual(
            message.content,
            f"You are now the owner of {bot_mention}.\n\n"
            f"The bot's previous owner, @_**{othello.full_name}|{othello.id}**, "
            f"may still have a copy of its API key. {new_api_key_text}",
        )

        # Legacy bots may not have a previous owner.
        bot.bot_owner = None
        bot.save()
        do_change_bot_owner(bot, hamlet, acting_user=iago)
        message = most_recent_message(hamlet)
        self.assertEqual(
            message.content,
            f"@_**{iago.full_name}|{iago.id}** made you the owner of {bot_mention}.",
        )

        bot.bot_owner = None
        bot.save()
        last_message_id = most_recent_message(iago).id
        do_change_bot_owner(bot, iago, acting_user=iago)
        self.assertEqual(most_recent_message(iago).id, last_message_id)

    def test_patch_bot_owner_of_bot_with_can_create_users(self) -> None:
        """
        can_create_users is granted to organizations upon approval, and thus
        should be thought of as something that only organization owners should
        have control over.
        """
        cordelia = self.example_user("cordelia")

        self.login("hamlet")
        self.create_bot()

        bot_realm = get_realm("zulip")
        bot_email = "hambot-bot@zulip.testserver"
        bot_user = get_user(bot_email, bot_realm)

        do_change_can_create_users(bot_user, True)

        self.logout()
        # iago is an ordinary organization administrator, and thus doesn't have
        # sufficient permissions to change ownership of this bot.
        self.login("iago")
        bot_info = {
            "bot_owner_id": cordelia.id,
        }
        result = self.client_patch(f"/json/bots/{bot_user.id}", bot_info)
        self.assert_json_error(
            result,
            "Must be an organization owner",
        )

        self.logout()
        # desdemona is the organization owner and should be allowed to change the bot's ownership.
        self.login("desdemona")
        result = self.client_patch(f"/json/bots/{bot_user.id}", bot_info)
        self.assert_json_success(result)

        bot_user.refresh_from_db()
        self.assertEqual(bot_user.bot_owner, cordelia)

    def test_patch_bot_owner_with_private_streams(self) -> None:
        self.login("iago")
        hamlet = self.example_user("hamlet")
        self.create_bot()

        bot_realm = get_realm("zulip")
        bot_email = "hambot-bot@zulip.testserver"
        bot_user = get_user(bot_email, bot_realm)

        private_stream = self.make_stream("private_stream", invite_only=True)
        public_stream = self.make_stream("public_stream")
        self.subscribe(bot_user, "private_stream")
        self.subscribe(self.example_user("iago"), "private_stream")
        self.subscribe(bot_user, "public_stream")
        self.subscribe(self.example_user("iago"), "public_stream")

        private_stream_test = self.make_stream("private_stream_test", invite_only=True)
        self.subscribe(self.example_user("hamlet"), "private_stream_test")
        self.subscribe(bot_user, "private_stream_test")

        bot_info = {
            "bot_owner_id": hamlet.id,
        }
        result = self.client_patch(f"/json/bots/{bot_user.id}", bot_info)
        self.assert_json_success(result)
        bot_user = get_user(bot_email, bot_realm)
        assert bot_user.bot_owner is not None
        self.assertEqual(bot_user.bot_owner.id, hamlet.id)

        assert private_stream.recipient_id is not None
        self.assertTrue(
            Subscription.objects.filter(
                user_profile=bot_user, recipient_id=private_stream.recipient_id, active=True
            ).exists()
        )
        assert private_stream_test.recipient_id is not None
        self.assertTrue(
            Subscription.objects.filter(
                user_profile=bot_user, recipient_id=private_stream_test.recipient_id, active=True
            ).exists()
        )
        assert public_stream.recipient_id is not None
        self.assertTrue(
            Subscription.objects.filter(
                user_profile=bot_user, recipient_id=public_stream.recipient_id, active=True
            ).exists()
        )

    def test_patch_bot_avatar(self) -> None:
        self.login("hamlet")
        bot_realm = get_realm("zulip")
        do_set_realm_property(
            bot_realm, "default_avatar_source", UserProfile.AVATAR_FROM_JDENTICON, acting_user=None
        )
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        bot_email = "hambot-bot@zulip.testserver"
        profile = get_user(bot_email, bot_realm)
        self.assertEqual(profile.avatar_source, UserProfile.AVATAR_FROM_JDENTICON)
        self.assertTrue(os.path.exists(avatar_disk_path(profile)))

        email = "hambot-bot@zulip.testserver"
        # Try error case first (too many files):
        with get_test_image_file("img.png") as fp1, get_test_image_file("img.gif") as fp2:
            result = self.client_patch_multipart(
                f"/json/bots/{self.get_bot_user(email).id}", dict(file1=fp1, file2=fp2)
            )
        self.assert_json_error(result, "You may only upload one file at a time")

        profile = get_user(bot_email, bot_realm)
        self.assertEqual(profile.avatar_version, 1)

        # HAPPY PATH
        with get_test_image_file("img.png") as fp:
            result = self.client_patch_multipart(
                f"/json/bots/{self.get_bot_user(email).id}", dict(file=fp)
            )
            profile = get_user(bot_email, bot_realm)
            self.assertEqual(profile.avatar_version, 2)
            # Make sure that avatar image that we've uploaded is same with avatar image in the server
            self.assertTrue(
                filecmp.cmp(fp.name, os.path.splitext(avatar_disk_path(profile))[0] + ".original")
            )
        self.assert_json_success(result)

        self.assertEqual(profile.avatar_source, UserProfile.AVATAR_FROM_USER)
        self.assertTrue(os.path.exists(avatar_disk_path(profile)))

        # Verify Bot's avatar when realm's default avatar source is Gravatar.
        do_set_realm_property(
            bot_realm, "default_avatar_source", UserProfile.AVATAR_FROM_GRAVATAR, acting_user=None
        )
        bot_info = {
            "full_name": "Bot with gravatar",
            "short_name": "gravatar",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        bot_email = "gravatar-bot@zulip.testserver"
        profile = get_user(bot_email, bot_realm)
        self.assertEqual(profile.avatar_source, UserProfile.AVATAR_FROM_GRAVATAR)

    def test_patch_bot_to_stream(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_info = {
            "default_sending_stream": "Denmark",
        }
        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_success(result)

        bot = self.get_bot()
        self.assertEqual("Denmark", bot["default_sending_stream"])

    def test_patch_bot_to_stream_not_subscribed(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_info = {
            "default_sending_stream": "Rome",
        }
        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_success(result)

        bot = self.get_bot()
        self.assertEqual("Rome", bot["default_sending_stream"])

    def test_patch_bot_to_stream_none(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_info = {
            "default_sending_stream": "",
        }
        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_success(result)

        bot_email = "hambot-bot@zulip.testserver"
        bot_realm = get_realm("zulip")
        default_sending_stream = get_user(bot_email, bot_realm).default_sending_stream
        self.assertEqual(None, default_sending_stream)

        bot = self.get_bot()
        self.assertEqual(None, bot["default_sending_stream"])

    def test_patch_bot_role(self) -> None:
        self.login("desdemona")

        email = "default-bot@zulip.com"
        user_profile = self.get_bot_user(email)

        do_change_user_role(
            user_profile, UserProfile.ROLE_MEMBER, acting_user=user_profile, notify=False
        )

        req = dict(role=UserProfile.ROLE_GUEST)

        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", req)
        self.assert_json_success(result)

        user_profile = self.get_bot_user(email)
        self.assertEqual(user_profile.role, UserProfile.ROLE_GUEST)

        # Test for not allowing a non-owner user to make assign a bot an owner role
        desdemona = self.example_user("desdemona")
        self.set_user_role(desdemona, UserProfile.ROLE_REALM_ADMINISTRATOR)

        req = dict(role=UserProfile.ROLE_REALM_OWNER)

        result = self.client_patch(f"/json/users/{user_profile.id}", req)
        self.assert_json_error(result, "Must be an organization owner")

        result = self.client_patch(f"/json/bots/{user_profile.id}", req)
        self.assert_json_error(result, "Must be an organization owner")

        # Test for not allowing a non-administrator user to assign a bot an administrator role
        shiva = self.example_user("shiva")
        self.assertEqual(shiva.role, UserProfile.ROLE_MODERATOR)
        self.login_user(shiva)
        do_change_bot_owner(user_profile, shiva, acting_user=None)

        req = dict(role=UserProfile.ROLE_REALM_ADMINISTRATOR)

        result = self.client_patch(f"/json/users/{user_profile.id}", req)
        self.assert_json_error(result, "Must be an organization administrator")

        result = self.client_patch(f"/json/bots/{user_profile.id}", req)
        self.assert_json_error(result, "Must be an organization administrator")

    def test_patch_bot_to_stream_private_allowed(self) -> None:
        self.login("hamlet")
        user_profile = self.example_user("hamlet")
        stream = self.subscribe(user_profile, "Denmark")
        do_change_stream_permission(
            stream,
            invite_only=True,
            history_public_to_subscribers=False,
            is_web_public=False,
            acting_user=user_profile,
        )

        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        bot_info = {
            "default_sending_stream": "Denmark",
        }
        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_success(result)

        bot = self.get_bot()
        self.assertEqual("Denmark", bot["default_sending_stream"])

    def test_patch_bot_to_stream_private_denied(self) -> None:
        self.login("hamlet")
        realm = self.example_user("hamlet").realm
        stream = get_stream("Denmark", realm)
        self.unsubscribe(self.example_user("hamlet"), "Denmark")
        do_change_stream_permission(
            stream,
            invite_only=True,
            history_public_to_subscribers=False,
            is_web_public=False,
            acting_user=self.example_user("hamlet"),
        )

        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        bot_info = {
            "default_sending_stream": "Denmark",
        }
        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_error(result, "Invalid channel name 'Denmark'")

    def test_patch_bot_to_stream_not_found(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_info = {
            "default_sending_stream": "missing",
        }
        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_error(result, "Invalid channel name 'missing'")

    def test_patch_bot_events_register_stream(self) -> None:
        hamlet = self.example_user("hamlet")
        self.login_user(hamlet)
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        email = "hambot-bot@zulip.testserver"
        bot_user = self.get_bot_user(email)
        url = f"/json/bots/{bot_user.id}"

        # Successfully give the bot a default stream.
        stream_name = "Denmark"
        bot_info = dict(default_events_register_stream=stream_name)
        result = self.client_patch(url, bot_info)
        self.assert_json_success(result)

        bot = self.get_bot()
        self.assertEqual(stream_name, bot["default_events_register_stream"])

        # Make sure we are locked out of an unsubscribed private stream.
        # We'll subscribe the bot but not the owner (since the check is
        # on owner).
        stream_name = "private_stream"
        self.make_stream(stream_name, hamlet.realm, invite_only=True)
        self.subscribe(bot_user, stream_name)
        bot_info = dict(default_events_register_stream=stream_name)
        result = self.client_patch(url, bot_info)
        self.assert_json_error_contains(result, "Invalid channel name")

        # Subscribing the owner allows us to patch the stream.
        self.subscribe(hamlet, stream_name)
        bot_info = dict(default_events_register_stream=stream_name)
        result = self.client_patch(url, bot_info)
        self.assert_json_success(result)

        # Make sure the bot cannot create their own default stream.
        url = f"/api/v1/bots/{bot_user.id}"
        result = self.api_patch(bot_user, url, bot_info)
        self.assert_json_error_contains(result, "endpoint does not accept")

    def test_patch_bot_events_register_stream_allowed(self) -> None:
        self.login("hamlet")
        user_profile = self.example_user("hamlet")
        stream = self.subscribe(user_profile, "Denmark")
        do_change_stream_permission(
            stream,
            invite_only=True,
            history_public_to_subscribers=False,
            is_web_public=False,
            acting_user=user_profile,
        )

        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_info = {
            "default_events_register_stream": "Denmark",
        }
        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_success(result)

        bot = self.get_bot()
        self.assertEqual("Denmark", bot["default_events_register_stream"])

    def test_patch_bot_events_register_stream_denied(self) -> None:
        self.login("hamlet")
        realm = self.example_user("hamlet").realm
        stream = get_stream("Denmark", realm)
        self.unsubscribe(self.example_user("hamlet"), "Denmark")
        do_change_stream_permission(
            stream,
            invite_only=True,
            history_public_to_subscribers=False,
            is_web_public=False,
            acting_user=self.example_user("hamlet"),
        )

        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_info = {
            "default_events_register_stream": "Denmark",
        }
        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_error(result, "Invalid channel name 'Denmark'")

    def test_patch_bot_events_register_stream_none(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_info = {
            "default_events_register_stream": "",
        }
        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_success(result)

        bot_email = "hambot-bot@zulip.testserver"
        bot_realm = get_realm("zulip")
        default_events_register_stream = get_user(
            bot_email, bot_realm
        ).default_events_register_stream
        self.assertEqual(None, default_events_register_stream)

        bot = self.get_bot()
        self.assertEqual(None, bot["default_events_register_stream"])

    def test_patch_bot_events_register_stream_not_found(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_info = {
            "default_events_register_stream": "missing",
        }
        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_error(result, "Invalid channel name 'missing'")

    def test_patch_bot_default_all_public_streams_true(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_info = {
            "default_all_public_streams": orjson.dumps(True).decode(),
        }
        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_success(result)

        bot = self.get_bot()
        self.assertEqual(bot["default_all_public_streams"], True)

    def test_patch_bot_default_all_public_streams_false(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_info = {
            "default_all_public_streams": orjson.dumps(False).decode(),
        }
        email = "hambot-bot@zulip.testserver"
        result = self.client_patch(f"/json/bots/{self.get_bot_user(email).id}", bot_info)
        self.assert_json_success(result)

        bot = self.get_bot()
        self.assertEqual(bot["default_all_public_streams"], False)

    def test_patch_bot_via_post(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_info = {
            "full_name": "Fred",
            "method": "PATCH",
        }
        email = "hambot-bot@zulip.testserver"

        with self.assertLogs(level="WARN") as m:
            # Important: We intentionally use the wrong method, post, here.
            result = self.client_post(f"/json/bots/{self.get_bot_user(email).id}", bot_info)

        # TODO: The "method" parameter is not currently tracked as a processed parameter
        # by typed_endpoint. Assert it is returned as an ignored parameter.
        self.assert_json_success(result, ignored_parameters=["method"])

        request_notes = RequestNotes.get_notes(result.wsgi_request)

        self.assertEqual(
            m.output,
            [
                (
                    "WARNING:root:Overriding HTTP method via 'method' parameter: "
                    f"original={result.request['REQUEST_METHOD']}, override={bot_info['method']}, client={request_notes.client_name}"
                )
            ],
        )

        bot = self.get_bot()
        self.assertEqual("Fred", bot["full_name"])

    def test_patch_bogus_bot(self) -> None:
        """Deleting a bogus bot will succeed silently."""
        self.login("hamlet")
        self.create_bot()
        bot_info = {
            "full_name": "Fred",
        }
        invalid_user_id = 1000
        result = self.client_patch(f"/json/bots/{invalid_user_id}", bot_info)
        self.assert_json_error(result, "No such bot")
        self.assert_num_bots_equal(1)

    def test_patch_outgoing_webhook_bot(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
            "bot_type": UserProfile.OUTGOING_WEBHOOK_BOT,
            "payload_url": orjson.dumps("http://foo.bar.com").decode(),
            "interface_type": Service.GENERIC,
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)
        bot_info = {
            "service_payload_url": orjson.dumps("http://foo.bar2.com").decode(),
            "service_interface": Service.SLACK,
        }
        email = "hambot-bot@zulip.testserver"
        bot = self.get_bot_user(email)
        result = self.client_patch(f"/json/bots/{bot.id}", bot_info)
        self.assert_json_success(result)

        [service] = get_bot_services(bot.id)
        self.assertEqual(service.interface, Service.SLACK)
        self.assertEqual(service.base_url, "http://foo.bar2.com")

    def test_patch_outgoing_webhook_bot_interface_only(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
            "bot_type": UserProfile.OUTGOING_WEBHOOK_BOT,
            "payload_url": orjson.dumps("http://foo.bar.com").decode(),
            "interface_type": Service.GENERIC,
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        bot = self.get_bot_user("hambot-bot@zulip.testserver")
        patch_info = {"service_interface": Service.SLACK}
        result = self.client_patch(f"/json/bots/{bot.id}", patch_info)
        self.assert_json_success(result)

        [service] = get_bot_services(bot.id)
        self.assertEqual(service.interface, Service.SLACK)
        self.assertEqual(service.base_url, "http://foo.bar.com")

    def test_patch_outgoing_webhook_bot_invalid_interface_only(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
            "bot_type": UserProfile.OUTGOING_WEBHOOK_BOT,
            "payload_url": orjson.dumps("http://foo.bar.com").decode(),
            "interface_type": Service.GENERIC,
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        bot = self.get_bot_user("hambot-bot@zulip.testserver")
        patch_info = {"service_interface": -1}
        result = self.client_patch(f"/json/bots/{bot.id}", patch_info)
        self.assert_json_error(result, "Invalid interface type")

        [service] = get_bot_services(bot.id)
        self.assertEqual(service.interface, Service.GENERIC)
        self.assertEqual(service.base_url, "http://foo.bar.com")

    def test_patch_outgoing_webhook_bot_url_only_preserves_interface(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
            "bot_type": UserProfile.OUTGOING_WEBHOOK_BOT,
            "payload_url": orjson.dumps("http://foo.bar.com").decode(),
            "interface_type": Service.SLACK,
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        bot = self.get_bot_user("hambot-bot@zulip.testserver")
        patch_info = {"service_payload_url": orjson.dumps("http://foo.bar2.com").decode()}
        result = self.client_patch(f"/json/bots/{bot.id}", patch_info)
        self.assert_json_success(result)

        [service] = get_bot_services(bot.id)
        self.assertEqual(service.base_url, "http://foo.bar2.com")
        self.assertEqual(service.interface, Service.SLACK)

    def test_patch_default_bot_rejects_service_and_config_fields(self) -> None:
        self.login("hamlet")
        self.create_bot()
        bot = self.get_bot_user("hambot-bot@zulip.testserver")

        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"service_interface": Service.SLACK},
        )
        self.assert_json_error(result, "Only outgoing-webhook bots have service_interface.")

        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"service_payload_url": orjson.dumps("http://foo.bar.com").decode()},
        )
        self.assert_json_error(result, "Only outgoing-webhook bots have service_payload_url.")

        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"config_data": orjson.dumps({"key": "value"}).decode()},
        )
        self.assert_json_error(result, "Only embedded and incoming-webhook bots have config_data.")

    def test_patch_embedded_bot_rejects_service_fields(self) -> None:
        self.create_test_bot(
            short_name="embeddedservicebot",
            user_profile=self.example_user("hamlet"),
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="followup",
        )
        bot = self.get_bot_user("embeddedservicebot-bot@zulip.testserver")

        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"service_interface": Service.SLACK},
        )
        self.assert_json_error(result, "Only outgoing-webhook bots have service_interface.")

        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"service_payload_url": orjson.dumps("http://embedded.example.com").decode()},
        )
        self.assert_json_error(result, "Only outgoing-webhook bots have service_payload_url.")

    def test_patch_incoming_webhook_bot_rejects_service_fields(self) -> None:
        self.login("hamlet")
        self.create_bot(
            full_name="My Bot",
            short_name="mybot",
            bot_type=UserProfile.INCOMING_WEBHOOK_BOT,
        )
        bot = self.get_bot_user("mybot-bot@zulip.testserver")

        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"service_interface": Service.SLACK},
        )
        self.assert_json_error(result, "Only outgoing-webhook bots have service_interface.")

        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"service_payload_url": orjson.dumps("http://foo.bar.com").decode()},
        )
        self.assert_json_error(result, "Only outgoing-webhook bots have service_payload_url.")

    def test_patch_outgoing_webhook_bot_rejects_config_data(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "The Bot of Hamlet",
            "short_name": "hambot",
            "bot_type": UserProfile.OUTGOING_WEBHOOK_BOT,
            "payload_url": orjson.dumps("http://foo.bar.com").decode(),
            "interface_type": Service.GENERIC,
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        bot = self.get_bot_user("hambot-bot@zulip.testserver")
        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"config_data": orjson.dumps({"key": "value"}).decode()},
        )
        self.assert_json_error(result, "Only embedded and incoming-webhook bots have config_data.")

    def test_patch_incoming_webhook_bot_config_data_without_integration(self) -> None:
        self.login("hamlet")
        self.create_bot(
            full_name="My Bot",
            short_name="mybot",
            bot_type=UserProfile.INCOMING_WEBHOOK_BOT,
        )
        bot = self.get_bot_user("mybot-bot@zulip.testserver")

        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"config_data": orjson.dumps({"key": "value"}).decode()},
        )
        self.assert_json_success(result)

    @patch("zerver.lib.integrations.INCOMING_WEBHOOK_INTEGRATIONS", test_sample_config_options)
    def test_patch_incoming_webhook_bot_rejects_invalid_config_data(self) -> None:
        self.login("hamlet")
        self.create_bot(
            full_name="My Stripe Bot",
            short_name="my-stripe",
            bot_type=UserProfile.INCOMING_WEBHOOK_BOT,
            service_name="stripe",
            config_data=orjson.dumps({"stripe_api_key": "sample-api-key"}).decode(),
        )
        bot = self.get_bot_user("my-stripe-bot@zulip.testserver")

        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"config_data": orjson.dumps({"stripe_api_key": "_invalid_key"}).decode()},
        )
        self.assert_json_error(
            result,
            "Invalid stripe_api_key value _invalid_key "
            '(stripe_api_key starts with a "_" and is hence invalid.)',
        )

    @patch("zerver.lib.integrations.INCOMING_WEBHOOK_INTEGRATIONS", test_sample_config_options)
    def test_patch_incoming_webhook_bot_rejects_unknown_config_key(self) -> None:
        self.login("hamlet")
        self.create_bot(
            full_name="My Stripe Bot",
            short_name="my-stripe",
            bot_type=UserProfile.INCOMING_WEBHOOK_BOT,
            service_name="stripe",
            config_data=orjson.dumps({"stripe_api_key": "sample-api-key"}).decode(),
        )
        bot = self.get_bot_user("my-stripe-bot@zulip.testserver")

        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {
                "config_data": orjson.dumps(
                    {"stripe_api_key": "sample-api-key", "unexpected": "value"}
                ).decode()
            },
        )
        self.assert_json_error(result, "Unexpected configuration parameters: {'unexpected'}")
        stored_config = get_bot_config(bot)
        self.assertEqual(
            stored_config, {"integration_id": "stripe", "stripe_api_key": "sample-api-key"}
        )

    @patch("zerver.lib.integrations.INCOMING_WEBHOOK_INTEGRATIONS", test_sample_config_options)
    def test_patch_incoming_webhook_bot_change_integration_id_missing_config(self) -> None:
        self.login("hamlet")
        self.create_bot(
            full_name="My Hello Bot",
            short_name="my-hello",
            bot_type=UserProfile.INCOMING_WEBHOOK_BOT,
            service_name="helloworld",
        )
        bot = self.get_bot_user("my-hello-bot@zulip.testserver")

        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"config_data": orjson.dumps({"integration_id": "stripe"}).decode()},
        )
        self.assert_json_error(
            result,
            "Missing configuration parameters: {'stripe_api_key'}",
        )
        self.assertEqual(get_bot_config(bot)["integration_id"], "helloworld")

    @patch("zerver.lib.integrations.INCOMING_WEBHOOK_INTEGRATIONS", test_sample_config_options)
    def test_patch_incoming_webhook_bot_change_integration_id_success(self) -> None:
        self.login("hamlet")
        self.create_bot(
            full_name="My Hello Bot",
            short_name="my-hello",
            bot_type=UserProfile.INCOMING_WEBHOOK_BOT,
            service_name="helloworld",
        )
        bot = self.get_bot_user("my-hello-bot@zulip.testserver")

        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {
                "config_data": orjson.dumps(
                    {"integration_id": "stripe", "stripe_api_key": "sample-api-key"}
                ).decode()
            },
        )
        self.assert_json_success(result)
        stored_config = get_bot_config(bot)
        self.assertEqual(stored_config["integration_id"], "stripe")
        self.assertEqual(stored_config["stripe_api_key"], "sample-api-key")

    @patch("zerver.lib.integrations.INCOMING_WEBHOOK_INTEGRATIONS", test_sample_config_options)
    def test_patch_incoming_webhook_bot_switch_to_integration_without_config_options(
        self,
    ) -> None:
        self.login("hamlet")
        self.create_bot(
            full_name="My Stripe Bot",
            short_name="my-stripe",
            bot_type=UserProfile.INCOMING_WEBHOOK_BOT,
            service_name="stripe",
            config_data=orjson.dumps({"stripe_api_key": "sample-api-key"}).decode(),
        )
        bot = self.get_bot_user("my-stripe-bot@zulip.testserver")

        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"config_data": orjson.dumps({"integration_id": "helloworld"}).decode()},
        )
        self.assert_json_success(result)
        self.assertEqual(get_bot_config(bot), {"integration_id": "helloworld"})

    @patch("zerver.lib.integrations.INCOMING_WEBHOOK_INTEGRATIONS", test_sample_config_options)
    def test_patch_incoming_webhook_bot_integration_id_alone_is_not_a_config_option(
        self,
    ) -> None:
        self.login("hamlet")
        self.create_bot(
            full_name="My Stripe Bot",
            short_name="my-stripe",
            bot_type=UserProfile.INCOMING_WEBHOOK_BOT,
            service_name="stripe",
            config_data=orjson.dumps({"stripe_api_key": "sample-api-key"}).decode(),
        )
        bot = self.get_bot_user("my-stripe-bot@zulip.testserver")

        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"config_data": orjson.dumps({"integration_id": "stripe"}).decode()},
        )
        self.assert_json_success(result)
        self.assertEqual(get_bot_config(bot)["integration_id"], "stripe")

    @patch("zulip_bots.bots.giphy.giphy.GiphyHandler.validate_config")
    def test_patch_embedded_bot_config_data_without_existing_config(
        self, mock_validate_config: MagicMock
    ) -> None:
        self.create_test_bot(
            short_name="embeddedbot",
            user_profile=self.example_user("hamlet"),
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="giphy",
        )
        bot = self.get_bot_user("embeddedbot-bot@zulip.testserver")
        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"config_data": orjson.dumps({"key": "value"}).decode()},
        )
        self.assert_json_success(result)
        self.assertEqual(get_bot_config(bot)["key"], "value")

    def test_patch_embedded_bot_rejects_config_data_when_handler_has_no_config(
        self,
    ) -> None:
        self.create_test_bot(
            short_name="embeddedbot",
            user_profile=self.example_user("hamlet"),
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="converter",
        )
        bot = self.get_bot_user("embeddedbot-bot@zulip.testserver")
        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"config_data": orjson.dumps({"key": "value"}).decode()},
        )
        self.assert_json_error(result, "This embedded bot doesn't use bot config.")
        with self.assertRaises(ConfigError):
            get_bot_config(bot)

    def test_patch_embedded_bot_config_data_without_validate_config(self) -> None:
        # The followup bot has a .conf template but its handler does
        # not define validate_config, so the template alone determines
        # which keys are accepted.
        self.create_test_bot(
            short_name="embeddedbot",
            user_profile=self.example_user("hamlet"),
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="followup",
            config_data=orjson.dumps({"stream": "followup"}).decode(),
        )
        bot = self.get_bot_user("embeddedbot-bot@zulip.testserver")
        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"config_data": orjson.dumps({"stream": "engineering-followup"}).decode()},
        )
        self.assert_json_success(result)
        self.assertEqual(get_bot_config(bot), {"stream": "engineering-followup"})

    def test_patch_embedded_bot_rejects_unknown_config_key_without_validate_config(
        self,
    ) -> None:
        self.create_test_bot(
            short_name="embeddedbot",
            user_profile=self.example_user("hamlet"),
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="followup",
            config_data=orjson.dumps({"stream": "followup"}).decode(),
        )
        bot = self.get_bot_user("embeddedbot-bot@zulip.testserver")
        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"config_data": orjson.dumps({"unexpected": "value"}).decode()},
        )
        self.assert_json_error(result, "Unexpected configuration parameters: {'unexpected'}")
        self.assertEqual(get_bot_config(bot), {"stream": "followup"})

    @patch("zulip_bots.bots.giphy.giphy.GiphyHandler.validate_config")
    def test_patch_embedded_bot_config_data(self, mock_validate_config: MagicMock) -> None:
        self.create_test_bot(
            "test",
            self.example_user("hamlet"),
            full_name="Bot with config data",
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="giphy",
            config_data=orjson.dumps({"key": "12345678"}).decode(),
        )
        bot_info = {"config_data": orjson.dumps({"key": "87654321"}).decode()}
        email = "test-bot@zulip.testserver"
        bot = self.get_bot_user(email)
        result = self.client_patch(f"/json/bots/{bot.id}", bot_info)
        self.assert_json_success(result)
        self.assertEqual(get_bot_config(bot), {"key": "87654321"})

    @patch("zulip_bots.bots.giphy.giphy.GiphyHandler.validate_config")
    def test_patch_embedded_bot_rejects_unknown_config_key(
        self, mock_validate_config: MagicMock
    ) -> None:
        self.create_test_bot(
            "test",
            self.example_user("hamlet"),
            full_name="Bot with config data",
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="giphy",
            config_data=orjson.dumps({"key": "12345678"}).decode(),
        )
        email = "test-bot@zulip.testserver"
        bot = self.get_bot_user(email)
        result = self.client_patch(
            f"/json/bots/{bot.id}",
            {"config_data": orjson.dumps({"unexpected": "value"}).decode()},
        )
        self.assert_json_error(result, "Unexpected configuration parameters: {'unexpected'}")
        self.assertEqual(get_bot_config(bot), {"key": "12345678"})

    @override_settings(BOT_CONFIG_SIZE_LIMIT=20)
    @patch("zulip_bots.bots.giphy.giphy.GiphyHandler.validate_config")
    def test_patch_embedded_bot_config_data_exceeds_size_limit(
        self, mock_validate_config: MagicMock
    ) -> None:
        self.create_test_bot(
            "test",
            self.example_user("hamlet"),
            full_name="Bot with config data",
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="giphy",
            config_data=orjson.dumps({"key": "12345678"}).decode(),
        )
        email = "test-bot@zulip.testserver"
        bot = self.get_bot_user(email)
        bot_info = {"config_data": orjson.dumps({"key": "x" * 30}).decode()}
        result = self.client_patch(f"/json/bots/{bot.id}", bot_info)
        self.assert_json_error(
            result,
            "Cannot store configuration. Request would require 33 characters. "
            "The current configuration size limit is 20 characters.",
        )

    @override_settings(BOT_CONFIG_SIZE_LIMIT=50)
    @patch("zerver.lib.integrations.INCOMING_WEBHOOK_INTEGRATIONS", test_sample_config_options)
    def test_patch_incoming_webhook_bot_config_data_exceeds_size_limit(self) -> None:
        self.login("hamlet")
        self.create_bot(
            full_name="My Stripe Bot",
            short_name="my-stripe",
            bot_type=UserProfile.INCOMING_WEBHOOK_BOT,
            service_name="stripe",
            config_data=orjson.dumps({"stripe_api_key": "sample-api-key"}).decode(),
        )
        bot = self.get_bot_user("my-stripe-bot@zulip.testserver")
        bot_info = {"config_data": orjson.dumps({"stripe_api_key": "x" * 40}).decode()}
        result = self.client_patch(f"/json/bots/{bot.id}", bot_info)
        self.assert_json_error(
            result,
            "Cannot store configuration. Request would require 74 characters. "
            "The current configuration size limit is 50 characters.",
        )

    @override_settings(BOT_CONFIG_SIZE_LIMIT=10)
    @patch("zerver.lib.integrations.INCOMING_WEBHOOK_INTEGRATIONS", test_sample_config_options)
    def test_create_bot_config_data_exceeds_size_limit(self) -> None:
        self.login("hamlet")
        bot_info = self.bot_creation_info(
            bot_type=UserProfile.INCOMING_WEBHOOK_BOT,
            service_name="helloworld",
        )
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_error(
            result,
            "Cannot store configuration. Request would require 24 characters. "
            "The current configuration size limit is 10 characters.",
        )

    def test_outgoing_webhook_invalid_interface(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "Outgoing Webhook test bot",
            "short_name": "outgoingservicebot",
            "bot_type": UserProfile.OUTGOING_WEBHOOK_BOT,
            "payload_url": orjson.dumps("http://127.0.0.1:5002").decode(),
            "interface_type": -1,
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_error(result, "Invalid interface type")

        bot_info["interface_type"] = Service.GENERIC
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

    def test_create_outgoing_webhook_bot(self, **extras: Any) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "Outgoing Webhook test bot",
            "short_name": "outgoingservicebot",
            "bot_type": UserProfile.OUTGOING_WEBHOOK_BOT,
            "payload_url": orjson.dumps("http://127.0.0.1:5002").decode(),
        }
        bot_info.update(extras)
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

        bot_email = "outgoingservicebot-bot@zulip.testserver"
        bot_realm = get_realm("zulip")
        bot = get_user(bot_email, bot_realm)
        [service] = get_bot_services(bot.id)

        self.assertEqual(service.name, "outgoingservicebot")
        self.assertEqual(service.base_url, "http://127.0.0.1:5002")
        self.assertEqual(service.user_profile, bot)

        # invalid URL test case.
        bot_info["payload_url"] = orjson.dumps("http://127.0.0.:5002").decode()
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_error(result, "Invalid payload_url: Value error, Not a URL")

    def test_get_bot_handler(self) -> None:
        # Test for valid service.
        test_service_name = "converter"
        test_bot_handler = get_bot_handler(test_service_name)
        self.assertEqual(
            str(type(test_bot_handler)),
            "<class 'zulip_bots.bots.converter.converter.ConverterHandler'>",
        )

        # Test for invalid service.
        test_service_name = "incorrect_bot_service_foo"
        test_bot_handler = get_bot_handler(test_service_name)
        self.assertEqual(test_bot_handler, None)

    def test_if_each_embedded_bot_service_exists(self) -> None:
        for embedded_bot in EMBEDDED_BOTS:
            self.assertIsNotNone(get_bot_handler(embedded_bot.name))

    def test_outgoing_webhook_interface_type(self) -> None:
        self.login("hamlet")
        bot_info = {
            "full_name": "Outgoing Webhook test bot",
            "short_name": "outgoingservicebot",
            "bot_type": UserProfile.OUTGOING_WEBHOOK_BOT,
            "payload_url": orjson.dumps("http://127.0.0.1:5002").decode(),
            "interface_type": -1,
        }
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_error(result, "Invalid interface type")

        bot_info["interface_type"] = Service.GENERIC
        result = self.client_post("/json/bots", bot_info)
        self.assert_json_success(result)

    def test_create_embedded_bot_with_disabled_embedded_bots(self, **extras: Any) -> None:
        with self.settings(EMBEDDED_BOTS_ENABLED=False):
            self.fail_to_create_test_bot(
                short_name="embeddedservicebot",
                user_profile=self.example_user("hamlet"),
                bot_type=UserProfile.EMBEDDED_BOT,
                service_name="followup",
                config_data=orjson.dumps({"key": "value"}).decode(),
                assert_json_error_msg="Embedded bots are not enabled.",
                **extras,
            )

    @patch("zulip_bots.bots.giphy.giphy.GiphyHandler.validate_config")
    def test_create_embedded_bot(self, mock_validate_config: MagicMock, **extras: Any) -> None:
        bot_config_info = {"key": "value"}
        self.create_test_bot(
            short_name="embeddedservicebot",
            user_profile=self.example_user("hamlet"),
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="giphy",
            config_data=orjson.dumps(bot_config_info).decode(),
            **extras,
        )
        bot_email = "embeddedservicebot-bot@zulip.testserver"
        bot_realm = get_realm("zulip")
        bot = get_user(bot_email, bot_realm)
        [service] = get_bot_services(bot.id)
        bot_config = get_bot_config(bot)
        self.assertEqual(bot_config, bot_config_info)
        self.assertEqual(service.name, "giphy")
        self.assertEqual(service.user_profile, bot)

    def test_get_service_dicts_for_embedded_bot_without_config(self, **extras: Any) -> None:
        self.create_test_bot(
            short_name="embeddedservicebot",
            user_profile=self.example_user("hamlet"),
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="followup",
            **extras,
        )
        bot = self.get_bot_user("embeddedservicebot-bot@zulip.testserver")
        self.assertEqual(
            get_services_for_bot(bot.id),
            [BotServicesEmbedded(service_name="followup", config_data={})],
        )
        self.assertEqual(
            get_service_dicts_for_bots(
                [{"id": bot.id, "bot_type": UserProfile.EMBEDDED_BOT}], bot.realm
            ),
            {bot.id: [{"config_data": {}, "service_name": "followup"}]},
        )

    def test_get_service_dicts_for_embedded_bot_without_service(self, **extras: Any) -> None:
        self.create_test_bot(
            short_name="embeddedservicebot",
            user_profile=self.example_user("hamlet"),
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="followup",
            **extras,
        )
        bot = self.get_bot_user("embeddedservicebot-bot@zulip.testserver")
        Service.objects.filter(user_profile=bot).delete()
        self.assertEqual(get_services_for_bot(bot.id), [])
        self.assertEqual(
            get_service_dicts_for_bots(
                [{"id": bot.id, "bot_type": UserProfile.EMBEDDED_BOT}], bot.realm
            ),
            {bot.id: []},
        )

    def test_create_embedded_bot_with_incorrect_service_name(self, **extras: Any) -> None:
        self.fail_to_create_test_bot(
            short_name="embeddedservicebot",
            user_profile=self.example_user("hamlet"),
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="not_existing_service",
            assert_json_error_msg="Invalid embedded bot name.",
            **extras,
        )

    def test_create_embedded_bot_rejects_config_data_when_handler_has_no_config(
        self, **extras: Any
    ) -> None:
        self.fail_to_create_test_bot(
            short_name="embeddedservicebot",
            user_profile=self.example_user("hamlet"),
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="converter",
            config_data=orjson.dumps({"key": "value"}).decode(),
            assert_json_error_msg="This embedded bot doesn't use bot config.",
            **extras,
        )

    def test_create_embedded_bot_with_config_data(self, **extras: Any) -> None:
        self.create_test_bot(
            short_name="embeddedservicebot",
            user_profile=self.example_user("hamlet"),
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="followup",
            config_data=orjson.dumps({"stream": "followup"}).decode(),
            **extras,
        )
        bot = self.get_bot_user("embeddedservicebot-bot@zulip.testserver")
        self.assertEqual(get_bot_config(bot), {"stream": "followup"})

    def test_create_embedded_bot_rejects_unknown_config_key(self, **extras: Any) -> None:
        self.fail_to_create_test_bot(
            short_name="embeddedservicebot",
            user_profile=self.example_user("hamlet"),
            bot_type=UserProfile.EMBEDDED_BOT,
            service_name="followup",
            config_data=orjson.dumps({"stream": "followup", "unexpected": "value"}).decode(),
            assert_json_error_msg="Unexpected configuration parameters: {'unexpected'}",
            **extras,
        )

    def test_create_embedded_bot_with_invalid_config_value(self, **extras: Any) -> None:
        self.fail_to_create_test_bot(
            short_name="embeddedservicebot",
            user_profile=self.example_user("hamlet"),
            service_name="followup",
            config_data=orjson.dumps({"invalid": ["config", "value"]}).decode(),
            assert_json_error_msg='config_data["invalid"] is not a string',
            **extras,
        )

        # Test to create embedded bot with an incorrect config value
        incorrect_bot_config_info = {"key": "incorrect key"}
        bot_info = {
            "full_name": "Embedded test bot",
            "short_name": "embeddedservicebot3",
            "bot_type": UserProfile.EMBEDDED_BOT,
            "service_name": "giphy",
            "config_data": orjson.dumps(incorrect_bot_config_info).decode(),
        }
        bot_info.update(extras)
        with patch(
            "zulip_bots.bots.giphy.giphy.GiphyHandler.validate_config",
            side_effect=ConfigValidationError,
        ):
            result = self.client_post("/json/bots", bot_info)
        self.assert_json_error(result, "Invalid configuration data!")

    def test_is_cross_realm_bot_email(self) -> None:
        self.assertTrue(is_cross_realm_bot_email("notification-bot@zulip.com"))
        self.assertTrue(is_cross_realm_bot_email("notification-BOT@zulip.com"))
        self.assertFalse(is_cross_realm_bot_email("random-bot@zulip.com"))

        with self.settings(CROSS_REALM_BOT_EMAILS={"random-bot@zulip.com"}):
            self.assertTrue(is_cross_realm_bot_email("random-bot@zulip.com"))
            self.assertFalse(is_cross_realm_bot_email("notification-bot@zulip.com"))

    def test_private_bot_empty_bot_owner_user_ids(self) -> None:
        hamlet = self.example_user("hamlet")
        self.login("hamlet")
        self.create_bot()
        stream = get_stream("Denmark", get_realm("zulip"))
        do_change_stream_permission(
            stream,
            invite_only=True,
            history_public_to_subscribers=False,
            is_web_public=False,
            acting_user=hamlet,
        )

        new_bot = assert_is_not_none(UserProfile.objects.last())
        do_change_default_sending_stream(new_bot, stream, acting_user=hamlet)
        new_bot.bot_owner_id = None
        new_bot.save()

        self.assertEqual(bot_owner_user_ids(new_bot), set())

    @patch("zerver.lib.integrations.INCOMING_WEBHOOK_INTEGRATIONS", test_sample_config_options)
    def test_create_incoming_webhook_bot_with_service_name_and_with_keys(self) -> None:
        self.login("hamlet")
        result = self.create_bot(
            bot_type=UserProfile.INCOMING_WEBHOOK_BOT,
            service_name="stripe",
            config_data=orjson.dumps({"stripe_api_key": "sample-api-key"}).decode(),
        )
        config_data = get_bot_config(UserProfile.objects.get(id=result["user_id"]))
        self.assertEqual(
            config_data, {"integration_id": "stripe", "stripe_api_key": "sample-api-key"}
        )

    @patch("zerver.lib.integrations.INCOMING_WEBHOOK_INTEGRATIONS", test_sample_config_options)
    def test_create_incoming_webhook_bot_with_service_name_and_no_config_options(self) -> None:
        self.login("hamlet")
        result = self.create_bot(
            bot_type=UserProfile.INCOMING_WEBHOOK_BOT, service_name="helloworld"
        )
        config_data = get_bot_config(UserProfile.objects.get(id=result["user_id"]))
        self.assertEqual(config_data, {"integration_id": "helloworld"})

    def test_create_incoming_webhook_bot_without_service_name(self) -> None:
        self.login("hamlet")
        result = self.create_bot(bot_type=UserProfile.INCOMING_WEBHOOK_BOT)
        new_bot = UserProfile.objects.get(id=result["user_id"])
        with self.assertRaises(ConfigError):
            get_bot_config(new_bot)

    @patch("zerver.lib.integrations.INCOMING_WEBHOOK_INTEGRATIONS", test_sample_config_options)
    def test_create_incoming_webhook_bot_with_invalid_service(self) -> None:
        self.login("hamlet")
        for service_config, expected_error_message in [
            (
                {
                    "service_name": "stripe",
                    "config_data": orjson.dumps({"stripe_api_key": "_invalid_key"}).decode(),
                },
                'Invalid stripe_api_key value _invalid_key (stripe_api_key starts with a "_" and is hence invalid.)',
            ),
            ({"service_name": "stripe"}, "Missing configuration parameters: {'stripe_api_key'}"),
            (
                {
                    "service_name": "stripe",
                    "config_data": orjson.dumps(
                        {"stripe_api_key": "sample-api-key", "unexpected": "value"}
                    ).decode(),
                },
                "Unexpected configuration parameters: {'unexpected'}",
            ),
            ({"service_name": "stripes"}, "Invalid integration 'stripes'."),
        ]:
            with self.subTest(expected_error_message):
                bot_info = self.bot_creation_info(
                    bot_type=UserProfile.INCOMING_WEBHOOK_BOT, **service_config
                )
                result = self.client_post("/json/bots", bot_info)
                self.assert_json_error(result, expected_error_message)
                self.assert_num_bots_equal(0)

    def test_get_bot_api_key(self) -> None:
        self.login("hamlet")
        self.create_bot()
        bot = self.get_bot()
        expected_api_key = bot["api_key"]
        email = "hambot-bot@zulip.testserver"
        bot_id = self.get_bot_user(email).id

        result = self.client_get(f"/json/bots/{bot_id}/api_key")
        api_key = self.assert_json_success(result)["api_key"]
        self.assertEqual(api_key, expected_api_key)

        # Admins can also get the bot's api key owned by others.
        self.login("iago")
        result = self.client_get(f"/json/bots/{bot_id}/api_key")
        api_key = self.assert_json_success(result)["api_key"]
        self.assertEqual(api_key, expected_api_key)

        self.login("cordelia")
        result = self.client_get(f"/json/bots/{bot_id}/api_key")
        self.assert_json_error(result, "Insufficient permission")

        # This endpoint can only be used to get a bot's api key.
        self.login("iago")
        invalid_bot_id = self.example_user("cordelia").id
        result = self.client_get(f"/json/bots/{invalid_bot_id}/api_key")
        self.assert_json_error(result, "No such bot")

        invalid_bot_id = 1000
        result = self.client_get(f"/json/bots/{invalid_bot_id}/api_key")
        self.assert_json_error(result, "No such bot")
