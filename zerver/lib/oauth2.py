import requests
import urllib3
from django.conf import settings
from oauth2_provider.cimd import CIMDError, SafeMetadataFetcher, is_cimd_client_id
from oauth2_provider.models import AccessToken, Application, Grant, RefreshToken
from oauth2_provider.oauth2_validators import OAuth2Validator
from oauth2_provider.settings import oauth2_settings
from oauthlib.common import Request
from typing_extensions import override

from zerver.lib.outgoing_http import OutgoingSession
from zerver.models import OAuthAppApproval, Realm, UserProfile


def is_oauth_app_approved(realm_id: int, client_id: str) -> bool:
    return OAuthAppApproval.objects.filter(realm_id=realm_id, client_id=client_id).exists()


# Returns None for client IDs that aren't on the CIMD allowlist or
# registered.
def get_oauth_app_name(client_id: str) -> str | None:
    if is_cimd_client_id(client_id):
        return settings.OAUTH_CIMD_CLIENTS.get(client_id)
    application = Application.objects.filter(client_id=client_id).first()
    if application is None:
        return None
    return application.name


def revoke_oauth_app_tokens(realm: Realm, client_id: str) -> None:
    # Refresh tokens are deleted rather than marked revoked, since
    # that only serves to detect reuse within a sign-in, and these
    # sign-ins are gone entirely.
    for model in [Grant, AccessToken, RefreshToken]:
        model.objects.filter(user__realm=realm, application__client_id=client_id).delete()


# Deactivating a user or organization deletes their tokens rather than
# only refusing them, so reactivating doesn't bring old sign-ins back.
def revoke_user_oauth_tokens(user_profile: UserProfile) -> None:
    for model in [Grant, AccessToken, RefreshToken]:
        model.objects.filter(user=user_profile).delete()


def revoke_realm_oauth_tokens(realm: Realm) -> None:
    for model in [Grant, AccessToken, RefreshToken]:
        model.objects.filter(user__realm=realm).delete()


class ZulipCIMDMetadataFetcher(SafeMetadataFetcher):
    # Fetch through OutgoingSession, so that the request goes through
    # Smokescreen like Zulip's other outgoing requests.
    @override
    def fetch(self, client_id: str) -> tuple[dict[str, object], int]:
        session = OutgoingSession(
            role="oauth_cimd", timeout=oauth2_settings.CIMD_FETCH_TIMEOUT_SECONDS
        )
        try:
            with session.get(
                client_id,
                headers={"Accept": "application/json"},
                allow_redirects=False,
                stream=True,
            ) as response:
                # requests leaves the raw stream compressed, and claude.ai
                # compresses its documents.
                response.raw.decode_content = True
                metadata, max_age = self._read_document(response.raw)
        except (requests.RequestException, urllib3.exceptions.HTTPError) as e:
            raise CIMDError(f"could not fetch client_id document: {e}") from e

        # We override this to use the client name that's set in the allowlist.
        metadata["client_name"] = settings.OAUTH_CIMD_CLIENTS[client_id]

        # django-oauth-toolkit 3.4.2 refuses Claude's and ChatGPT's
        # documents. Until we upgrade to a release with its fixes for
        # https://github.com/django-oauth/django-oauth-toolkit/issues/1855
        # and /1857, adjust them the way those fixes do.
        grant_types = metadata.get("grant_types")
        if isinstance(grant_types, list):
            # Claude also lists the jwt-bearer grant, which we don't support.
            metadata["grant_types"] = [
                grant_type
                for grant_type in grant_types
                if grant_type in ("authorization_code", "refresh_token")
            ]
        auth_methods = metadata.get("token_endpoint_auth_methods_supported")
        if (
            metadata.get("token_endpoint_auth_method") == "private_key_jwt"
            and isinstance(auth_methods, list)
            and "none" in auth_methods
        ):
            # ChatGPT prefers private_key_jwt, but can also be a public client.
            metadata["token_endpoint_auth_method"] = "none"

        return metadata, max_age


class ZulipOAuth2Validator(OAuth2Validator):
    # oauthlib's client checks on every authorization request, code
    # exchange, token refresh and token revocation come through here,
    # as does every fetch of a client ID metadata document. Refuse CIMD
    # client IDs that aren't on OAUTH_CIMD_CLIENTS, including ones taken
    # off it after their app's row was stored.
    @override
    def _load_application(self, client_id: str, request: Request) -> Application | None:
        if is_cimd_client_id(client_id) and client_id not in settings.OAUTH_CIMD_CLIENTS:
            return None
        return super()._load_application(client_id, request)

    # Users who were deactivated after allowing an app, or whose
    # organization was, shouldn't get new tokens for it or keep using
    # the ones they have.
    def is_user_active(self, request: Request) -> bool:
        user_profile = request.user
        assert isinstance(user_profile, UserProfile)
        return user_profile.is_active and not user_profile.realm.deactivated

    # The organization may have withdrawn its approval of the app since
    # the user allowed it.
    def is_app_approved(self, request: Request) -> bool:
        user_profile = request.user
        assert isinstance(user_profile, UserProfile)
        assert request.client_id is not None
        return is_oauth_app_approved(user_profile.realm_id, request.client_id)

    # Every request made with an access token, such as to /mcp, is
    # checked here. Without the active check, an access token issued
    # before its user or organization was deactivated would keep working
    # until it expires, up to an hour later.
    @override
    def validate_bearer_token(self, token: str, scopes: list[str], request: Request) -> bool:
        if not super().validate_bearer_token(token, scopes, request):
            return False
        if not self.is_user_active(request):
            # Report the failure the way django-oauth-toolkit's own
            # checks do, so that /mcp can put it in the 401 response's
            # WWW-Authenticate header.
            request.oauth2_error = {  # type: ignore[attr-defined] # not in oauthlib's stubs
                "error": "invalid_token",
                "error_description": "The access token is invalid.",
            }
            return False
        return True

    @override
    def validate_code(
        self,
        client_id: str,
        code: str,
        client: object,
        request: Request,
        *args: object,
        **kwargs: object,
    ) -> bool:
        return (
            super().validate_code(client_id, code, client, request, *args, **kwargs)
            and self.is_user_active(request)
            and self.is_app_approved(request)
        )

    @override
    def validate_refresh_token(
        self, refresh_token: str, client: object, request: Request, *args: object, **kwargs: object
    ) -> bool:
        return (
            super().validate_refresh_token(refresh_token, client, request, *args, **kwargs)
            and self.is_user_active(request)
            and self.is_app_approved(request)
        )
