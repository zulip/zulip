# See the Zulip URL spec at https://zulip.com/api/zulip-urls

import re
from collections.abc import Sequence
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


def decode_user_ids(slug: str) -> list[int]:
    # Matches the web app's `hash_util.decode_user_ids`, except that
    # it keeps the current user's ID, since there's no current user.
    #
    # The text from the first hyphen after a digit is only a hint, as
    # in "15-King-Hamlet". The hyphen of "-1", which is how an unknown
    # user is written, is not after a digit.
    id_list = re.sub(r"([0-9])-.*", r"\1", slug, count=1)
    user_ids = [
        int(member) if re.fullmatch(r"[0-9]+", member) else UNKNOWN_USER_ID
        for member in id_list.split(",")
    ]
    return sorted(user_ids)


def decode_channel_id(slug: str) -> int | None:
    # Matches the web app's `stream_data.slug_to_stream_id`, except
    # that it can't look up legacy slugs with only a channel name,
    # such as "stream-name", since that requires knowing which
    # channels exist.
    match = re.fullmatch(r"([0-9]+)(?:-.*)?", slug)
    if match is None:
        return None
    return int(match[1])


def decode_hash_component(string: str) -> str:
    # This matches the web app's implementation of decodeHashComponent.
    return unquote(string.replace(".", "%"))


def decode_narrow_operand(operator: str, operand: str) -> str | int | list[int]:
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

    if operator == "channel":
        channel_id = decode_channel_id(operand)
        return "" if channel_id is None else channel_id

    if operator == "near":
        return int(operand) if operand.isdigit() else ""

    operand = decode_hash_component(operand).strip()

    return operand


def parse_narrow_url(
    narrow_url: str,
) -> list[NarrowTerm] | None:
    """This server implementation is intended to match the algorithm
    for the web app's `parse_narrow` in `hash_util.ts`. It largely
    behaves the same way and has the same purpose: to parse a narrow
    URL into a list of `NarrowTerm`.

    The key difference from the web app implementation is that this
    does not validate the referenced objects (users and channels).
    """
    split_result = urlsplit(narrow_url)
    fragment = split_result.fragment
    fragment_parts = fragment.split("/")

    terms: list[NarrowTerm] = []

    for i in range(1, len(fragment_parts), 2):
        raw_operator = decode_hash_component(fragment_parts[i]).strip()

        if not raw_operator:
            return None

        negated = False
        if raw_operator.startswith("-"):
            negated = True
            raw_operator = raw_operator[1:]
        operator = canonicalize_operator_synonyms(raw_operator)

        try:
            raw_operand = fragment_parts[i + 1]
        except IndexError:
            raw_operand = ""
        # The empty string is a valid topic (realm_empty_topic_display_name).
        #
        # Other empty string operands are invalid, before or after decoding.
        if raw_operand == "" and operator != "topic":
            return None
        operand = decode_narrow_operand(operator, raw_operand)
        if operand == "" and operator != "topic":
            return None

        terms.append(NarrowTerm(operator, operand, negated))
    return terms


class Filter:
    """Python copy of a subset of the web app's `Filter` class in
    `web/src/filter.ts`. Each method behaves like its web app
    counterpart unless a comment in it says otherwise.

    Unlike the web app, where operands are always strings, operands
    keep the types the given `NarrowTerm`s have (e.g., channel IDs are
    ints).
    """

    def __init__(self, terms: Sequence[NarrowTerm]) -> None:
        self.setup_filter(terms)

    @staticmethod
    def canonicalize_term(term: NarrowTerm) -> NarrowTerm:
        # The web app rejects operators that aren't lowercase. We
        # lowercase them instead.
        operator = canonicalize_operator_synonyms(term.operator)
        operand = list(term.operand) if isinstance(term.operand, list) else term.operand
        match operator:
            case "is":
                # "is:private" was renamed to "is:dm"
                if operand == "private":
                    operand = "dm"
            case "has":
                # images -> image, etc.
                if isinstance(operand, str):
                    operand = operand.removesuffix("s")
            case "channel" | "topic" | "sender" | "mentions" | "dm" | "dm-including" | "date":
                pass
            case "search":
                # The mac app automatically substitutes regular quotes with curly
                # quotes when typing in the search bar.  Curly quotes don't trigger our
                # phrase search behavior, however.  So, we replace all instances of
                # curly quotes with regular quotes when doing a search.  This is
                # unlikely to cause any problems and is probably what the user wants.
                if isinstance(operand, str):
                    operand = re.sub(r"[\u201C\u201D]", '"', operand)
            case "channels" | "id" | "in" | "near" | "with" | "":
                if isinstance(operand, str):
                    operand = operand.lower()
            case _:
                # The web app throws on unknown operators here. We pass
                # them through unchanged.
                pass

        return NarrowTerm(operator, operand, term.negated)

    @staticmethod
    def term_type(term: NarrowTerm) -> str:
        result = "not-" if term.negated else ""
        result += term.operator

        if term.operator in ["is", "has", "in", "channels"]:
            result += "-" + str(term.operand)

        return result

    @staticmethod
    def _canonicalize_terms(terms_mixed_case: Sequence[NarrowTerm]) -> list[NarrowTerm]:
        return [Filter.canonicalize_term(term) for term in terms_mixed_case]

    @staticmethod
    def _fix_redundant_is_private(terms: Sequence[NarrowTerm]) -> list[NarrowTerm]:
        # Every DM is a DM, so drop `is:dm` if on a DM conversation.
        if not any(Filter.term_type(term) == "dm" for term in terms):
            return list(terms)
        return [term for term in terms if Filter.term_type(term) != "is-dm"]

    @staticmethod
    def fix_terms(terms: Sequence[NarrowTerm]) -> list[NarrowTerm]:
        terms = Filter._canonicalize_terms(terms)
        terms = Filter._fix_redundant_is_private(terms)
        return terms

    def setup_filter(self, terms: Sequence[NarrowTerm]) -> None:
        self._terms = self.fix_terms(terms)

    def terms(self) -> list[NarrowTerm]:
        return self._terms
