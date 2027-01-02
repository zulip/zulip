from django.http import HttpRequest, HttpResponse

from zerver.decorator import webhook_view
from zerver.lib.exceptions import UnsupportedWebhookEventTypeError
from zerver.lib.markdown.fenced_code import close_unclosed_fences, wrap_in_quote_block
from zerver.lib.response import json_success
from zerver.lib.typed_endpoint import JsonBodyPayload, typed_endpoint
from zerver.lib.validator import WildValue, check_int, check_none_or, check_string
from zerver.lib.webhooks.common import (
    check_send_webhook_message,
    default_fixture_to_headers,
    get_event_header,
)
from zerver.models import UserProfile

REVIEW_REQUEST_PUBLISHED = """
**{user_name}** opened [#{id}: {review_request_title}]({review_request_url}):
"""

REVIEW_REQUEST_REOPENED = """
**{user_name}** reopened [#{id}: {review_request_title}]({review_request_url}):
"""

REVIEW_REQUEST_CLOSED = """
**{user_name}** closed [#{id}: {review_request_title}]({review_request_url}):
"""

REVIEW_PUBLISHED = """
**{user_name}** [reviewed]({review_url}) [#{id}: {review_request_title}]({review_request_url}):

**Review**:
{quoted_review_body_top}
"""

REVIEW_REQUEST_DESCRIPTION = "**Description**: {description}"

REVIEW_REQUEST_DETAILS = """
**Status**: {status}
{targets}
{extra_info}
""".strip("\n")

REPLY_PUBLISHED = """
**{user_name}** [replied]({reply_url}) to [#{id}: {review_request_title}]({review_request_url}):

**Reply**:
{quoted_reply_body_top}
"""

BRANCH_TEMPLATE = "**Branch**: {branch_name}"

fixture_to_headers = default_fixture_to_headers("HTTP_X_REVIEWBOARD_EVENT")


def joined_list(targets: WildValue) -> str:
    if len(targets) == 1:
        return "**{title}**".format(title=targets[0]["title"].tame(check_string))
    else:
        output = ""
        for elem in list(targets)[:-1]:
            output += "**{title}**, ".format(title=elem["title"].tame(check_string))
        output += "and **{title}**".format(title=targets[-1]["title"].tame(check_string))
        return output


def get_targets_string(payload: WildValue) -> str:
    result = ""
    target_people = payload["review_request"]["target_people"]
    if target_people:
        result += f"**Target people**: {joined_list(target_people)}\n"

    target_groups = payload["review_request"]["target_groups"]
    if target_groups:
        result += f"**Target groups**: {joined_list(target_groups)}\n"

    return result.strip()


def get_review_published_body(payload: WildValue, default_language: str) -> str:
    kwargs = {
        "review_url": payload["review"]["absolute_url"].tame(check_string),
        "id": payload["review_request"]["id"].tame(check_int),
        "review_request_title": payload["review_request"]["summary"].tame(check_string),
        "review_request_url": payload["review_request"]["absolute_url"].tame(check_string),
        "user_name": payload["review"]["links"]["user"]["title"].tame(check_string),
        "quoted_review_body_top": wrap_in_quote_block(
            payload["review"]["body_top"].tame(check_string), default_language=default_language
        ),
    }

    return REVIEW_PUBLISHED.format(**kwargs).strip()


def get_reply_published_body(payload: WildValue, default_language: str) -> str:
    kwargs = {
        "reply_url": payload["reply"]["links"]["self"]["href"].tame(check_string),
        "id": payload["review_request"]["id"].tame(check_int),
        "review_request_title": payload["review_request"]["summary"].tame(check_string),
        "review_request_url": payload["review_request"]["links"]["self"]["href"].tame(check_string),
        "user_name": payload["reply"]["links"]["user"]["title"].tame(check_string),
        "user_url": payload["reply"]["links"]["user"]["href"].tame(check_string),
        "quoted_reply_body_top": wrap_in_quote_block(
            payload["reply"]["body_top"].tame(check_string), default_language=default_language
        ),
    }

    return REPLY_PUBLISHED.format(**kwargs).strip()


def get_review_request_body(
    header_template: str, kwargs: dict[str, object], default_language: str
) -> str:
    # A fence right after the description's label doesn't open a block,
    # so blocks the description leaves open are found in that context.
    description = close_unclosed_fences(
        REVIEW_REQUEST_DESCRIPTION.format(**kwargs), default_language
    )
    details = f"{description}\n{REVIEW_REQUEST_DETAILS.format(**kwargs)}"
    quoted_details = wrap_in_quote_block(details, default_language=default_language)
    return f"{header_template.format(**kwargs).strip()}\n\n{quoted_details}"


def get_review_request_published_body(payload: WildValue, default_language: str) -> str:
    kwargs = {
        "id": payload["review_request"]["id"].tame(check_int),
        "review_request_title": payload["review_request"]["summary"].tame(check_string),
        "review_request_url": payload["review_request"]["absolute_url"].tame(check_string),
        "user_name": payload["review_request"]["links"]["submitter"]["title"].tame(check_string),
        "description": payload["review_request"]["description"].tame(check_string),
        "status": payload["review_request"]["status"].tame(check_string),
        "targets": get_targets_string(payload),
        "extra_info": "",
    }

    branch = payload["review_request"].get("branch").tame(check_none_or(check_string))
    if branch:
        branch_info = BRANCH_TEMPLATE.format(branch_name=branch)
        kwargs["extra_info"] = branch_info

    return get_review_request_body(REVIEW_REQUEST_PUBLISHED, kwargs, default_language)


def get_review_request_reopened_body(payload: WildValue, default_language: str) -> str:
    kwargs = {
        "id": payload["review_request"]["id"].tame(check_int),
        "review_request_title": payload["review_request"]["summary"].tame(check_string),
        "review_request_url": payload["review_request"]["absolute_url"].tame(check_string),
        "user_name": payload["reopened_by"]["username"].tame(check_string),
        "description": payload["review_request"]["description"].tame(check_string),
        "status": payload["review_request"]["status"].tame(check_string),
        "targets": get_targets_string(payload),
        "extra_info": "",
    }

    branch = payload["review_request"].get("branch").tame(check_none_or(check_string))
    if branch:
        branch_info = BRANCH_TEMPLATE.format(branch_name=branch)
        kwargs["extra_info"] = branch_info

    return get_review_request_body(REVIEW_REQUEST_REOPENED, kwargs, default_language)


def get_review_request_closed_body(payload: WildValue, default_language: str) -> str:
    kwargs = {
        "id": payload["review_request"]["id"].tame(check_int),
        "review_request_title": payload["review_request"]["summary"].tame(check_string),
        "review_request_url": payload["review_request"]["absolute_url"].tame(check_string),
        "user_name": payload["closed_by"]["username"].tame(check_string),
        "description": payload["review_request"]["description"].tame(check_string),
        "status": payload["review_request"]["status"].tame(check_string),
        "targets": get_targets_string(payload),
        "extra_info": "**Close type**: {}".format(payload["close_type"].tame(check_string)),
    }

    branch = payload["review_request"].get("branch").tame(check_none_or(check_string))
    if branch:
        branch_info = BRANCH_TEMPLATE.format(branch_name=branch)
        kwargs["extra_info"] = "{}\n{}".format(kwargs["extra_info"], branch_info)

    return get_review_request_body(REVIEW_REQUEST_CLOSED, kwargs, default_language)


def get_review_request_repo_title(payload: WildValue) -> str:
    return payload["review_request"]["links"]["repository"]["title"].tame(check_string)


RB_MESSAGE_FUNCTIONS = {
    "review_request_published": get_review_request_published_body,
    "review_request_reopened": get_review_request_reopened_body,
    "review_request_closed": get_review_request_closed_body,
    "review_published": get_review_published_body,
    "reply_published": get_reply_published_body,
}

ALL_EVENT_TYPES = list(RB_MESSAGE_FUNCTIONS.keys())


@webhook_view("ReviewBoard", all_event_types=ALL_EVENT_TYPES)
@typed_endpoint
def api_reviewboard_webhook(
    request: HttpRequest,
    user_profile: UserProfile,
    *,
    payload: JsonBodyPayload[WildValue],
) -> HttpResponse:
    event_type = get_event_header(request, "X-ReviewBoard-Event", "Review Board")

    body_function = RB_MESSAGE_FUNCTIONS.get(event_type)
    if body_function is not None:
        body = body_function(payload, user_profile.realm.default_code_block_language)
        topic_name = get_review_request_repo_title(payload)
        check_send_webhook_message(request, user_profile, topic_name, body, event_type)
    else:
        raise UnsupportedWebhookEventTypeError(event_type)

    return json_success(request)
