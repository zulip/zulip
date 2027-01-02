# Webhooks for external integrations.
from django.http import HttpRequest, HttpResponse

from zerver.decorator import webhook_view
from zerver.lib.markdown.fenced_code import wrap_in_quote_block
from zerver.lib.response import json_success
from zerver.lib.typed_endpoint import JsonBodyPayload, typed_endpoint
from zerver.lib.validator import WildValue, check_string
from zerver.lib.webhooks.common import check_send_webhook_message
from zerver.models import UserProfile


@webhook_view("Mention")
@typed_endpoint
def api_mention_webhook(
    request: HttpRequest,
    user_profile: UserProfile,
    *,
    payload: JsonBodyPayload[WildValue],
) -> HttpResponse:
    title = payload["title"].tame(check_string)
    source_url = payload["url"].tame(check_string)
    description = payload["description"].tame(check_string)
    # construct the body of the message
    template = """
**[{title}]({url})**:

{quoted_description}
""".strip()
    quoted_description = wrap_in_quote_block(
        description, default_language=user_profile.realm.default_code_block_language
    )
    body = template.format(title=title, url=source_url, quoted_description=quoted_description)
    topic_name = "news"

    # send the message
    check_send_webhook_message(request, user_profile, topic_name, body)

    return json_success(request)
