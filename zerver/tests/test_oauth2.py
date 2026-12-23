import base64
import hashlib
from datetime import timedelta
from typing import TYPE_CHECKING, Any
from unittest.mock import call, patch
from urllib.parse import parse_qs, urlsplit

import orjson
import requests
import responses
import time_machine
from django.conf import settings
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import RequestFactory
from django.utils.timezone import now as timezone_now
from oauth2_provider.models import AccessToken, Application, Grant, RefreshToken
from oauth2_provider.oauth2_backends import get_oauthlib_core
from typing_extensions import override

from zerver.actions.create_user import do_reactivate_user
from zerver.actions.oauth_apps import do_approve_oauth_app, do_withdraw_oauth_app_approval
from zerver.actions.realm_settings import do_deactivate_realm, do_reactivate_realm
from zerver.actions.users import do_deactivate_user
from zerver.lib.test_classes import ZulipTestCase
from zerver.models import OAuthAppApproval, Realm, RealmAuditLog, UserProfile
from zerver.models.realm_audit_logs import AuditLogEventType
from zerver.models.realms import get_realm

if TYPE_CHECKING:
    from django.test.client import _MonkeyPatchedWSGIResponse as TestHttpResponse

REDIRECT_URI = "https://app.example/callback"

CLAUDE_CODE_CLIENT_ID = "https://claude.ai/oauth/claude-code-client-metadata"
CLAUDE_CODE_REDIRECT_URI = "http://localhost:3118/callback"

# The example verifier from RFC 7636 Appendix B.
CODE_VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
# S256 is the unpadded base64url encoding of the verifier's SHA-256 digest.
CODE_CHALLENGE = (
    base64.urlsafe_b64encode(hashlib.sha256(CODE_VERIFIER.encode()).digest()).rstrip(b"=").decode()
)


def token_checksum(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class OAuthProviderTest(ZulipTestCase):
    @override
    def setUp(self) -> None:
        super().setUp()
        self.application = Application.objects.create(
            name="Test app",
            client_type=Application.CLIENT_PUBLIC,
            authorization_grant_type=Application.GRANT_AUTHORIZATION_CODE,
            redirect_uris=REDIRECT_URI,
        )
        OAuthAppApproval.objects.create(
            realm=get_realm("zulip"), client_id=self.application.client_id
        )
        self.mcp_resource = f"{get_realm('zulip').url}/mcp"

    def authorize_params(self, **overrides: str) -> dict[str, str]:
        return {
            "response_type": "code",
            "client_id": self.application.client_id,
            "redirect_uri": REDIRECT_URI,
            "scope": "mcp_read",
            "state": "test-state",
            "code_challenge": CODE_CHALLENGE,
            "code_challenge_method": "S256",
            "resource": self.mcp_resource,
            **overrides,
        }

    def get_redirect_params(
        self, result: "TestHttpResponse", redirect_uri: str = REDIRECT_URI
    ) -> dict[str, list[str]]:
        self.assertEqual(result.status_code, 302)
        redirect_url = urlsplit(result["Location"])
        self.assertEqual(redirect_url._replace(query="").geturl(), redirect_uri)
        return parse_qs(redirect_url.query)

    def get_authorization_code(self) -> str:
        self.login("hamlet")
        result = self.client_post("/o/authorize/", {**self.authorize_params(), "allow": "true"})
        return self.get_redirect_params(result)["code"][0]

    def request_tokens(self, code: str, **extra: str) -> "TestHttpResponse":
        return self.client_post(
            "/o/token/",
            {
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": REDIRECT_URI,
                "client_id": self.application.client_id,
                "code_verifier": CODE_VERIFIER,
                **extra,
            },
        )

    # Returns the token endpoint's parsed JSON response.
    def exchange_code(self) -> dict[str, Any]:
        result = self.request_tokens(self.get_authorization_code())
        self.assertEqual(result.status_code, 200)
        return orjson.loads(result.content)

    def refresh(self, refresh_token: str) -> "TestHttpResponse":
        return self.client_post(
            "/o/token/",
            {
                "grant_type": "refresh_token",
                "refresh_token": refresh_token,
                "client_id": self.application.client_id,
            },
        )

    def test_authorization_server_metadata(self) -> None:
        result = self.client_get("/.well-known/oauth-authorization-server")
        self.assertEqual(result.status_code, 200)
        realm_url = get_realm("zulip").url
        self.assertEqual(
            orjson.loads(result.content),
            {
                "issuer": realm_url,
                "authorization_endpoint": f"{realm_url}/o/authorize/",
                "token_endpoint": f"{realm_url}/o/token/",
                "revocation_endpoint": f"{realm_url}/o/revoke-token/",
                "response_types_supported": ["code"],
                "grant_types_supported": ["authorization_code", "refresh_token"],
                "code_challenge_methods_supported": ["S256"],
                "token_endpoint_auth_methods_supported": ["none"],
                "revocation_endpoint_auth_methods_supported": ["none"],
                "scopes_supported": ["mcp_read", "offline_access"],
                "authorization_response_iss_parameter_supported": True,
                "client_id_metadata_document_supported": True,
            },
        )

    def test_consent_page(self) -> None:
        self.login("hamlet")
        result = self.client_get("/o/authorize/", self.authorize_params())
        self.assert_in_success_response(
            [
                "<b>Test app</b> wants to access your Zulip account",
                "<b>Test app</b> will be able to read",
                "in Zulip Dev.",
                'name="state" value="test-state"',
                f'name="code_challenge" value="{CODE_CHALLENGE}"',
            ],
            result,
        )
        self.assert_not_in_success_response(['id="footer"'], result)

    def test_consent_page_escapes_app_name(self) -> None:
        self.application.name = "<i>Test</i> & app"
        self.application.save()
        self.login("hamlet")
        result = self.client_get("/o/authorize/", self.authorize_params())
        self.assert_in_success_response(["<b>&lt;i&gt;Test&lt;/i&gt; &amp; app</b>"], result)
        self.assert_not_in_success_response(["<i>Test</i>"], result)

    def test_consent_page_ignores_approval_prompt_auto(self) -> None:
        self.exchange_code()
        result = self.client_get("/o/authorize/", self.authorize_params(approval_prompt="auto"))
        self.assert_in_success_response(
            ["<b>Test app</b> wants to access your Zulip account"], result
        )

    def test_logged_out_user_is_sent_to_login(self) -> None:
        result = self.client_get("/o/authorize/", self.authorize_params())
        self.assertEqual(result.status_code, 302)
        login_url = urlsplit(result["Location"])
        self.assertEqual(login_url.path, settings.HOME_NOT_LOGGED_IN)
        self.assertTrue(parse_qs(login_url.query)["next"][0].startswith("/o/authorize/?"))

    def test_allow_redirects_with_code(self) -> None:
        self.login("hamlet")
        result = self.client_post("/o/authorize/", {**self.authorize_params(), "allow": "true"})
        params = self.get_redirect_params(result)
        self.assertEqual(params["state"], ["test-state"])
        self.assertEqual(params["iss"], [self.example_user("hamlet").realm.url])
        grant = Grant.objects.get(code=params["code"][0])
        self.assertEqual(grant.user, self.example_user("hamlet"))
        self.assertEqual(grant.code_challenge, CODE_CHALLENGE)
        self.assertEqual(grant.resource, [self.mcp_resource])

    def test_offline_access_scope_is_accepted(self) -> None:
        self.login("hamlet")
        params = self.authorize_params(scope="mcp_read offline_access")
        result = self.client_get("/o/authorize/", params)
        self.assertEqual(result.status_code, 200)
        result = self.client_post("/o/authorize/", {**params, "allow": "true"})
        result = self.request_tokens(self.get_redirect_params(result)["code"][0])
        self.assertEqual(result.status_code, 200)
        tokens = orjson.loads(result.content)
        self.assertEqual(tokens["scope"], "mcp_read offline_access")
        self.assertIn("refresh_token", tokens)

    def test_deny_redirects_with_access_denied(self) -> None:
        self.login("hamlet")
        result = self.client_post("/o/authorize/", self.authorize_params())
        params = self.get_redirect_params(result)
        self.assertEqual(params["error"], ["access_denied"])
        self.assertEqual(params["state"], ["test-state"])
        self.assertFalse(Grant.objects.exists())

    def test_pkce_s256_is_required(self) -> None:
        self.login("hamlet")
        params = self.authorize_params()
        del params["code_challenge"], params["code_challenge_method"]
        result = self.client_get("/o/authorize/", params)
        self.assertEqual(self.get_redirect_params(result)["error"], ["invalid_request"])

        # The plain method is only rejected when the code is created.
        params = self.authorize_params(code_challenge=CODE_VERIFIER, code_challenge_method="plain")
        result = self.client_post("/o/authorize/", {**params, "allow": "true"})
        self.assertEqual(self.get_redirect_params(result)["error"], ["invalid_request"])
        self.assertFalse(Grant.objects.exists())

    def test_resource_must_be_this_orgs_mcp_server(self) -> None:
        self.login("hamlet")
        params = self.authorize_params()
        del params["resource"]
        for bad_params in [
            params,
            self.authorize_params(resource=f"{get_realm('lear').url}/mcp"),
        ]:
            result = self.client_get("/o/authorize/", bad_params)
            redirect_params = self.get_redirect_params(result)
            self.assertEqual(redirect_params["error"], ["invalid_target"])
            self.assertEqual(redirect_params["state"], ["test-state"])

    def test_allow_ignores_the_resource_sent_back_by_the_consent_page(self) -> None:
        self.login("hamlet")
        params = self.authorize_params()
        del params["resource"]
        for allow_params in [
            params,
            self.authorize_params(resource="https://evil.example/mcp"),
        ]:
            result = self.client_post("/o/authorize/", {**allow_params, "allow": "true"})
            grant = Grant.objects.get(code=self.get_redirect_params(result)["code"][0])
            self.assertEqual(grant.resource, [self.mcp_resource])

    def test_token_cannot_be_for_another_resource(self) -> None:
        result = self.request_tokens(
            self.get_authorization_code(), resource="https://evil.example/mcp"
        )
        self.assertEqual(result.status_code, 400)
        self.assertEqual(orjson.loads(result.content)["error"], "invalid_target")
        self.assertFalse(AccessToken.objects.exists())

    def test_loopback_redirect_uri_allows_any_port(self) -> None:
        self.login("hamlet")
        for host in ["localhost", "127.0.0.1", "[::1]"]:
            self.application.redirect_uris = f"http://{host}/callback"
            self.application.save()
            redirect_uri = f"http://{host}:3118/callback"
            result = self.client_post(
                "/o/authorize/",
                {**self.authorize_params(redirect_uri=redirect_uri), "allow": "true"},
            )
            self.assertIn("code", self.get_redirect_params(result, redirect_uri))

    def assert_cimd_client_can_connect(
        self, client_metadata: dict[str, object], redirect_uri: str, name_in_allowlist: str
    ) -> None:
        client_id = client_metadata["client_id"]
        assert isinstance(client_id, str)
        # Approved before its first use creates the app's row.
        OAuthAppApproval.objects.create(realm=get_realm("zulip"), client_id=client_id)
        self.login("hamlet")
        authorize_params = self.authorize_params(client_id=client_id, redirect_uri=redirect_uri)
        with responses.RequestsMock() as requests_mock:
            requests_mock.get(client_id, json=client_metadata)
            result = self.client_get("/o/authorize/", authorize_params)
            # The name in the allowlist always overrides the one in the CIMD response.
            self.assert_in_success_response(
                [f"<b>{name_in_allowlist}</b> wants to access your Zulip account"], result
            )
            application = Application.objects.get(client_id=client_id)
            self.assertEqual(application.registration_source, Application.RegistrationSource.CIMD)
            self.assertEqual(application.client_type, Application.CLIENT_PUBLIC)
            self.assertEqual(application.name, name_in_allowlist)

            result = self.client_post("/o/authorize/", {**authorize_params, "allow": "true"})
            code = self.get_redirect_params(result, redirect_uri)["code"][0]
            result = self.request_tokens(code, client_id=client_id, redirect_uri=redirect_uri)
            self.assertEqual(result.status_code, 200)
            # The stored row is used from then on.
            self.assert_length(requests_mock.calls, 1)

    def test_allowlisted_cimd_client_can_connect(self) -> None:
        self.assert_cimd_client_can_connect(
            {
                "client_id": CLAUDE_CODE_CLIENT_ID,
                "client_name": "Not Claude Code",
                "redirect_uris": ["http://localhost/callback", "http://127.0.0.1/callback"],
                "grant_types": ["authorization_code", "refresh_token"],
                "response_types": ["code"],
                "token_endpoint_auth_method": "none",
            },
            redirect_uri=CLAUDE_CODE_REDIRECT_URI,
            name_in_allowlist="Claude Code",
        )

    def test_claude_and_chatgpt_documents_are_accepted(self) -> None:
        # Their published documents, which django-oauth-toolkit 3.4.2
        # refuses as they are.
        self.assert_cimd_client_can_connect(
            {
                "client_id": "https://claude.ai/oauth/mcp-oauth-client-metadata",
                "client_name": "Claude",
                "client_uri": "https://claude.ai",
                "redirect_uris": ["https://claude.ai/api/mcp/auth_callback"],
                "grant_types": [
                    "authorization_code",
                    "refresh_token",
                    "urn:ietf:params:oauth:grant-type:jwt-bearer",
                ],
                "response_types": ["code"],
                "token_endpoint_auth_method": "none",
            },
            redirect_uri="https://claude.ai/api/mcp/auth_callback",
            name_in_allowlist="Claude",
        )
        self.assert_cimd_client_can_connect(
            {
                "client_id": "https://chatgpt.com/oauth/client.json",
                "client_uri": "https://chatgpt.com/",
                "redirect_uris": ["https://chatgpt.com/connector_platform_oauth_redirect"],
                "token_endpoint_auth_method": "private_key_jwt",
                "token_endpoint_auth_methods_supported": ["none", "private_key_jwt"],
                "grant_types": [
                    "authorization_code",
                    "refresh_token",
                    "urn:ietf:params:oauth:grant-type:jwt-bearer",
                ],
                "response_types": ["code"],
                "client_name": "ChatGPT",
                "logo_uri": "https://persistent.oaistatic.com/sonic/misc/openai-logo.png",
                "token_endpoint_auth_signing_alg": "RS256",
                "jwks_uri": "https://chatgpt.com/oauth/jwks.json",
            },
            redirect_uri="https://chatgpt.com/connector_platform_oauth_redirect",
            name_in_allowlist="ChatGPT",
        )

    def assert_cimd_document_refused(self, client_metadata: dict[str, object], error: str) -> None:
        client_id = client_metadata["client_id"]
        assert isinstance(client_id, str)
        with (
            self.settings(OAUTH_CIMD_CLIENTS={client_id: "Example app"}),
            responses.RequestsMock() as requests_mock,
            self.assertLogs("oauth2_provider.cimd", level="INFO") as logs,
        ):
            requests_mock.get(client_id, json=client_metadata)
            result = self.client_get("/o/authorize/", self.authorize_params(client_id=client_id))
        self.assertEqual(result.status_code, 400)
        self.assertEqual(
            logs.output,
            [
                (
                    f"INFO:oauth2_provider.cimd:CIMD resolution failed for '{client_id}': "
                    f"CIMDError({error!r})"
                )
            ],
        )
        self.assertFalse(Application.objects.filter(client_id=client_id).exists())

    def test_cimd_document_with_nothing_we_support_is_refused(self) -> None:
        self.login("hamlet")
        self.assert_cimd_document_refused(
            {
                "client_id": "https://app.example/private-key-jwt-only.json",
                "redirect_uris": [REDIRECT_URI],
                "token_endpoint_auth_method": "private_key_jwt",
                "token_endpoint_auth_methods_supported": ["private_key_jwt"],
            },
            "CIMD clients must be public; got token_endpoint_auth_method 'private_key_jwt'",
        )
        self.assert_cimd_document_refused(
            {
                "client_id": "https://app.example/client-secret.json",
                "redirect_uris": [REDIRECT_URI],
                "token_endpoint_auth_method": "client_secret_basic",
                "token_endpoint_auth_methods_supported": ["none", "client_secret_basic"],
            },
            "CIMD clients must be public; got token_endpoint_auth_method 'client_secret_basic'",
        )
        self.assert_cimd_document_refused(
            {
                "client_id": "https://app.example/jwt-bearer-only.json",
                "redirect_uris": [REDIRECT_URI],
                "grant_types": ["urn:ietf:params:oauth:grant-type:jwt-bearer"],
            },
            "client metadata must declare exactly one non-refresh grant type",
        )

    def test_cimd_client_not_on_allowlist_is_not_fetched(self) -> None:
        self.login("hamlet")
        client_id = "https://app.example/unlisted.json"
        with responses.RequestsMock() as requests_mock:
            result = self.client_get("/o/authorize/", self.authorize_params(client_id=client_id))
            self.assert_length(requests_mock.calls, 0)
        self.assertEqual(result.status_code, 400)
        self.assert_in_response("This app can't connect to Zulip", result)
        self.assertFalse(Application.objects.filter(client_id=client_id).exists())

    def test_cimd_document_fetch_failure(self) -> None:
        self.login("hamlet")
        client_id = "https://app.example/client-metadata.json"
        with (
            self.settings(OAUTH_CIMD_CLIENTS={client_id: "Example app"}),
            responses.RequestsMock() as requests_mock,
            self.assertLogs("oauth2_provider.cimd", level="INFO") as logs,
        ):
            requests_mock.get(client_id, body=requests.ConnectionError("Connection refused"))
            result = self.client_get("/o/authorize/", self.authorize_params(client_id=client_id))
        self.assertEqual(result.status_code, 400)
        self.assert_in_response("This app can't connect to Zulip", result)
        self.assertEqual(
            logs.output,
            [
                (
                    f"INFO:oauth2_provider.cimd:CIMD resolution failed for '{client_id}': "
                    "CIMDError('could not fetch client_id document: Connection refused')"
                )
            ],
        )
        self.assertFalse(Application.objects.filter(client_id=client_id).exists())

    def test_cimd_client_removed_from_allowlist_is_refused(self) -> None:
        self.application = Application.objects.create(
            client_id=CLAUDE_CODE_CLIENT_ID,
            name="Claude Code",
            client_type=Application.CLIENT_PUBLIC,
            authorization_grant_type=Application.GRANT_AUTHORIZATION_CODE,
            redirect_uris=REDIRECT_URI,
            registration_source=Application.RegistrationSource.CIMD,
            cimd_expires_at=timezone_now() + timedelta(days=1),
        )
        OAuthAppApproval.objects.create(realm=get_realm("zulip"), client_id=CLAUDE_CODE_CLIENT_ID)
        # The stored row is still fresh, so nothing is fetched.
        tokens = self.exchange_code()
        with self.settings(OAUTH_CIMD_CLIENTS={}):
            result = self.refresh(tokens["refresh_token"])
            self.assertEqual(result.status_code, 401)
            self.assertEqual(orjson.loads(result.content)["error"], "invalid_client")
            self.assertEqual(AccessToken.objects.count(), 1)

            result = self.client_get("/o/authorize/", self.authorize_params())
            self.assertEqual(result.status_code, 400)
            self.assert_in_response("This app can't connect to Zulip", result)

    def test_mismatched_redirect_uri_is_not_redirected_to(self) -> None:
        self.login("hamlet")
        result = self.client_get(
            "/o/authorize/", self.authorize_params(redirect_uri="https://evil.example/callback")
        )
        self.assertEqual(result.status_code, 400)
        self.assert_in_response("This app can't connect to Zulip", result)

    def test_code_exchange_stores_tokens_hashed(self) -> None:
        tokens = self.exchange_code()
        self.assertEqual(tokens["token_type"], "Bearer")
        self.assertEqual(tokens["scope"], "mcp_read")
        self.assertEqual(tokens["expires_in"], 60 * 60)

        access_token = AccessToken.objects.get(
            token_checksum=token_checksum(tokens["access_token"])
        )
        self.assertEqual(access_token.token, "")
        self.assertEqual(access_token.user, self.example_user("hamlet"))
        self.assertEqual(access_token.resource, [self.mcp_resource])
        refresh_token = RefreshToken.objects.get(
            token_checksum=token_checksum(tokens["refresh_token"])
        )
        self.assertEqual(refresh_token.token, "")
        self.assertFalse(Grant.objects.exists())

    def test_refresh_token_reuse_revokes_the_sign_in(self) -> None:
        tokens = self.exchange_code()
        result = self.refresh(tokens["refresh_token"])
        self.assertEqual(result.status_code, 200)
        new_tokens = orjson.loads(result.content)
        self.assertNotEqual(new_tokens["refresh_token"], tokens["refresh_token"])

        result = self.refresh(tokens["refresh_token"])
        self.assertEqual(result.status_code, 400)
        self.assertEqual(orjson.loads(result.content)["error"], "invalid_grant")
        self.assertFalse(
            AccessToken.objects.filter(
                token_checksum=token_checksum(new_tokens["access_token"])
            ).exists()
        )
        new_refresh_token = RefreshToken.objects.get(
            token_checksum=token_checksum(new_tokens["refresh_token"])
        )
        self.assertIsNotNone(new_refresh_token.revoked)

    def test_app_not_approved_by_this_organization_cannot_connect(self) -> None:
        OAuthAppApproval.objects.filter(client_id=self.application.client_id).update(
            realm=get_realm("lear")
        )
        self.login("hamlet")
        result = self.client_get("/o/authorize/", self.authorize_params())
        self.assertEqual(result.status_code, 400)
        self.assert_in_response("Your organization hasn&#39;t approved this app.", result)

        # Posting the consent form without seeing it doesn't issue a code.
        result = self.client_post("/o/authorize/", {**self.authorize_params(), "allow": "true"})
        self.assertEqual(result.status_code, 400)
        self.assert_in_response("Your organization hasn&#39;t approved this app.", result)
        self.assertFalse(Grant.objects.exists())

    def test_withdrawn_approval_stops_new_tokens(self) -> None:
        tokens = self.exchange_code()
        code = self.get_authorization_code()
        # Another organization approving the app doesn't count.
        OAuthAppApproval.objects.filter(client_id=self.application.client_id).update(
            realm=get_realm("lear")
        )

        result = self.request_tokens(code)
        self.assertEqual(result.status_code, 400)
        self.assertEqual(orjson.loads(result.content)["error"], "invalid_grant")
        result = self.refresh(tokens["refresh_token"])
        self.assertEqual(result.status_code, 400)
        self.assertEqual(orjson.loads(result.content)["error"], "invalid_grant")
        self.assertEqual(AccessToken.objects.count(), 1)

    def test_approve_app_by_command(self) -> None:
        realm = get_realm("zulip")
        call_command("oauth_app_approval", "--realm=zulip", "--op=approve", CLAUDE_CODE_CLIENT_ID)
        self.assertTrue(
            OAuthAppApproval.objects.filter(realm=realm, client_id=CLAUDE_CODE_CLIENT_ID).exists()
        )
        audit_log = RealmAuditLog.objects.get(
            realm=realm, event_type=AuditLogEventType.OAUTH_APP_APPROVED
        )
        self.assertEqual(audit_log.extra_data, {"client_id": CLAUDE_CODE_CLIENT_ID})

        with patch("builtins.print") as mock_print:
            call_command("oauth_app_approval", "--realm=zulip")
        self.assertEqual(
            mock_print.mock_calls,
            [
                call(f"Test app: {self.application.client_id}"),
                call(f"Claude Code: {CLAUDE_CODE_CLIENT_ID}"),
            ],
        )
        with self.settings(OAUTH_CIMD_CLIENTS={}), patch("builtins.print") as mock_print:
            call_command("oauth_app_approval", "--realm=zulip")
        self.assertEqual(mock_print.mock_calls[1], call(f"Unknown app: {CLAUDE_CODE_CLIENT_ID}"))

        with self.assertRaisesRegex(CommandError, "The app is already approved."):
            call_command(
                "oauth_app_approval", "--realm=zulip", "--op=approve", CLAUDE_CODE_CLIENT_ID
            )
        for client_id in ["unregistered", "https://app.example/oauth/client.json"]:
            with self.assertRaisesRegex(
                CommandError, f"No OAuth app has the client ID {client_id}."
            ):
                call_command("oauth_app_approval", "--realm=zulip", "--op=approve", client_id)
        with self.assertRaisesRegex(CommandError, "Specify the app's client ID."):
            call_command("oauth_app_approval", "--realm=zulip", "--op=approve")
        with (
            self.settings(ENABLE_ZULIP_OAUTH=False),
            self.assertRaisesRegex(CommandError, "OAuth isn't enabled on this server."),
        ):
            call_command("oauth_app_approval", "--realm=zulip")

    def test_approval_actions_record_the_acting_user(self) -> None:
        iago = self.example_user("iago")
        approval = do_approve_oauth_app(iago.realm, CLAUDE_CODE_CLIENT_ID, acting_user=iago)
        self.assertEqual(OAuthAppApproval.objects.get(id=approval.id).approved_by, iago)
        do_withdraw_oauth_app_approval(approval, acting_user=iago)
        audit_logs = RealmAuditLog.objects.filter(
            realm=iago.realm,
            event_type__in=[
                AuditLogEventType.OAUTH_APP_APPROVED,
                AuditLogEventType.OAUTH_APP_APPROVAL_WITHDRAWN,
            ],
        ).order_by("id")
        self.assertEqual(
            [(audit_log.event_type, audit_log.acting_user) for audit_log in audit_logs],
            [
                (AuditLogEventType.OAUTH_APP_APPROVED, iago),
                (AuditLogEventType.OAUTH_APP_APPROVAL_WITHDRAWN, iago),
            ],
        )

    def test_withdrawing_approval_disconnects_members(self) -> None:
        tokens = self.exchange_code()
        self.get_authorization_code()
        zulip_realm = get_realm("zulip")
        # The app's tokens in other organizations, and other apps'
        # tokens in this one, aren't affected.
        king = self.lear_user("king")
        OAuthAppApproval.objects.create(realm=king.realm, client_id=self.application.client_id)
        other_application = Application.objects.create(
            name="Other app",
            client_type=Application.CLIENT_PUBLIC,
            authorization_grant_type=Application.GRANT_AUTHORIZATION_CODE,
            redirect_uris=REDIRECT_URI,
        )
        expires = timezone_now() + timedelta(hours=1)
        unaffected_tokens = [
            AccessToken.objects.create(
                user=king, application=self.application, token="king-token", expires=expires
            ),
            AccessToken.objects.create(
                user=self.example_user("hamlet"),
                application=other_application,
                token="other-app-token",
                expires=expires,
            ),
        ]

        call_command(
            "oauth_app_approval",
            "--realm=zulip",
            "--op=withdraw",
            self.application.client_id,
        )
        self.assertFalse(OAuthAppApproval.objects.filter(realm=zulip_realm).exists())
        self.assertFalse(Grant.objects.exists())
        self.assertFalse(RefreshToken.objects.exists())
        self.assertEqual(set(AccessToken.objects.all()), set(unaffected_tokens))
        audit_log = RealmAuditLog.objects.get(
            realm=zulip_realm, event_type=AuditLogEventType.OAUTH_APP_APPROVAL_WITHDRAWN
        )
        self.assertEqual(audit_log.extra_data, {"client_id": self.application.client_id})

        with self.assertRaisesRegex(CommandError, "The app isn't approved."):
            call_command(
                "oauth_app_approval",
                "--realm=zulip",
                "--op=withdraw",
                self.application.client_id,
            )

        # Approving the app again doesn't reconnect anyone.
        call_command(
            "oauth_app_approval", "--realm=zulip", "--op=approve", self.application.client_id
        )
        result = self.refresh(tokens["refresh_token"])
        self.assertEqual(result.status_code, 400)
        self.assertEqual(orjson.loads(result.content)["error"], "invalid_grant")

    def test_deactivated_user_gets_no_tokens(self) -> None:
        code = self.get_authorization_code()
        do_deactivate_user(self.example_user("hamlet"), acting_user=None)
        result = self.request_tokens(code)
        self.assertEqual(result.status_code, 400)
        self.assertEqual(orjson.loads(result.content)["error"], "invalid_grant")
        self.assertFalse(AccessToken.objects.exists())

    def test_deactivating_user_disconnects_their_apps(self) -> None:
        hamlet = self.example_user("hamlet")
        tokens = self.exchange_code()
        self.get_authorization_code()
        unaffected_token = AccessToken.objects.create(
            user=self.example_user("othello"),
            application=self.application,
            token="othello-token",
            expires=timezone_now() + timedelta(hours=1),
        )

        do_deactivate_user(hamlet, acting_user=None)
        self.assertFalse(Grant.objects.exists())
        self.assertFalse(RefreshToken.objects.exists())
        self.assertEqual(list(AccessToken.objects.all()), [unaffected_token])

        # Reactivating doesn't bring the old sign-in back.
        do_reactivate_user(hamlet, acting_user=None)
        result = self.refresh(tokens["refresh_token"])
        self.assertEqual(result.status_code, 400)
        self.assertEqual(orjson.loads(result.content)["error"], "invalid_grant")

    def test_deactivating_org_disconnects_its_members(self) -> None:
        zulip_realm = get_realm("zulip")
        tokens = self.exchange_code()
        self.get_authorization_code()
        unaffected_token = AccessToken.objects.create(
            user=self.lear_user("king"),
            application=self.application,
            token="king-token",
            expires=timezone_now() + timedelta(hours=1),
        )

        do_deactivate_realm(
            zulip_realm,
            acting_user=None,
            deactivation_reason="owner_request",
            email_owners=False,
        )
        self.assertFalse(Grant.objects.exists())
        self.assertFalse(RefreshToken.objects.exists())
        self.assertEqual(list(AccessToken.objects.all()), [unaffected_token])

        # Reactivating doesn't bring the old sign-in back.
        do_reactivate_realm(zulip_realm)
        result = self.refresh(tokens["refresh_token"])
        self.assertEqual(result.status_code, 400)
        self.assertEqual(orjson.loads(result.content)["error"], "invalid_grant")

    # Deactivating deletes the tokens, but the validator also refuses an
    # inactive user or organization, for a request that races the
    # deactivation. These tests set the flags directly to reach that
    # check.
    def test_inactive_user_cannot_refresh(self) -> None:
        tokens = self.exchange_code()
        UserProfile.objects.filter(id=self.example_user("hamlet").id).update(is_active=False)
        result = self.refresh(tokens["refresh_token"])
        self.assertEqual(result.status_code, 400)
        self.assertEqual(orjson.loads(result.content)["error"], "invalid_grant")
        self.assertEqual(AccessToken.objects.count(), 1)

    def test_inactive_org_cannot_refresh(self) -> None:
        tokens = self.exchange_code()
        Realm.objects.filter(string_id="zulip").update(deactivated=True)
        result = self.refresh(tokens["refresh_token"])
        self.assertEqual(result.status_code, 400)
        self.assertEqual(orjson.loads(result.content)["error"], "invalid_grant")
        self.assertEqual(AccessToken.objects.count(), 1)

    # Checks an access token the way a resource server such as /mcp does.
    def verify_access_token(self, access_token: str) -> tuple[bool, dict[str, str] | None]:
        request = RequestFactory().get(
            "/mcp",
            HTTP_HOST=urlsplit(get_realm("zulip").url).netloc,
            HTTP_AUTHORIZATION=f"Bearer {access_token}",
        )
        valid, oauthlib_request = get_oauthlib_core().verify_request(request, scopes=["mcp_read"])
        return valid, getattr(oauthlib_request, "oauth2_error", None)

    def test_access_token_is_accepted(self) -> None:
        tokens = self.exchange_code()
        self.assertEqual(self.verify_access_token(tokens["access_token"]), (True, None))

    def test_access_token_expires_after_an_hour(self) -> None:
        now = timezone_now()
        with time_machine.travel(now, tick=False):
            tokens = self.exchange_code()
        expiry = now + timedelta(hours=1)
        with time_machine.travel(expiry - timedelta(seconds=1), tick=False):
            self.assertEqual(self.verify_access_token(tokens["access_token"]), (True, None))
        with time_machine.travel(expiry + timedelta(seconds=1), tick=False):
            valid, error = self.verify_access_token(tokens["access_token"])
        self.assertFalse(valid)
        assert error is not None
        self.assertEqual(error["error"], "invalid_token")

    def test_inactive_user_cannot_use_access_token(self) -> None:
        tokens = self.exchange_code()
        UserProfile.objects.filter(id=self.example_user("hamlet").id).update(is_active=False)
        valid, error = self.verify_access_token(tokens["access_token"])
        self.assertFalse(valid)
        assert error is not None
        self.assertEqual(error["error"], "invalid_token")

    def test_inactive_org_cannot_use_access_token(self) -> None:
        tokens = self.exchange_code()
        Realm.objects.filter(string_id="zulip").update(deactivated=True)
        valid, error = self.verify_access_token(tokens["access_token"])
        self.assertFalse(valid)
        assert error is not None
        self.assertEqual(error["error"], "invalid_token")

    def test_unused_refresh_token_expires_after_90_days(self) -> None:
        now = timezone_now()
        with time_machine.travel(now, tick=False):
            tokens = self.exchange_code()
            other_tokens = self.exchange_code()
        # Counted from when the access token expires, an hour after it's issued.
        expiry = now + timedelta(hours=1, days=90)
        with time_machine.travel(expiry - timedelta(seconds=1), tick=False):
            result = self.refresh(tokens["refresh_token"])
        self.assertEqual(result.status_code, 200)
        with time_machine.travel(expiry + timedelta(seconds=1), tick=False):
            result = self.refresh(other_tokens["refresh_token"])
        self.assertEqual(result.status_code, 400)
        self.assertEqual(orjson.loads(result.content)["error"], "invalid_grant")

    def test_revoke_access_token(self) -> None:
        tokens = self.exchange_code()
        result = self.client_post(
            "/o/revoke-token/",
            {"token": tokens["access_token"], "client_id": self.application.client_id},
        )
        self.assertEqual(result.status_code, 200)
        self.assertFalse(AccessToken.objects.exists())
        refresh_token = RefreshToken.objects.get(
            token_checksum=token_checksum(tokens["refresh_token"])
        )
        self.assertIsNotNone(refresh_token.revoked)
