from argparse import ArgumentParser
from typing import Any

from django.conf import settings
from django.core.management.base import CommandError
from typing_extensions import override

from zerver.actions.oauth_apps import do_approve_oauth_app, do_withdraw_oauth_app_approval
from zerver.lib.management import ZulipBaseCommand
from zerver.models import OAuthAppApproval

if settings.ENABLE_ZULIP_OAUTH:
    from zerver.lib.oauth2 import get_oauth_app_name


class Command(ZulipBaseCommand):
    help = """Manage which OAuth apps the members of a given realm can connect to.

Withdrawing an approval disconnects every member who connected the app.

Example: ./manage.py oauth_app_approval --realm=zulip --op=approve \\
    https://claude.ai/oauth/mcp-oauth-client-metadata
Example: ./manage.py oauth_app_approval --realm=zulip --op=withdraw \\
    https://claude.ai/oauth/mcp-oauth-client-metadata
Example: ./manage.py oauth_app_approval --realm=zulip --op=show
"""

    @override
    def add_arguments(self, parser: ArgumentParser) -> None:
        parser.add_argument(
            "--op",
            default="show",
            choices=["show", "approve", "withdraw"],
            help="What operation to do.",
        )
        parser.add_argument(
            "client_id", metavar="<client ID>", nargs="?", help="client ID of the app"
        )
        self.add_realm_args(parser, required=True)

    @override
    def handle(self, *args: Any, **options: Any) -> None:
        if not settings.ENABLE_ZULIP_OAUTH:
            raise CommandError("OAuth isn't enabled on this server.")
        realm = self.get_realm(options)
        assert realm is not None  # Should be ensured by parser

        if options["op"] == "show":
            approved_client_ids = (
                OAuthAppApproval.objects.filter(realm=realm)
                .order_by("id")
                .values_list("client_id", flat=True)
            )
            for approved_client_id in approved_client_ids:
                name = get_oauth_app_name(approved_client_id) or "Unknown app"
                print(f"{name}: {approved_client_id}")
            return

        client_id = options["client_id"]
        if client_id is None:
            raise CommandError("Specify the app's client ID.")
        approval = OAuthAppApproval.objects.filter(realm=realm, client_id=client_id).first()
        if options["op"] == "approve":
            if get_oauth_app_name(client_id) is None:
                raise CommandError(f"No OAuth app has the client ID {client_id}.")
            if approval is not None:
                raise CommandError("The app is already approved.")
            do_approve_oauth_app(realm, client_id, acting_user=None)
        else:
            if approval is None:
                raise CommandError("The app isn't approved.")
            do_withdraw_oauth_app_approval(approval, acting_user=None)
