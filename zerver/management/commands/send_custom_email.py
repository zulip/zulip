from argparse import ArgumentParser, BooleanOptionalAction
from collections.abc import Callable
from typing import Any

import orjson
from django.conf import settings
from django.core.management.base import CommandError
from django.db.models import Q, QuerySet
from typing_extensions import override

from confirmation.models import one_click_unsubscribe_link
from zerver.lib.management import ZulipBaseCommand
from zerver.lib.send_email import custom_email_sender, send_custom_email, send_custom_server_email
from zerver.models import Realm, UserProfile

if settings.ZILENCER_ENABLED:
    from corporate.lib.stripe import BILLING_SUPPORT_EMAIL
    from zilencer.models import RemoteRealmBillingUser, RemoteServerBillingUser, RemoteZulipServer


class Command(ZulipBaseCommand):
    help = """
    Send a custom email with Zulip branding to the specified users.

    Useful to send a notice to all users of a realm or server.

    The From and Subject headers can be provided in the body of the Markdown
    document used to generate the email, or on the command line."""

    @override
    def add_arguments(self, parser: ArgumentParser) -> None:
        targets = parser.add_mutually_exclusive_group(required=True)
        targets.add_argument(
            "--entire-server", action="store_true", help="Send to every user on the server."
        )
        targets.add_argument(
            "--marketing",
            action="store_true",
            help="Send to active users and realm owners with the enable_marketing_emails setting enabled.",
        )
        targets.add_argument(
            "--remote-servers",
            action="store_true",
            help="Send to registered contact email addresses for remote Zulip servers.",
        )
        targets.add_argument(
            "--announce-release",
            metavar="VERSION",
            help="Announce a major or minor release to remote servers.",
        )
        targets.add_argument(
            "--all-sponsored-org-admins",
            action="store_true",
            help="Send to all organization administrators of sponsored organizations.",
        )
        self.add_user_list_args(
            targets,
            help="Email addresses of user(s) to send emails to.",
            all_users_help="Send to every user on the realm.",
        )
        # Realm is only required for --users and --all-users, so it is
        # not mutually exclusive with the rest of the above.
        self.add_realm_args(parser)

        # This is an additional filter on the above.  It ideally would
        # be in the mutually-exclusive set, but we would like to reuse
        # it with --remote-servers
        parser.add_argument(
            "--json-file",
            help="Load the JSON file, and send to the users whose ids are the keys in that dict; "
            "the context for each email will be extended by each value in the dict.",
        )

        # This is an additional filter which is composed with the above
        parser.add_argument(
            "--admins-only",
            help="Filter recipients selected via other options to only organization administrators",
            action="store_true",
        )

        parser.add_argument(
            "--markdown-template-path",
            "--path",
            required=True,
            help="Path to a Markdown-format body for the email.",
        )
        parser.add_argument(
            "--subject",
            help="Subject for the email. It can be declared in Markdown file in headers",
        )
        parser.add_argument(
            "--campaign-name",
            required=True,
            help="Unique identifier for this email campaign (e.g., 'q4_2025_update') to prevent duplicate sends.",
        )
        parser.add_argument(
            "--from-name",
            help="From line for the email. It can be declared in Markdown file in headers",
        )
        parser.add_argument(
            "--from-address",
            help="From email address",
        )
        parser.add_argument("--reply-to", help="Optional reply-to line for the email")

        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Prints emails of the recipients and text of the email.",
        )

        parser.add_argument(
            "--no-footer",
            action="store_true",
            help="With --remote-servers, leave out the footer with the Terms of Service "
            "notice and the link to deactivate the server's registration.",
        )

        parser.add_argument(
            "--distinct-email",
            action=BooleanOptionalAction,
            default=True,
            help="Send at most one copy to each email address, even if it has accounts "
            "in several organizations. Use --no-distinct-email to send a copy to each "
            "account, for example if the email is about the organization, or if "
            "--json-file has data for each account.",
        )

        parser.add_argument(
            "--max-send-rate",
            type=float,
            metavar="EMAILS_PER_SECOND",
            help="Send at most this many emails per second, to stay within the "
            "sending limits of the email provider.",
        )

    @override
    def handle(
        self,
        *args: Any,
        dry_run: bool = False,
        admins_only: bool = False,
        no_footer: bool = False,
        distinct_email: bool = True,
        max_send_rate: float | None = None,
        **options: str,
    ) -> None:
        if no_footer and not options["remote_servers"]:
            raise CommandError("--no-footer can only be used with --remote-servers")
        if not distinct_email and (options["remote_servers"] or options["announce_release"]):
            raise CommandError(
                "--no-distinct-email cannot be used with --remote-servers or --announce-release"
            )
        if max_send_rate is not None and max_send_rate <= 0:
            raise CommandError("--max-send-rate must be a positive number")

        users: QuerySet[UserProfile] = UserProfile.objects.none()
        add_context: Callable[[dict[str, object], UserProfile], None] | None = None

        if options["remote_servers"]:
            servers = RemoteZulipServer.objects.filter(deactivated=False)
            add_server_context = None
            if options["json_file"]:
                with open(options["json_file"]) as f:
                    server_data: dict[str, dict[str, object]] = orjson.loads(f.read())
                servers = RemoteZulipServer.objects.filter(
                    id__in=[int(server_id) for server_id in server_data]
                )

                def add_server_context_from_dict(
                    context: dict[str, object], server: RemoteZulipServer
                ) -> None:
                    context.update(server_data.get(str(server.id), {}))

                add_server_context = add_server_context_from_dict

            send_custom_server_email(
                servers,
                dry_run=dry_run,
                options=options,
                add_context=add_server_context,
                include_footer=not no_footer,
                max_send_rate=max_send_rate,
            )
            if dry_run:
                print("Would send the above email to:")
                for server in servers:
                    print(f"  {server.contact_email} ({server.hostname})")
            return
        elif options["announce_release"]:
            server_users = RemoteServerBillingUser.objects.filter(
                is_active=True,
                remote_server__deactivated=False,
            )
            realm_users = RemoteRealmBillingUser.objects.filter(
                is_active=True,
                remote_realm__server__deactivated=False,
                remote_realm__is_system_bot_realm=False,
                remote_realm__registration_deactivated=False,
                remote_realm__realm_deactivated=False,
                remote_realm__realm_locally_deleted=False,
            )
            if options["announce_release"].endswith(".0"):
                server_users = server_users.filter(enable_major_release_emails=True)
                realm_users = realm_users.filter(enable_major_release_emails=True)
            else:
                server_users = server_users.filter(enable_maintenance_release_emails=True)
                realm_users = realm_users.filter(enable_maintenance_release_emails=True)
            # This does an implicit "distinct"
            all_emails = server_users.union(realm_users).values_list("email", flat=True)
            del options["from_address"]
            email_sender = custom_email_sender(
                dry_run=dry_run,
                from_address=BILLING_SUPPORT_EMAIL,
                max_send_rate=max_send_rate,
                **options,
            )

            for email in all_emails:
                email_sender(
                    to_email=email,
                    context={
                        "remote_server_email": True,
                        "released_version": options["announce_release"],
                    },
                )
            if dry_run:
                print("Would send the above email to:")
                for email in all_emails:
                    print(f"  {email}")
            return

        if options["entire_server"]:
            users = UserProfile.objects.filter(
                is_active=True, is_bot=False, is_mirror_dummy=False, realm__deactivated=False
            )
        elif options["marketing"]:
            # Marketing email sent at most once to each email address
            # for users who are recently active (!long_term_idle)
            # users of the product, or who are admins/owners.
            users = UserProfile.objects.filter(
                is_active=True,
                is_bot=False,
                is_mirror_dummy=False,
                realm__deactivated=False,
                enable_marketing_emails=True,
            ).filter(
                Q(long_term_idle=False)
                | Q(
                    role__in=[
                        UserProfile.ROLE_REALM_OWNER,
                        UserProfile.ROLE_REALM_ADMINISTRATOR,
                    ]
                )
            )

            def add_marketing_unsubscribe(context: dict[str, object], user: UserProfile) -> None:
                context["unsubscribe_link"] = one_click_unsubscribe_link(user, "marketing")

            add_context = add_marketing_unsubscribe

        elif options["all_sponsored_org_admins"]:
            sponsored_realms = Realm.objects.filter(
                plan_type=Realm.PLAN_TYPE_STANDARD_FREE, deactivated=False
            )
            admin_roles = [UserProfile.ROLE_REALM_ADMINISTRATOR, UserProfile.ROLE_REALM_OWNER]
            users = UserProfile.objects.filter(
                is_active=True,
                is_bot=False,
                is_mirror_dummy=False,
                role__in=admin_roles,
                realm__deactivated=False,
                realm__in=sponsored_realms,
            )
        else:
            realm = self.get_realm(options)
            users = self.get_users(options, realm, is_bot=False)

        if options["json_file"]:
            with open(options["json_file"]) as f:
                user_data: dict[str, dict[str, object]] = orjson.loads(f.read())
            users = users.filter(id__in=[int(user_id) for user_id in user_data])

            def add_context_from_dict(context: dict[str, object], user: UserProfile) -> None:
                context.update(user_data.get(str(user.id), {}))

            add_context = add_context_from_dict

        if admins_only:
            users = users.filter(
                role__in=[UserProfile.ROLE_REALM_ADMINISTRATOR, UserProfile.ROLE_REALM_OWNER]
            )

        # Only email users who've agreed to the terms of service.
        if settings.TERMS_OF_SERVICE_VERSION is not None:
            users = users.exclude(
                Q(tos_version=None) | Q(tos_version=UserProfile.TOS_VERSION_BEFORE_FIRST_LOGIN)
            )
        users = send_custom_email(
            users,
            dry_run=dry_run,
            options=options,
            add_context=add_context,
            distinct_email=distinct_email,
            max_send_rate=max_send_rate,
        )

        if dry_run:
            print("Would send the above email to:")
            for user in users:
                print(f"  {user.delivery_email} ({user.realm.string_id})")
