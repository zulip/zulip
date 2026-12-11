from django.http import HttpRequest, HttpResponse

from zerver.decorator import webhook_view
from zerver.lib.exceptions import UnsupportedWebhookEventTypeError
from zerver.lib.response import json_success
from zerver.lib.typed_endpoint import JsonBodyPayload, typed_endpoint
from zerver.lib.validator import WildValue, check_int, check_string
from zerver.lib.webhooks.common import check_send_webhook_message
from zerver.models import UserProfile

ALL_EVENT_TYPES = ["new", "finished"]

# See http://docs.buildbot.net/latest/developer/results.html
RESULTS = ("success", "warnings", "failure", "skipped", "exception", "retry", "cancelled")
STATUS_EMOJI = {
    "success": ":green_circle:",
    "warnings": ":yellow_circle:",
    "failure": ":red_circle:",
    "skipped": ":white_circle:",
    "exception": ":red_circle:",
    "retry": ":orange_circle:",
    "cancelled": ":white_circle:",
}


@webhook_view("Buildbot", all_event_types=ALL_EVENT_TYPES)
@typed_endpoint
def api_buildbot_webhook(
    request: HttpRequest,
    user_profile: UserProfile,
    *,
    payload: JsonBodyPayload[WildValue],
) -> HttpResponse:
    topic_name = payload["project"].tame(check_string)
    if not topic_name:
        topic_name = "general"
    body = get_message(payload)
    check_send_webhook_message(
        request, user_profile, topic_name, body, payload["event"].tame(check_string)
    )
    return json_success(request)


def get_message(payload: WildValue) -> str:
    event = payload["event"].tame(check_string)
    if event == "new":
        body = "Build [#{id}]({url}) for **{name}** started.".format(
            id=payload["buildid"].tame(check_int),
            name=payload["buildername"].tame(check_string),
            url=payload["url"].tame(check_string),
        )
    elif event == "finished":
        result = payload["results"].tame(check_int)
        status = RESULTS[result] if 0 <= result < len(RESULTS) else "unknown"
        body = "{emoji} Build [#{id}]({url}) (result: {status}) for **{name}** finished.".format(
            emoji=STATUS_EMOJI.get(status, ":question:"),
            id=payload["buildid"].tame(check_int),
            name=payload["buildername"].tame(check_string),
            url=payload["url"].tame(check_string),
            status=status,
        )
    else:
        raise UnsupportedWebhookEventTypeError(event)

    return body
