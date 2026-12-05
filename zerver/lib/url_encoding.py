# See the Zulip URL spec at https://zulip.com/api/zulip-urls

import urllib.parse
from collections.abc import Mapping, Sequence
from typing import Any
from urllib.parse import urlsplit

import regex

from zerver.lib.narrow_helpers import NarrowTerm
from zerver.lib.topic import get_topic_from_message_info
from zerver.lib.types import UserDisplayRecipient
from zerver.models import Realm, Stream, UserProfile

hash_replacements = {
    "%": ".",
    "(": ".28",
    ")": ".29",
    ".": ".2E",
}


def encode_hash_component(s: str) -> str:
    encoded = urllib.parse.quote(s, safe="")
    return "".join(hash_replacements.get(c, c) for c in encoded)


def encode_channel(channel_id: int, channel_name: str, with_operator: bool = False) -> str:
    """
    This encodes the given `channel_id` and `channel_name`
    into a recipient slug string that can be used to
    construct a narrow URL.

    e.g., 9, "Verona" -> "99-Verona"

    The `with_operator` parameter decides whether to append
    the "channel" operator to the recipient slug or not.

    e.g., "channel/99-Verona"
    """
    channel_name = channel_name.replace(" ", "-")
    encoded_channel = str(channel_id) + "-" + encode_hash_component(channel_name)
    if with_operator:
        return f"channel/{encoded_channel}"
    return encoded_channel


def encode_user_ids(
    user_ids: list[int],
    with_operator: bool = False,
) -> str:
    """
    This encodes the given `user_ids` into recipient slug
    string that can be used to construct a narrow URL.

    e.g., [13, 23, 9] -> "13,23,9-group"

    The `with_operator` parameter decides whether to append
    the "dm" operator to the recipient slug or not.

    e.g., "dm/13,23,9-group"

    """
    # Matches the web app's `people.pm_perma_link`, except that it
    # leaves out the "-dm" tag for conversations with 1 or 2 users.
    assert len(user_ids) > 0

    # For 3 or more user ids we use the "-group" decoration tag.
    # If we're only working with 1-2 user ids, it's either a
    # one-on-one direct message or direct message to ones self.
    # In this case, we don't include any decoration tag to the
    # slug.
    decoration_tag = ""
    if len(user_ids) >= 3:
        decoration_tag = "-group"

    direct_message_slug = ",".join([str(user_id) for user_id in sorted(user_ids)]) + decoration_tag
    if with_operator:
        return f"dm/{direct_message_slug}"
    return direct_message_slug


def user_ids_to_slug(user_ids: list[int], user_full_names: Mapping[int, str]) -> str:
    # Matches the web app's `people.user_ids_to_slug`.
    ids = ",".join(str(user_id) for user_id in user_ids)
    if len(user_ids) > 1:
        return ids + "-group"
    if len(user_ids) == 0 or user_ids[0] not in user_full_names:
        return ids
    # Matches the web app's `people.get_slug_from_full_name`.
    name_hint = regex.sub(
        r"""
        (?:
            [ "%/<>`]  # Spaces and characters with special meaning in URLs, HTML, or Markdown
            | \p{C}    # Control and other invisible characters
        )+
        """,
        "-",
        user_full_names[user_ids[0]],
        flags=regex.VERBOSE,
    )
    return ids + "-" + encode_hash_component(name_hint)


def encode_operand(
    term: NarrowTerm, *, channel_names: Mapping[int, str], user_full_names: Mapping[int, str]
) -> str:
    # Matches the web app's `hash_util.encode_operand`.
    operand = term.operand
    match term.operator:
        case "dm" | "dm-including" | "sender" | "mentions" if operand == "me":
            return "me"
        case "dm" | "dm-including":
            assert isinstance(operand, list)
            return user_ids_to_slug(operand, user_full_names)
        case "sender" | "mentions":
            assert isinstance(operand, int)
            return user_ids_to_slug([operand], user_full_names)
        case "channel":
            assert isinstance(operand, int)
            if operand not in channel_names:
                return str(operand)
            return encode_channel(operand, channel_names[operand])
        case _:
            return encode_hash_component(str(operand))


def search_terms_to_hash(
    terms: Sequence[NarrowTerm],
    *,
    channel_names: Mapping[int, str],
    user_full_names: Mapping[int, str],
) -> str:
    """Builds a relative narrow URL out of `terms`, like the web app's
    `hash_util.search_terms_to_hash`. The names are only hints in the
    URL; IDs missing from `channel_names` or `user_full_names` are
    encoded without one.
    """
    url = "#narrow"
    for term in terms:
        sign = "-" if term.negated else ""
        operator = encode_hash_component(term.operator)
        operand = encode_operand(term, channel_names=channel_names, user_full_names=user_full_names)
        url += f"/{sign}{operator}/{operand}"
    return url


def direct_message_group_narrow_url(
    *, user: UserProfile, display_recipient: list[UserDisplayRecipient]
) -> str:
    # Matches the web app's `people.pm_with_url`.
    user_full_names = {recipient["id"]: recipient["full_name"] for recipient in display_recipient}
    other_user_ids = sorted(user_id for user_id in user_full_names if user_id != user.id)
    if len(other_user_ids) == 0:
        # A conversation with yourself.
        other_user_ids = [user.id]
    return f"{user.realm.url}/#narrow/dm/{user_ids_to_slug(other_user_ids, user_full_names)}"


def stream_narrow_url(realm: Realm, stream: Stream) -> str:
    base_url = f"{realm.url}/#narrow/channel/"
    return base_url + encode_channel(stream.id, stream.name)


def topic_narrow_url(*, realm: Realm, stream: Stream, topic_name: str) -> str:
    base_url = f"{realm.url}/#narrow/channel/"
    return f"{base_url}{encode_channel(stream.id, stream.name)}/topic/{encode_hash_component(topic_name)}"


def message_link_url(
    realm: Realm | None, message: dict[str, Any], *, conversation_link: bool = False
) -> str:
    """Builds a link to a message. Passing a realm produces an absolute
    URL; passing None produces a link relative to the Zulip server.
    """
    if message["type"] == "stream":
        url = stream_message_url(
            realm=realm,
            message=message,
            conversation_link=conversation_link,
        )
        return url

    url = pm_message_url(
        realm=realm,
        message=message,
        conversation_link=conversation_link,
    )
    return url


def stream_message_url(
    realm: Realm | None,
    message: dict[str, Any],
    *,
    conversation_link: bool = False,
    include_channel_name: bool = True,
) -> str:
    if conversation_link:
        with_or_near = "with"
    else:
        with_or_near = "near"
    message_id = str(message["id"])
    stream_id = message["stream_id"]
    stream_name = message["display_recipient"]
    topic_name = get_topic_from_message_info(message)
    encoded_topic_name = encode_hash_component(topic_name)
    if include_channel_name:
        encoded_stream = encode_channel(stream_id, stream_name)
    else:
        # Used when the URL must not reveal the channel name (e.g. for a
        # write-only bot); Zulip still resolves the channel from the ID alone.
        encoded_stream = str(stream_id)

    narrow_fragments = (
        f"#narrow/channel/{encoded_stream}/topic/{encoded_topic_name}/{with_or_near}/{message_id}"
    )
    if realm is None:
        return narrow_fragments
    return f"{realm.url}/{narrow_fragments}"


def pm_message_url(
    realm: Realm | None, message: dict[str, Any], *, conversation_link: bool = False
) -> str:
    if conversation_link:
        with_or_near = "with"
    else:
        with_or_near = "near"

    message_id = str(message["id"])
    user_ids = [recipient["id"] for recipient in message["display_recipient"]]

    direct_message_slug = encode_user_ids(user_ids)

    narrow_fragments = f"#narrow/dm/{direct_message_slug}/{with_or_near}/{message_id}"
    if realm is None:
        return narrow_fragments
    return f"{realm.url}/{narrow_fragments}"


def append_url_query_string(original_url: str, query: str) -> str:
    u = urlsplit(original_url)
    query = u.query + ("&" if u.query and query else "") + query
    return u._replace(query=query).geturl()
