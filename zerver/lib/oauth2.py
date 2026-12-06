from oauth2_provider.oauth2_validators import OAuth2Validator
from oauthlib.common import Request
from typing_extensions import override

from zerver.models import UserProfile


class ZulipOAuth2Validator(OAuth2Validator):
    # Users who were deactivated after allowing an app, or whose
    # organization was, shouldn't get new tokens for it.
    def is_user_active(self, request: Request) -> bool:
        user_profile = request.user
        assert isinstance(user_profile, UserProfile)
        return user_profile.is_active and not user_profile.realm.deactivated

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
