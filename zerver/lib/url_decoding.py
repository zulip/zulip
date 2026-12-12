# See the Zulip URL spec at https://zulip.com/api/zulip-urls

import re
from collections.abc import Mapping
from urllib.parse import unquote, urlsplit

from django.conf import settings

from zerver.lib.narrow_helpers import NarrowTerm
from zerver.lib.topic import DB_TOPIC_NAME


def is_same_server_message_link(url: str) -> bool:
    split_result = urlsplit(url)
    hostname = split_result.hostname
    fragment = split_result.fragment

    if hostname not in {None, settings.EXTERNAL_HOST_WITHOUT_PORT}:
        return False

    # A message link always has category `narrow`, section `channel`
    # or `dm`, and ends with `/near/<message_id>`, where <message_id>
    # is a sequence of digits. The URL fragment of a message link has
    # at least 5 parts. e.g. '#narrow/dm/9,15-dm/near/43'
    fragment_parts = fragment.split("/")
    if len(fragment_parts) < 5:
        return False

    category = fragment_parts[0]
    section = fragment_parts[1]
    ends_with_near_message_id = fragment_parts[-2] == "near" and fragment_parts[-1].isdigit()

    return category == "narrow" and section in {"channel", "dm"} and ends_with_near_message_id


CHANNEL_SYNONYMS = {"stream": "channel", "streams": "channels"}

OPERATOR_SYNONYMS = {
    **CHANNEL_SYNONYMS,
    # "pm-with:" was renamed to "dm:"
    "pm-with": "dm",
    # "group-pm-with:" was replaced with "dm-including:"
    "group-pm-with": "dm-including",
    "from": "sender",
    DB_TOPIC_NAME: "topic",
}


def canonicalize_operator_synonyms(text: str) -> str:
    text = text.lower()
    if text in OPERATOR_SYNONYMS.values():
        return text
    if text in OPERATOR_SYNONYMS:
        return OPERATOR_SYNONYMS[text]
    return text


# Matches the web app's `filter_util.UNKNOWN_USER_ID`.
UNKNOWN_USER_ID = -1

# Matches JavaScript's `Number.MAX_SAFE_INTEGER`.
MAX_SAFE_INTEGER = 2**53 - 1


def decode_id(string: str) -> int | None:
    # Rejects IDs that a JavaScript number can't represent exactly, as
    # the web app does for user IDs. Limiting the number of digits also
    # keeps `int` from raising an error for a string with thousands of
    # digits.
    match = re.fullmatch(r"0*([0-9]{1,16})", string)
    if match is None or int(match[1]) > MAX_SAFE_INTEGER:
        return None
    return int(match[1])


def decode_user_ids(slug: str) -> list[int]:
    # Matches the web app's `hash_util.decode_user_ids`, except that
    # it keeps the current user's ID, since there's no current user.
    #
    # The text from the first hyphen after a digit is only a hint, as
    # in "15-King-Hamlet". The hyphen of "-1", which is how an unknown
    # user is written, is not after a digit.
    id_list = re.sub(r"([0-9])-.*", r"\1", slug, count=1)
    user_ids: set[int] = set()
    for member in id_list.split(","):
        user_id = decode_id(member)
        user_ids.add(UNKNOWN_USER_ID if user_id is None else user_id)
    return sorted(user_ids)


def decode_channel_id(slug: str, channel_ids_by_name: Mapping[str, int]) -> int | None:
    # Matches the web app's `stream_data.slug_to_stream_id`.
    match = re.fullmatch(r"([0-9]+)(?:-.*)?", slug)
    channel_id = None if match is None else decode_id(match[1])
    # Legacy slugs are just the channel's name, which can look like a
    # modern slug, as with a channel named "2016-election". The modern
    # reading wins if a channel has its ID.
    channel_id_for_name = channel_ids_by_name.get(slug.lower())
    if channel_id_for_name is not None and channel_id not in channel_ids_by_name.values():
        return channel_id_for_name
    return channel_id


def decode_hash_component(string: str) -> str:
    # This matches the web app's implementation of decodeHashComponent,
    # including raising an error for invalid percent-encoding, as
    # JavaScript's decodeURIComponent does.
    string = string.replace(".", "%")
    if re.search(r"%(?![0-9A-Fa-f]{2})", string):
        raise ValueError(f"Invalid percent-encoding: {string}")
    return unquote(string, errors="strict")


def decode_narrow_operand(
    operator: str, operand: str, channel_ids_by_name: Mapping[str, int]
) -> str | int | list[int]:
    # Matches the web app's `hash_util.decode_operand`.
    if operand == "me" and operator in ["dm-including", "dm", "sender", "mentions"]:
        # The web app replaces `me` with the current user's ID, except
        # for `mentions`. There's no current user here, so we keep
        # `me`, which the web app resolves when someone opens the link.
        return "me"

    if operator in ["dm-including", "dm"]:
        return decode_user_ids(operand)

    if operator in ["sender", "mentions"]:
        user_ids = decode_user_ids(operand)
        # The web app shows that the user doesn't exist for these.
        return user_ids[0] if len(user_ids) == 1 else UNKNOWN_USER_ID

    operand = decode_hash_component(operand)

    if operator == "channel":
        channel_id = decode_channel_id(operand, channel_ids_by_name)
        return "" if channel_id is None else channel_id

    if operator in ["near", "with", "id"]:
        message_id = decode_id(operand)
        return "" if message_id is None else message_id

    return operand.strip()


def parse_narrow_url(
    narrow_url: str, channel_ids_by_name: Mapping[str, int] | None = None
) -> list[NarrowTerm] | None:
    """This server implementation is intended to match the algorithm
    for the web app's `parse_narrow` in `hash_util.ts`. It largely
    behaves the same way and has the same purpose: to parse a narrow
    URL into a list of `NarrowTerm`.

    The key difference from the web app implementation is that this
    does not validate the referenced objects (users and channels).
    The test cases in `narrow_url_to_narrow_terms.json` are run against
    both implementations.

    Legacy narrow URLs name a channel without its ID. They're decoded
    using `channel_ids_by_name`, which maps lowercase channel names to
    channel IDs. As in the web app, a slug that could be either, such as
    "2016-election", is read as a name only if no channel has the ID it
    starts with.

    Returns None if the URL isn't a valid narrow URL.
    """
    if channel_ids_by_name is None:
        channel_ids_by_name = {}
    try:
        fragment = urlsplit(narrow_url).fragment
    except ValueError:
        return None
    fragment_parts = fragment.split("/")
    if fragment_parts[0] != "narrow":
        return None

    terms: list[NarrowTerm] = []

    for i in range(1, len(fragment_parts), 2):
        try:
            raw_operator = decode_hash_component(fragment_parts[i])
        except ValueError:
            # Like the web app, reject a URL that isn't validly
            # percent-encoded.
            return None
        # Like the web app, ignore the rest of the URL after an empty
        # operator, as in a URL that ends with a slash.
        if raw_operator == "":
            break

        raw_operator = raw_operator.strip()
        if not raw_operator:
            return None

        negated = False
        if raw_operator.startswith("-"):
            negated = True
            raw_operator = raw_operator[1:]
        operator = canonicalize_operator_synonyms(raw_operator)

        # Like the web app, reject an operator without an operand, as in
        # `#narrow/channel/13-Denmark/topic`.
        if i + 1 == len(fragment_parts):
            return None
        raw_operand = fragment_parts[i + 1]
        # The empty string is a valid topic (realm_empty_topic_display_name).
        #
        # Other empty string operands are invalid, before or after decoding.
        if raw_operand == "" and operator != "topic":
            return None
        try:
            operand = decode_narrow_operand(operator, raw_operand, channel_ids_by_name)
        except ValueError:
            return None
        if operand == "" and operator != "topic":
            return None

        terms.append(NarrowTerm(operator, operand, negated))
    return terms
