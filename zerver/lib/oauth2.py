from oauth2_provider.oauth2_validators import OAuth2Validator
from oauthlib.common import Request
from typing_extensions import override

from zerver.models import UserProfile


class ZulipOAuth2Validator(OAuth2Validator):
    # Users who were deactivated after allowing an app, or whose
    # organization was, shouldn't get new tokens for it or keep using
    # the ones they have.
    def is_user_active(self, request: Request) -> bool:
        user_profile = request.user
        assert isinstance(user_profile, UserProfile)
        return user_profile.is_active and not user_profile.realm.deactivated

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
        return super().validate_code(
            client_id, code, client, request, *args, **kwargs
        ) and self.is_user_active(request)

    @override
    def validate_refresh_token(
        self, refresh_token: str, client: object, request: Request, *args: object, **kwargs: object
    ) -> bool:
        return super().validate_refresh_token(
            refresh_token, client, request, *args, **kwargs
        ) and self.is_user_active(request)
