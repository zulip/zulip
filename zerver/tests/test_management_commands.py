import fcntl
import os
import re
import tempfile
import uuid
from datetime import timedelta
from email.utils import parseaddr
from typing import Any
from unittest import mock, skipUnless
from unittest.mock import MagicMock, call, patch
from urllib.parse import quote, quote_plus

from django.apps import apps
from django.conf import settings
from django.core import mail
from django.core.mail.message import EmailMultiAlternatives
from django.core.management import call_command, find_commands
from django.core.management.base import BaseCommand, CommandError
from django.db.models import Q
from django.db.models.functions import Lower
from django.test import override_settings
from django.utils.timezone import now as timezone_now
from typing_extensions import override

from confirmation.models import Confirmation, generate_realm_creation_url
from corporate.lib.stripe import BILLING_SUPPORT_EMAIL
from zerver.actions.create_user import do_create_user
from zerver.actions.user_settings import do_change_user_setting
from zerver.lib.management import ZulipBaseCommand, skip_unless_locked
from zerver.lib.test_classes import ZulipTestCase
from zerver.lib.test_helpers import most_recent_message, stdout_suppressed
from zerver.models import (
    IdempotentRequest,
    Realm,
    RealmAuditLog,
    Recipient,
    UserMessage,
    UserProfile,
)
from zerver.models.realm_audit_logs import AuditLogEventType
from zerver.models.realms import get_realm
from zerver.models.streams import get_stream
from zerver.models.users import ExternalAuthID, get_user_profile_by_email
from zilencer.models import PreregistrationRemoteServerBillingUser


class TestWarnNoEmail(ZulipTestCase):
    @override_settings(WARN_NO_EMAIL=True)
    def test_check_send_email(self) -> None:
        with self.assertRaisesRegex(CommandError, "Outgoing email not yet configured, see"):
            call_command("send_test_email", "test@example.com")


class TestZulipBaseCommand(ZulipTestCase):
    @override
    def setUp(self) -> None:
        super().setUp()
        self.zulip_realm = get_realm("zulip")
        self.command = ZulipBaseCommand()

    def test_get_client(self) -> None:
        self.assertEqual(self.command.get_client().name, "ZulipServer")

    def test_get_realm(self) -> None:
        self.assertEqual(self.command.get_realm(dict(realm_id="zulip")), self.zulip_realm)
        self.assertEqual(self.command.get_realm(dict(realm_id=None)), None)
        self.assertEqual(
            self.command.get_realm(dict(realm_id=str(self.zulip_realm.id))), self.zulip_realm
        )
        with self.assertRaisesRegex(CommandError, "There is no realm with id"):
            self.command.get_realm(dict(realm_id="17"))
        with self.assertRaisesRegex(CommandError, "There is no realm with id"):
            self.command.get_realm(dict(realm_id="mit"))

    def test_get_user(self) -> None:
        mit_realm = get_realm("zephyr")
        user_profile = self.example_user("hamlet")
        email = user_profile.delivery_email

        self.assertEqual(self.command.get_user(email, self.zulip_realm), user_profile)
        self.assertEqual(self.command.get_user(email, None), user_profile)

        error_message = f"The realm '{mit_realm}' does not contain a user with email"
        with self.assertRaisesRegex(CommandError, error_message):
            self.command.get_user(email, mit_realm)

        with self.assertRaisesRegex(CommandError, "server does not contain a user with email"):
            self.command.get_user("invalid_email@example.com", None)

        do_create_user(email, "password", mit_realm, "full_name", acting_user=None)

        with self.assertRaisesRegex(CommandError, "server contains multiple users with that email"):
            self.command.get_user(email, None)

    def test_get_user_profile_by_email(self) -> None:
        user_profile = self.example_user("hamlet")
        email = user_profile.delivery_email

        self.assertEqual(get_user_profile_by_email(email), user_profile)

    def get_users_sorted(
        self, options: dict[str, Any], realm: Realm | None, **kwargs: Any
    ) -> list[UserProfile]:
        user_profiles = self.command.get_users(options, realm, **kwargs)
        return sorted(user_profiles, key=lambda x: x.email)

    def sorted_users(self, users: list[UserProfile]) -> list[UserProfile]:
        return sorted(users, key=lambda x: x.email)

    def test_get_users(self) -> None:
        expected_user_profiles = self.sorted_users(
            [
                self.example_user("hamlet"),
                self.example_user("iago"),
            ]
        )

        user_emails = ",".join(u.delivery_email for u in expected_user_profiles)
        user_profiles = self.get_users_sorted(dict(users=user_emails), self.zulip_realm)
        self.assertEqual(user_profiles, expected_user_profiles)
        user_profiles = self.get_users_sorted(dict(users=user_emails), None)
        self.assertEqual(user_profiles, expected_user_profiles)

        expected_user_profiles = self.sorted_users(
            [
                self.mit_user("sipbtest"),
                self.example_user("iago"),
            ]
        )
        user_emails = ",".join(u.delivery_email for u in expected_user_profiles)
        user_profiles = self.get_users_sorted(dict(users=user_emails), None)
        self.assertEqual(user_profiles, expected_user_profiles)
        error_message = f"The realm '{self.zulip_realm}' does not contain a user with email"
        with self.assertRaisesRegex(CommandError, error_message):
            self.command.get_users(dict(users=user_emails), self.zulip_realm)

        self.assertEqual(
            list(self.command.get_users(dict(users=self.example_email("iago")), self.zulip_realm)),
            [self.example_user("iago")],
        )

        self.assertEqual(list(self.command.get_users(dict(users=None), None)), [])

    def test_get_users_with_all_users_argument_enabled(self) -> None:
        expected_user_profiles = self.sorted_users(
            [
                self.example_user("hamlet"),
                self.example_user("iago"),
            ]
        )
        user_emails = ",".join(u.delivery_email for u in expected_user_profiles)
        user_profiles = self.get_users_sorted(
            dict(users=user_emails, all_users=False), self.zulip_realm
        )
        self.assertEqual(user_profiles, expected_user_profiles)
        error_message = "You can't use both -u/--users and -a/--all-users."
        with self.assertRaisesRegex(CommandError, error_message):
            self.command.get_users(dict(users=user_emails, all_users=True), None)

        # Test the default mode excluding bots and deactivated users
        expected_user_profiles = sorted(
            UserProfile.objects.filter(realm=self.zulip_realm, is_active=True, is_bot=False),
            key=lambda x: x.email,
        )
        user_profiles = self.get_users_sorted(
            dict(users=None, all_users=True), self.zulip_realm, is_bot=False
        )
        self.assertEqual(user_profiles, expected_user_profiles)

        # Test the default mode excluding bots and deactivated users
        expected_user_profiles = sorted(
            UserProfile.objects.filter(realm=self.zulip_realm, is_active=True),
            key=lambda x: x.email,
        )
        user_profiles = self.get_users_sorted(dict(users=None, all_users=True), self.zulip_realm)
        self.assertEqual(user_profiles, expected_user_profiles)

        # Test include_deactivated
        expected_user_profiles = sorted(
            UserProfile.objects.filter(realm=self.zulip_realm, is_bot=False), key=lambda x: x.email
        )
        user_profiles = self.get_users_sorted(
            dict(users=None, all_users=True),
            self.zulip_realm,
            is_bot=False,
            include_deactivated=True,
        )
        self.assertEqual(user_profiles, expected_user_profiles)

        error_message = "You have to pass either -u/--users or -a/--all-users."
        with self.assertRaisesRegex(CommandError, error_message):
            self.command.get_users(dict(users=None, all_users=False), None)

        error_message = "The --all-users option requires a realm; please pass --realm."
        with self.assertRaisesRegex(CommandError, error_message):
            self.command.get_users(dict(users=None, all_users=True), None)

    def test_get_non_bot_users(self) -> None:
        expected_user_profiles = sorted(
            UserProfile.objects.filter(realm=self.zulip_realm, is_bot=False), key=lambda x: x.email
        )
        user_profiles = self.get_users_sorted(
            dict(users=None, all_users=True), self.zulip_realm, is_bot=False
        )
        self.assertEqual(user_profiles, expected_user_profiles)


class TestCommandsCanStart(ZulipTestCase):
    @override
    def setUp(self) -> None:
        super().setUp()
        self.commands = [
            command
            for app_config in apps.get_app_configs()
            if os.path.dirname(os.path.realpath(app_config.path)) == settings.DEPLOY_ROOT
            for command in find_commands(os.path.join(app_config.path, "management"))
        ]
        assert self.commands

    def test_management_commands_show_help(self) -> None:
        with stdout_suppressed():
            for command in self.commands:
                with self.subTest(management_command=command), self.assertRaises(SystemExit):
                    call_command(command, "--help")
        # zerver/management/commands/runtornado.py sets this to True;
        # we need to reset it here.  See #3685 for details.
        settings.RUNNING_INSIDE_TORNADO = False


class TestSendWebhookFixtureMessage(ZulipTestCase):
    COMMAND_NAME = "send_webhook_fixture_message"

    @override
    def setUp(self) -> None:
        super().setUp()
        self.fixture_path = os.path.join("some", "fake", "path.json")
        self.url = "/some/url/with/hook"

    @patch("zerver.management.commands.send_webhook_fixture_message.Command.print_help")
    def test_check_if_command_exits_when_fixture_param_is_empty(
        self, print_help_mock: MagicMock
    ) -> None:
        with self.assertRaises(CommandError):
            call_command(self.COMMAND_NAME, url=self.url)

        print_help_mock.assert_any_call("./manage.py", self.COMMAND_NAME)

    @patch("zerver.management.commands.send_webhook_fixture_message.Command.print_help")
    def test_check_if_command_exits_when_url_param_is_empty(
        self, print_help_mock: MagicMock
    ) -> None:
        with self.assertRaises(CommandError):
            call_command(self.COMMAND_NAME, fixture=self.fixture_path)

        print_help_mock.assert_any_call("./manage.py", self.COMMAND_NAME)

    @patch("zerver.management.commands.send_webhook_fixture_message.os.path.exists")
    def test_check_if_command_exits_when_fixture_path_does_not_exist(
        self, os_path_exists_mock: MagicMock
    ) -> None:
        os_path_exists_mock.return_value = False

        with self.assertRaises(CommandError):
            call_command(self.COMMAND_NAME, fixture=self.fixture_path, url=self.url)

        os_path_exists_mock.assert_any_call(os.path.join(settings.DEPLOY_ROOT, self.fixture_path))

    @patch("zerver.management.commands.send_webhook_fixture_message.os.path.exists")
    @patch("zerver.management.commands.send_webhook_fixture_message.Client")
    @patch("zerver.management.commands.send_webhook_fixture_message.orjson")
    @patch("zerver.management.commands.send_webhook_fixture_message.open", create=True)
    def test_check_if_command_post_request_to_url_with_fixture(
        self,
        open_mock: MagicMock,
        orjson_mock: MagicMock,
        client_mock: MagicMock,
        os_path_exists_mock: MagicMock,
    ) -> None:
        orjson_mock.loads.return_value = {}
        orjson_mock.dumps.return_value = b"{}"
        os_path_exists_mock.return_value = True

        client = client_mock()

        with self.assertRaises(CommandError):
            call_command(self.COMMAND_NAME, fixture=self.fixture_path, url=self.url)
        self.assertTrue(orjson_mock.dumps.called)
        self.assertTrue(orjson_mock.loads.called)
        self.assertTrue(open_mock.called)
        client.post.assert_called_once_with(
            self.url, b"{}", content_type="application/json", HTTP_HOST="zulip.testserver"
        )


class TestGenerateRealmCreationLink(ZulipTestCase):
    COMMAND_NAME = "generate_realm_creation_link"

    @override_settings(OPEN_REALM_CREATION=False)
    def test_generate_link_and_create_realm(self) -> None:
        email = "user1@test.com"
        generated_link = generate_realm_creation_url(by_admin=True)

        # Get realm creation page
        result = self.client_get(generated_link)
        self.assert_in_success_response(["Create a new Zulip organization"], result)

        # Enter email
        with self.assertRaises(Realm.DoesNotExist):
            get_realm("test")
        result = self.client_post(
            generated_link,
            {
                "email": email,
                "realm_name": "Zulip test",
                "realm_type": Realm.ORG_TYPES["business"]["id"],
                "realm_default_language": "en",
                "realm_subdomain": "custom-test",
                "import_from": "none",
            },
        )
        self.assertEqual(result.status_code, 302)
        self.assertTrue(re.search(r"/accounts/do_confirm/\w+$", result["Location"]))

        # Bypass sending mail for confirmation, go straight to creation form
        result = self.client_get(result["Location"])
        self.assert_in_response('action="/realm/register/"', result)

        # Original link is now dead
        result = self.client_get(generated_link)
        self.assert_in_success_response(["Organization creation link expired or invalid"], result)

    @override_settings(OPEN_REALM_CREATION=False)
    def test_generate_link_confirm_email(self) -> None:
        email = "user1@test.com"
        realm_name = "Zulip test"
        string_id = "custom-test"
        generated_link = generate_realm_creation_url(by_admin=False)

        result = self.client_post(
            generated_link,
            {
                "email": email,
                "realm_name": realm_name,
                "realm_type": Realm.ORG_TYPES["business"]["id"],
                "realm_default_language": "en",
                "realm_subdomain": string_id,
                "import_from": "none",
            },
        )
        self.assertEqual(result.status_code, 302)
        self.assertEqual(
            f"/accounts/new/send_confirm/?email={quote(email)}&realm_name={quote_plus(realm_name)}&realm_type=10&realm_default_language=en&realm_subdomain={string_id}",
            result["Location"],
        )
        result = self.client_get(result["Location"])
        self.assert_in_response("check your email", result)

        # Original link is now dead
        result = self.client_get(generated_link)
        self.assert_in_success_response(["Organization creation link expired or invalid"], result)

    @override_settings(OPEN_REALM_CREATION=False)
    def test_realm_creation_with_random_link(self) -> None:
        # Realm creation attempt with an invalid link should fail
        random_link = "/new/5e89081eb13984e0f3b130bf7a4121d153f1614b"
        result = self.client_get(random_link)
        self.assert_in_success_response(["Organization creation link expired or invalid"], result)

    @override_settings(OPEN_REALM_CREATION=False)
    def test_realm_creation_with_expired_link(self) -> None:
        generated_link = generate_realm_creation_url(by_admin=True)
        key = generated_link.split("/")[-1]
        # Manually expire the link by changing the date of expiry.
        confirmation = Confirmation.objects.get(confirmation_key=key)
        assert confirmation.expiry_date is not None

        confirmation.expiry_date -= timedelta(days=settings.CAN_CREATE_REALM_LINK_VALIDITY_DAYS + 1)
        confirmation.save()

        result = self.client_get(generated_link)
        self.assert_in_success_response(["Organization creation link expired or invalid"], result)


@skipUnless(settings.ZILENCER_ENABLED, "requires zilencer")
class TestCalculateFirstVisibleMessageID(ZulipTestCase):
    COMMAND_NAME = "calculate_first_visible_message_id"

    def test_check_if_command_calls_maybe_update_first_visible_message_id(self) -> None:
        func_name = "zilencer.management.commands.calculate_first_visible_message_id.maybe_update_first_visible_message_id"
        with patch(func_name) as m:
            call_command(self.COMMAND_NAME, "--realm=zulip", "--lookback-hours=30")
        m.assert_called_with(get_realm("zulip"), 30)

        with patch(func_name) as m:
            call_command(self.COMMAND_NAME, "--lookback-hours=35")
        calls = [call(realm, 35) for realm in Realm.objects.all()]
        m.assert_has_calls(calls, any_order=True)


class TestSkipUnlessLocked(ZulipTestCase):
    def test_skip_when_lock_is_held(self) -> None:
        ran = []

        @skip_unless_locked
        def handle(self: BaseCommand, *args: Any, **kwargs: Any) -> None:
            ran.append(True)

        command = BaseCommand()
        with tempfile.TemporaryDirectory() as lock_dir, self.settings(LOCKFILE_DIRECTORY=lock_dir):
            # With the lock free, the wrapped command runs.
            handle(command)
            self.assertEqual(ran, [True])

            # While the lock is held -- as it would be by a previous
            # invocation still running -- the command is skipped, with
            # no error and no output.
            ran.clear()
            lock_path = os.path.join(lock_dir, "test_management_commands.lock")
            with open(lock_path, "w") as held:
                fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
                handle(command)
            self.assertEqual(ran, [])


class TestPasswordRestEmail(ZulipTestCase):
    COMMAND_NAME = "send_password_reset_email"

    def test_if_command_sends_password_reset_email(self) -> None:
        call_command(self.COMMAND_NAME, users=self.example_email("iago"))
        from django.core.mail import outbox

        self.assertEqual(self.email_envelope_from(outbox[0]), settings.NOREPLY_EMAIL_ADDRESS)
        self.assertRegex(
            self.email_display_from(outbox[0]),
            rf"^testserver account security <{self.TOKENIZED_NOREPLY_REGEX}>\Z",
        )
        self.assertIn("reset your password", outbox[0].body)


class TestRealmReactivationEmail(ZulipTestCase):
    COMMAND_NAME = "send_realm_reactivation_email"

    def test_if_realm_not_deactivated(self) -> None:
        realm = get_realm("zulip")
        with self.assertRaisesRegex(CommandError, f"The realm {realm.name} is already active."):
            call_command(self.COMMAND_NAME, "--realm=zulip")


class TestSendToEmailMirror(ZulipTestCase):
    COMMAND_NAME = "send_to_email_mirror"

    def test_sending_a_fixture(self) -> None:
        fixture_path = "zerver/tests/fixtures/email/1.txt"
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")

        with self.assertLogs("zerver.lib.email_mirror", level="INFO") as info_log:
            call_command(self.COMMAND_NAME, f"--fixture={fixture_path}")
        self.assertEqual(
            info_log.output,
            ["INFO:zerver.lib.email_mirror:Successfully processed email to Denmark (zulip)"],
        )
        message = most_recent_message(user_profile)

        # last message should be equal to the body of the email in 1.txt
        self.assertEqual(message.content, "Email fixture 1.txt body")

    def test_sending_a_json_fixture(self) -> None:
        fixture_path = "zerver/tests/fixtures/email/1.json"
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark")

        with self.assertLogs("zerver.lib.email_mirror", level="INFO") as info_log:
            call_command(self.COMMAND_NAME, f"--fixture={fixture_path}")
        self.assertEqual(
            info_log.output,
            ["INFO:zerver.lib.email_mirror:Successfully processed email to Denmark (zulip)"],
        )
        message = most_recent_message(user_profile)

        # last message should be equal to the body of the email in 1.json
        self.assertEqual(message.content, "Email fixture 1.json body")

    def test_stream_option(self) -> None:
        fixture_path = "zerver/tests/fixtures/email/1.txt"
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        self.subscribe(user_profile, "Denmark2")

        with self.assertLogs("zerver.lib.email_mirror", level="INFO") as info_log:
            call_command(self.COMMAND_NAME, f"--fixture={fixture_path}", "--stream=Denmark2")
        self.assertEqual(
            info_log.output,
            ["INFO:zerver.lib.email_mirror:Successfully processed email to Denmark2 (zulip)"],
        )
        message = most_recent_message(user_profile)

        # last message should be equal to the body of the email in 1.txt
        self.assertEqual(message.content, "Email fixture 1.txt body")

        stream_id = get_stream("Denmark2", get_realm("zulip")).id
        self.assertEqual(message.recipient.type, Recipient.STREAM)
        self.assertEqual(message.recipient.type_id, stream_id)


class TestConvertMattermostData(ZulipTestCase):
    COMMAND_NAME = "convert_mattermost_data"

    def test_if_command_calls_do_convert_data(self) -> None:
        with (
            patch("zerver.management.commands.convert_mattermost_data.do_convert_data") as m,
            patch("builtins.print") as mock_print,
        ):
            mm_fixtures = self.fixture_file_name("", "mattermost_fixtures")
            output_dir = self.make_import_output_dir("mattermost")
            call_command(self.COMMAND_NAME, mm_fixtures, f"--output={output_dir}")

        m.assert_called_with(
            masking_content=False,
            mattermost_data_dir=os.path.realpath(mm_fixtures),
            output_dir=os.path.realpath(output_dir),
            combine_into_one_realm=False,
        )
        self.assertEqual(mock_print.mock_calls, [call("Converting data ...")])


@skipUnless(settings.ZILENCER_ENABLED, "requires zilencer")
class TestInvoicePlans(ZulipTestCase):
    COMMAND_NAME = "invoice_plans"

    def test_if_command_calls_invoice_plans_as_needed(self) -> None:
        with patch("zilencer.management.commands.invoice_plans.invoice_plans_as_needed") as m:
            call_command(self.COMMAND_NAME)

        m.assert_called_once()


@skipUnless(settings.ZILENCER_ENABLED, "requires zilencer")
class TestDowngradeSmallRealmsBehindOnPayments(ZulipTestCase):
    COMMAND_NAME = "downgrade_small_realms_behind_on_payments"

    def test_if_command_calls_downgrade_small_realms_behind_on_payments_as_needed(self) -> None:
        with patch(
            "zilencer.management.commands.downgrade_small_realms_behind_on_payments.downgrade_small_realms_behind_on_payments_as_needed"
        ) as m:
            call_command(self.COMMAND_NAME)

        m.assert_called_once()


class TestExport(ZulipTestCase):
    COMMAND_NAME = "export"

    def test_command_to_export_full_with_consent(self) -> None:
        do_change_user_setting(
            self.example_user("iago"), "allow_private_data_export", True, acting_user=None
        )
        do_change_user_setting(
            self.example_user("desdemona"), "allow_private_data_export", True, acting_user=None
        )

        with (
            patch("zerver.management.commands.export.export_realm_wrapper") as m,
            patch("builtins.print") as mock_print,
        ):
            call_command(self.COMMAND_NAME, "-r=zulip", "--export-full-with-consent")
            m.assert_called_once_with(
                export_row=mock.ANY,
                processes=mock.ANY,
                output_dir=mock.ANY,
                percent_callback=mock.ANY,
                upload=False,
                export_as_active=None,
                remove_files_while_archiving=False,
            )

        self.assertEqual(
            mock_print.mock_calls,
            [
                call("\033[94mExporting realm\033[0m: zulip"),
            ],
        )


class TestSendCustomEmail(ZulipTestCase):
    COMMAND_NAME = "send_custom_email"

    def test_custom_email_with_dry_run(self) -> None:
        path = "templates/zerver/tests/markdown/test_nested_code_blocks.md"
        user = self.example_user("hamlet")
        other_user = self.example_user("cordelia")

        with patch("builtins.print") as mock_print:
            call_command(
                self.COMMAND_NAME,
                "-r=zulip",
                f"--path={path}",
                "--campaign-name=test_dry_run",
                f"-u={user.delivery_email}",
                "--subject=Test email",
                "--from-name=zulip@zulip.example.com",
                "--dry-run",
            )
            self.assertEqual(
                mock_print.mock_calls[1:],
                [
                    call("Would send the above email to:"),
                    call("  hamlet@zulip.com (zulip)"),
                ],
            )

        with patch("builtins.print") as mock_print:
            call_command(
                self.COMMAND_NAME,
                "-r=zulip",
                f"--path={path}",
                "--campaign-name=test_dry_run",
                f"-u={user.delivery_email},{other_user.delivery_email}",
                "--subject=Test email",
                "--from-name=zulip@zulip.example.com",
                "--dry-run",
            )
            self.assertEqual(
                mock_print.mock_calls[1:],
                [
                    call("Would send the above email to:"),
                    call("  cordelia@zulip.com (zulip)"),
                    call("  hamlet@zulip.com (zulip)"),
                ],
            )

        # Verify log entries not created in dry-run
        audit_logs = RealmAuditLog.objects.filter(event_type=AuditLogEventType.CUSTOM_EMAIL_SENT)
        self.assert_length(audit_logs, 0)

    def test_custom_email_to_remote_servers(self) -> None:
        path = "zerver/tests/fixtures/email/custom_emails/email_base_headers_custom_test.md"

        call_command(
            self.COMMAND_NAME,
            "--remote-servers",
            f"--path={path}",
            "--campaign-name=test_remote_servers",
        )
        self.assert_length(mail.outbox, 1)
        msg = mail.outbox[0]
        self.assertEqual(msg.to, ["remotezulipserver@zulip.com"])
        self.assertEqual(msg.extra_headers["From"], f"TestFrom <{BILLING_SUPPORT_EMAIL}>")

        mail.outbox = []
        call_command(
            self.COMMAND_NAME,
            "--remote-servers",
            f"--path={path}",
            "--campaign-name=test_remote_servers",
            "--from-address=security@example.com",
        )
        self.assert_length(mail.outbox, 1)
        msg = mail.outbox[0]
        self.assertEqual(msg.to, ["remotezulipserver@zulip.com"])
        self.assertEqual(msg.extra_headers["From"], "TestFrom <security@example.com>")

    def test_custom_email_to_remote_servers_without_footer(self) -> None:
        path = "zerver/tests/fixtures/email/custom_emails/email_base_headers_custom_test.md"

        call_command(
            self.COMMAND_NAME,
            "--remote-servers",
            f"--path={path}",
            "--campaign-name=test_remote_servers_without_footer",
            "--no-footer",
        )
        self.assert_length(mail.outbox, 1)
        msg = mail.outbox[0]
        assert isinstance(msg, EmailMultiAlternatives)
        self.assertEqual(msg.to, ["remotezulipserver@zulip.com"])
        self.assertIn("Test body with", msg.body)
        html = str(msg.alternatives[0][0])
        for content in [msg.body, html]:
            self.assertNotIn("You are receiving this email", content)
            self.assertNotIn("Unsubscribe", content)
        self.assertNotIn("List-Unsubscribe", msg.extra_headers)
        # No link to deactivate the server's registration was made.
        self.assertFalse(PreregistrationRemoteServerBillingUser.objects.exists())

    def test_custom_email_no_footer_requires_remote_servers(self) -> None:
        path = "zerver/tests/fixtures/email/custom_emails/email_base_headers_custom_test.md"
        hamlet = self.example_user("hamlet")

        with self.assertRaisesRegex(
            CommandError, "^--no-footer can only be used with --remote-servers$"
        ):
            call_command(
                self.COMMAND_NAME,
                f"--path={path}",
                "--campaign-name=test_no_footer_requires_remote_servers",
                f"-u={hamlet.delivery_email}",
                "--no-footer",
            )
        self.assert_length(mail.outbox, 0)

    def test_custom_email_duplicate_prevention_by_user(self) -> None:
        path = "zerver/tests/fixtures/email/custom_emails/email_base_headers_custom_test.md"

        campaign_name = "test_campaign_01"

        iago = self.example_user("iago")
        prospero = self.example_user("prospero")
        othello = self.example_user("othello")

        call_command(
            self.COMMAND_NAME,
            f"--path={path}",
            f"--campaign-name={campaign_name}",
            f"-u={iago.delivery_email},{prospero.delivery_email}",
            "--no-distinct-email",
        )

        # Verify RealmAuditLog entries were created
        audit_logs = RealmAuditLog.objects.filter(event_type=AuditLogEventType.CUSTOM_EMAIL_SENT)
        self.assert_length(audit_logs, 2)
        self.assertEqual(campaign_name, audit_logs[0].extra_data["campaign_name"])
        self.assertEqual("Test subject", audit_logs[0].extra_data["email_subject"])

        # Second send attempt - should send one email and exclude the two users that already received the email

        with patch("builtins.print") as mock_print:
            call_command(
                self.COMMAND_NAME,
                f"--path={path}",
                f"--campaign-name={campaign_name}",
                f"-u={iago.delivery_email},{prospero.delivery_email},{othello.delivery_email}",
                "--no-distinct-email",
            )

            self.assertEqual(
                mock_print.mock_calls[0:],
                [
                    call("Excluded 2 users who already received this email"),
                ],
            )
        new_audit_logs = RealmAuditLog.objects.filter(
            event_type=AuditLogEventType.CUSTOM_EMAIL_SENT
        )
        self.assert_length(new_audit_logs, 3)
        self.assertEqual(campaign_name, new_audit_logs[0].extra_data["campaign_name"])
        self.assertEqual("Test subject", audit_logs[0].extra_data["email_subject"])

        othello_audit_log = RealmAuditLog.objects.filter(
            event_type=AuditLogEventType.CUSTOM_EMAIL_SENT, modified_user=othello
        )
        self.assert_length(othello_audit_log, 1)

    def test_custom_marketing_email_duplicate_prevention_by_email(self) -> None:
        path = "zerver/tests/fixtures/email/custom_emails/email_base_headers_custom_test.md"

        # Ensure that marketing includes two users with two different realms and different roles
        realm1 = get_realm("lear")
        realm2 = get_realm("zephyr")

        shared_email = "DUPLICATE@example.com"

        admin_user = do_create_user(
            email=shared_email,
            password="password",
            realm=realm1,
            full_name="Admin User",
            role=UserProfile.ROLE_REALM_ADMINISTRATOR,
            acting_user=None,
            tos_version=settings.TERMS_OF_SERVICE_VERSION,
        )
        admin_user.save()

        owner_user = do_create_user(
            email=shared_email.lower(),
            password="password",
            realm=realm2,
            full_name="Owner User",
            role=UserProfile.ROLE_REALM_OWNER,
            acting_user=None,
            tos_version=settings.TERMS_OF_SERVICE_VERSION,
        )

        owner_user.save()

        # Get the total number of marketing emails to be sent
        users = (
            UserProfile.objects.filter(
                is_active=True,
                is_bot=False,
                is_mirror_dummy=False,
                realm__deactivated=False,
                enable_marketing_emails=True,
            )
            .filter(
                Q(long_term_idle=False)
                | Q(
                    role__in=[
                        UserProfile.ROLE_REALM_OWNER,
                        UserProfile.ROLE_REALM_ADMINISTRATOR,
                    ]
                )
            )
            .exclude(
                Q(tos_version=None) | Q(tos_version=UserProfile.TOS_VERSION_BEFORE_FIRST_LOGIN)
            )
        )

        users = users.annotate(lower_email=Lower("delivery_email")).distinct("lower_email")

        users_count = users.count()
        users_emails = users.values_list("lower_email", flat=True)

        campaign_name = "marketing_campaign_01"

        call_command(
            self.COMMAND_NAME,
            f"--path={path}",
            f"--campaign-name={campaign_name}",
            "--marketing",
        )

        # Verify RealmAuditLog entries were created
        audit_logs = RealmAuditLog.objects.filter(event_type=AuditLogEventType.CUSTOM_EMAIL_SENT)
        self.assert_length(audit_logs, users_count)

        # Verify the campaign_name
        self.assertEqual(campaign_name, audit_logs[0].extra_data["campaign_name"])

        # Verify modified_user email
        modified_users_email = audit_logs.annotate(
            lower_email=Lower("modified_user__delivery_email")
        ).values_list("lower_email", flat=True)
        self.assertEqual(set(users_emails), set(modified_users_email))

        # Verify only one email was sent (to one of the two users created before)
        audit_logs_duplicate = RealmAuditLog.objects.filter(
            event_type=AuditLogEventType.CUSTOM_EMAIL_SENT,
            modified_user__in=[admin_user, owner_user],
        )
        self.assert_length(audit_logs_duplicate, 1)

        # Verify the email addresses match (case-insensitive)
        assert audit_logs_duplicate[0].modified_user is not None
        self.assertEqual(
            audit_logs_duplicate[0].modified_user.delivery_email.lower(),
            shared_email.lower(),
        )

        # Verify the second call prevents sending duplication emails
        with patch("builtins.print") as mock_print:
            call_command(
                self.COMMAND_NAME,
                f"--path={path}",
                f"--campaign-name={campaign_name}",
                "--marketing",
            )

            self.assertEqual(
                mock_print.mock_calls[0:],
                [
                    call(f"Excluded {users_count} users who already received this email"),
                ],
            )

        # Verify no additional audit logs were created for these users
        audit_logs_after_second_send = RealmAuditLog.objects.filter(
            event_type=AuditLogEventType.CUSTOM_EMAIL_SENT,
            modified_user__in=[admin_user, owner_user],
        )
        self.assert_length(audit_logs_after_second_send, 1)  # Still only 1

    def test_entire_server_email_sent_once_per_address(self) -> None:
        path = "zerver/tests/fixtures/email/custom_emails/email_base_headers_custom_test.md"
        campaign_name = "entire_server_campaign_01"

        hamlet = self.example_user("hamlet")
        hamlet_in_lear = do_create_user(
            email=hamlet.delivery_email.upper(),
            password=None,
            realm=get_realm("lear"),
            full_name="Hamlet in Lear",
            acting_user=None,
            tos_version=settings.TERMS_OF_SERVICE_VERSION,
        )
        cordelia = self.example_user("cordelia")
        cordelia_in_lear = self.lear_user("cordelia")
        self.assertLess(cordelia.id, cordelia_in_lear.id)

        # An earlier run for this campaign sent the email to one of
        # Hamlet's two accounts.
        call_command(
            self.COMMAND_NAME,
            f"--path={path}",
            f"--campaign-name={campaign_name}",
            "-r=lear",
            f"-u={hamlet_in_lear.delivery_email}",
        )
        self.assert_length(mail.outbox, 1)
        mail.outbox = []

        with patch("builtins.print") as mock_print:
            call_command(
                self.COMMAND_NAME,
                f"--path={path}",
                f"--campaign-name={campaign_name}",
                "--entire-server",
            )
        mock_print.assert_called_once_with("Excluded 1 users who already received this email")

        recipients = [parseaddr(message.to[0])[1].lower() for message in mail.outbox]
        self.assert_length(recipients, len(set(recipients)))
        self.assertNotIn(hamlet.delivery_email.lower(), recipients)
        self.assertIn(cordelia.delivery_email.lower(), recipients)

        audit_logs = RealmAuditLog.objects.filter(event_type=AuditLogEventType.CUSTOM_EMAIL_SENT)
        self.assert_length(audit_logs, len(recipients) + 1)
        self.assertFalse(audit_logs.filter(modified_user=hamlet).exists())
        # Of two accounts with the same address, the older one gets the email.
        self.assertTrue(audit_logs.filter(modified_user=cordelia).exists())
        self.assertFalse(audit_logs.filter(modified_user=cordelia_in_lear).exists())

        # Every address has the email now, so a new run sends nothing.
        mail.outbox = []
        with patch("builtins.print"):
            call_command(
                self.COMMAND_NAME,
                f"--path={path}",
                f"--campaign-name={campaign_name}",
                "--entire-server",
            )
        self.assert_length(mail.outbox, 0)

    def test_custom_email_no_distinct_email(self) -> None:
        path = "zerver/tests/fixtures/email/custom_emails/email_base_headers_custom_test.md"
        cordelia = self.example_user("cordelia")
        cordelia_in_lear = self.lear_user("cordelia")

        call_command(
            self.COMMAND_NAME,
            f"--path={path}",
            "--campaign-name=no_distinct_email_campaign_01",
            "--entire-server",
            "--no-distinct-email",
        )

        recipients = [parseaddr(message.to[0])[1].lower() for message in mail.outbox]
        self.assertEqual(recipients.count(cordelia.delivery_email.lower()), 2)
        audit_logs = RealmAuditLog.objects.filter(
            event_type=AuditLogEventType.CUSTOM_EMAIL_SENT,
            modified_user__in=[cordelia, cordelia_in_lear],
        )
        self.assert_length(audit_logs, 2)

    def test_custom_email_no_distinct_email_requires_user_targets(self) -> None:
        path = "zerver/tests/fixtures/email/custom_emails/email_base_headers_custom_test.md"

        with self.assertRaisesRegex(
            CommandError,
            "^--no-distinct-email cannot be used with --remote-servers or --announce-release$",
        ):
            call_command(
                self.COMMAND_NAME,
                "--remote-servers",
                f"--path={path}",
                "--campaign-name=no_distinct_email_campaign_02",
                "--no-distinct-email",
            )
        self.assert_length(mail.outbox, 0)

    def test_email_sending_failure_does_not_create_audit_log(self) -> None:
        """Test that audit log entries are not created when email sending fails"""
        path = "zerver/tests/fixtures/email/custom_emails/email_base_headers_custom_test.md"
        campaign_name = "failed_campaign_01"
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")

        # Verify no audit logs exist initially
        initial_audit_count = RealmAuditLog.objects.filter(
            event_type=AuditLogEventType.CUSTOM_EMAIL_SENT
        ).count()

        # Mock email sending to raise an exception
        with patch("zerver.lib.send_email.send_immediate_email") as mock_send:
            # Configure mock to raise EmailNotDeliveredError
            from zerver.lib.send_email import EmailNotDeliveredError

            mock_send.side_effect = EmailNotDeliveredError("SMTP connection failed")

            # Attempt to send emails (should fail silently due to suppress() in send_one_email)
            call_command(
                self.COMMAND_NAME,
                f"--path={path}",
                "-r=zulip",
                f"--campaign-name={campaign_name}",
                f"-u={hamlet.delivery_email},{cordelia.delivery_email}",
            )

            # Verify that email sending was attempted
            self.assertEqual(mock_send.call_count, 2)  # Once for each user

        # Verify no audit log entries were created
        final_audit_count = RealmAuditLog.objects.filter(
            event_type=AuditLogEventType.CUSTOM_EMAIL_SENT
        ).count()
        self.assertEqual(final_audit_count, initial_audit_count)

    def test_custom_email_max_send_rate(self) -> None:
        path = "zerver/tests/fixtures/email/custom_emails/email_base_headers_custom_test.md"
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        othello = self.example_user("othello")

        with patch("zerver.lib.send_email.time") as mock_time:
            # The second email waits a quarter second after the first
            # email.  The third email starts late, so it does not wait.
            mock_time.monotonic.side_effect = [100.0, 100.0, 100.75]
            call_command(
                self.COMMAND_NAME,
                f"--path={path}",
                "-r=zulip",
                "--campaign-name=max_send_rate_campaign_01",
                f"-u={hamlet.delivery_email},{cordelia.delivery_email},{othello.delivery_email}",
                "--max-send-rate=4",
            )
        self.assertEqual(mock_time.sleep.call_args_list, [call(0.25)])
        self.assert_length(mail.outbox, 3)

    def test_custom_email_max_send_rate_must_be_positive(self) -> None:
        path = "zerver/tests/fixtures/email/custom_emails/email_base_headers_custom_test.md"
        hamlet = self.example_user("hamlet")

        with self.assertRaisesRegex(CommandError, "^--max-send-rate must be a positive number$"):
            call_command(
                self.COMMAND_NAME,
                f"--path={path}",
                "-r=zulip",
                "--campaign-name=max_send_rate_campaign_02",
                f"-u={hamlet.delivery_email}",
                "--max-send-rate=0",
            )
        self.assert_length(mail.outbox, 0)


class TestSendZulipUpdateAnnouncements(ZulipTestCase):
    COMMAND_NAME = "send_zulip_update_announcements"

    def test_reset_level(self) -> None:
        realm = get_realm("zulip")
        realm.zulip_update_announcements_level = 9
        realm.save()

        call_command(self.COMMAND_NAME, "--reset-level=5")

        realm.refresh_from_db()
        self.assertEqual(realm.zulip_update_announcements_level, 5)


class TestDeleteOldIdempotentRequests(ZulipTestCase):
    def test_delete_old_idempotent_requests_in_batches(self) -> None:
        hamlet = self.example_user("hamlet")

        def create_idempotent_request(age: timedelta) -> IdempotentRequest:
            return IdempotentRequest.objects.create(
                realm=hamlet.realm,
                user=hamlet,
                idempotency_key=uuid.uuid4(),
                timestamp=timezone_now() - age,
            )

        expired_requests = [
            create_idempotent_request(IdempotentRequest.RETENTION_PERIOD + timedelta(hours=hours))
            for hours in range(1, 4)
        ]
        fresh_request = create_idempotent_request(
            IdempotentRequest.RETENTION_PERIOD - timedelta(hours=1)
        )

        with (
            patch(
                "zerver.management.commands.delete_old_idempotent_requests.BATCH_SIZE",
                len(expired_requests) - 1,
            ),
            stdout_suppressed(),
        ):
            call_command("delete_old_idempotent_requests")
        self.assertEqual(list(IdempotentRequest.objects.all()), [fresh_request])


class TestUserChangeNotifications(ZulipTestCase):
    def test_bulk_change_user_name_sends_notifications(self) -> None:
        hamlet = self.example_user("hamlet")
        bot = self.example_user("default_bot")
        realm = hamlet.realm

        # Count bot messages before changes
        bot_messages_before = UserMessage.objects.filter(user_profile=bot).count()

        import tempfile

        with tempfile.NamedTemporaryFile(mode="w", delete=False, suffix=".csv") as f:
            f.write(f"{hamlet.delivery_email},New Hamlet Name\n")
            f.write(f"{bot.delivery_email},New Bot Name\n")
            data_file = f.name

        try:
            # Run the bulk_change_user_name command
            with stdout_suppressed():
                call_command("bulk_change_user_name", data_file, f"--realm={realm.string_id}")

            # Verify the name was changed
            hamlet.refresh_from_db()
            self.assertEqual(hamlet.full_name, "New Hamlet Name")

            # Verify a notification was sent (acting_user=None means system change)
            message = most_recent_message(hamlet)
            self.assertIn(
                "The following changes have been made to your account.",
                message.content,
            )
            self.assertIn("**Old full name:** King Hamlet", message.content)
            self.assertIn("**New full name:** New Hamlet Name", message.content)

            # Verify bot's name was changed
            bot.refresh_from_db()
            self.assertEqual(bot.full_name, "New Bot Name")

            # Verify bot did NOT receive a notification
            bot_messages_after = UserMessage.objects.filter(user_profile=bot).count()
            self.assertEqual(bot_messages_before, bot_messages_after)
        finally:
            os.unlink(data_file)

    def test_change_user_role_sends_notifications(self) -> None:
        hamlet = self.example_user("hamlet")
        realm = hamlet.realm

        # Hamlet starts as a member
        self.assertEqual(hamlet.role, UserProfile.ROLE_MEMBER)

        # Change hamlet's role to moderator via management command
        with stdout_suppressed():
            call_command(
                "change_user_role", hamlet.delivery_email, "moderator", f"--realm={realm.string_id}"
            )

        # Verify the role was changed
        hamlet.refresh_from_db()
        self.assertEqual(hamlet.role, UserProfile.ROLE_MODERATOR)

        # Verify a notification was sent (acting_user=None means system change)
        message = most_recent_message(hamlet)
        self.assertIn("The following changes have been made to your account", message.content)
        self.assertIn("**Old role:** Member", message.content)
        self.assertIn("**New role:** Moderator", message.content)

        # Change bot's role to moderator via management command
        bot = self.example_user("default_bot")

        # Count bot messages before changes
        bot_messages_before = UserMessage.objects.filter(user_profile=bot).count()

        with stdout_suppressed():
            call_command(
                "change_user_role", bot.delivery_email, "moderator", f"--realm={realm.string_id}"
            )

        # Verify bot's role was changed
        bot.refresh_from_db()
        self.assertEqual(bot.role, UserProfile.ROLE_MODERATOR)

        # Verify bot did NOT receive a notification
        bot_messages_after = UserMessage.objects.filter(user_profile=bot).count()
        self.assertEqual(bot_messages_before, bot_messages_after)


class TestDeleteExternalAuthIDs(ZulipTestCase):
    def test_delete_external_auth_ids(self) -> None:
        hamlet = self.example_user("hamlet")
        othello = self.example_user("othello")
        mit_user = self.mit_user("sipbtest")
        for user, auth_method, external_auth_id in [
            (hamlet, "ldap", "hamlet-id"),
            (othello, "ldap", "othello-id"),
            (hamlet, "saml:okta", "hamlet-okta-id"),
            (mit_user, "ldap", "sipbtest-id"),
        ]:
            ExternalAuthID.objects.create(
                user=user,
                realm=user.realm,
                external_auth_method_name=auth_method,
                external_auth_id=external_auth_id,
            )

        with self.assertRaises(CommandError) as e:
            call_command("delete_external_auth_ids", "--auth-method=saml:okt", "--realm=zulip")
        self.assertEqual(
            str(e.exception),
            "No ExternalAuthIDs for 'saml:okt'. Present:\n  ldap (2)\n  saml:okta (1)",
        )

        with patch("builtins.print") as mock_print:
            call_command("delete_external_auth_ids", "--auth-method=ldap", "--realm=zulip")
        mock_print.assert_called_once_with("Deleted 2 ExternalAuthIDs for ldap.")
        self.assertEqual(
            set(ExternalAuthID.objects.values_list("user_id", "external_auth_method_name")),
            {(hamlet.id, "saml:okta"), (mit_user.id, "ldap")},
        )

        with patch("builtins.print") as mock_print:
            call_command("delete_external_auth_ids", "--auth-method=ldap", "--all-realms")
        mock_print.assert_called_once_with("Deleted 1 ExternalAuthIDs for ldap.")
        self.assertEqual(
            set(ExternalAuthID.objects.values_list("user_id", "external_auth_method_name")),
            {(hamlet.id, "saml:okta")},
        )
