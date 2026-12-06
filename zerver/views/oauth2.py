from django.http import HttpRequest, HttpResponse, QueryDict
from oauth2_provider.exceptions import OAuthToolkitError
from oauth2_provider.views import AuthorizationView
from oauthlib.oauth2.rfc6749.errors import CustomOAuth2Error
from typing_extensions import override

from zerver.models import UserProfile


class ZulipAuthorizationView(AuthorizationView):
    template_name = "zerver/oauth2/authorize.html"

    # Tokens only work with this organization's MCP server, so apps
    # must name it as the resource (RFC 8707) when asking for access.
    def get_mcp_resource(self) -> str:
        assert isinstance(self.request.user, UserProfile)
        return f"{self.request.user.realm.url}/mcp"

    @override
    def get(self, request: HttpRequest, *args: object, **kwargs: object) -> HttpResponse:
        # Ask for consent every time, even when the app sends the
        # nonstandard approval_prompt=auto to skip this page.
        if "approval_prompt" in request.GET:
            query = request.GET.copy()
            del query["approval_prompt"]
            request.GET = QueryDict(query.urlencode())
        return super().get(request, *args, **kwargs)

    @override
    def validate_authorization_request(
        self, request: HttpRequest
    ) -> tuple[list[str], dict[str, object]]:
        scopes, credentials = super().validate_authorization_request(request)
        mcp_resource = self.get_mcp_resource()
        if request.GET.getlist("resource") != [mcp_resource]:
            raise OAuthToolkitError(
                error=CustomOAuth2Error(
                    error="invalid_target",
                    description=f"The resource must be {mcp_resource}.",
                    state=credentials["state"],
                ),
                redirect_uri=credentials["redirect_uri"],
            )
        return scopes, credentials

    @override
    def create_authorization_response(
        self, request: HttpRequest, scopes: str, credentials: dict[str, object], allow: bool
    ) -> tuple[str, dict[str, str], str | None, int]:
        # The consent page sends the resource back in a hidden field,
        # so set it here instead of trusting that.
        credentials["resource"] = [self.get_mcp_resource()]
        return super().create_authorization_response(request, scopes, credentials, allow)
