import logging
from collections import defaultdict
from collections.abc import Callable, Collection, Mapping, Sequence
from collections.abc import Set as AbstractSet
from dataclasses import dataclass
from datetime import timedelta
from typing import Any, Literal, TypedDict, cast

import orjson
from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import connection, transaction
from django.db.models import Exists, F, OuterRef, Q, QuerySet
from django.utils.html import escape
from django.utils.timezone import now as timezone_now
from django.utils.translation import gettext as _
from django.utils.translation import override as override_language
from django_stubs_ext import WithAnnotations
from psycopg2.sql import SQL
from psycopg2.sql import Literal as SQLLiteral

from zerver.actions.uploads import do_claim_attachments
from zerver.actions.user_topics import (
    bulk_do_set_user_topic_visibility_policy,
    do_set_user_topic_visibility_policy,
)
from zerver.lib.addressee import Addressee
from zerver.lib.alert_words import get_alert_word_automaton
from zerver.lib.cache import (
    cache_get,
    cache_set,
    latest_preview_draft_cache_key,
    pending_preview_draft_cache_key,
    preview_draft_content_hash,
)
from zerver.lib.event_types import UrlEmbedDataEvent
from zerver.lib.exceptions import (
    DirectMessageInitiationError,
    DirectMessagePermissionError,
    JsonableError,
    MarkdownRenderingError,
    MessagesNotAllowedInEmptyTopicError,
    StreamDoesNotExistError,
    StreamWildcardMentionNotAllowedError,
    StreamWithIDDoesNotExistError,
    TopicsNotAllowedError,
    TopicWildcardMentionNotAllowedError,
)
from zerver.lib.idempotency import run_idempotently
from zerver.lib.internal_event_types import InternalMessageEvent
from zerver.lib.markdown import MessageRenderingResult, render_message_markdown
from zerver.lib.markdown import version as markdown_version
from zerver.lib.mention import MentionBackend, MentionData, silent_mention_syntax_for_user
from zerver.lib.message import (
    SendMessageRequest,
    check_user_group_mention_allowed,
    get_default_code_block_language,
    normalize_body,
    set_visibility_policy_possible,
    stream_wildcard_mention_allowed,
    topic_wildcard_mention_allowed,
    truncate_topic,
    visibility_policy_for_send_message,
)
from zerver.lib.message_cache import MessageDict
from zerver.lib.muted_users import get_muting_users
from zerver.lib.notification_data import (
    UserMessageNotificationsData,
    get_user_group_mentions_data,
    user_allows_notifications_in_StreamTopic,
)
from zerver.lib.query_helpers import query_for_ids
from zerver.lib.queue import queue_event_on_commit
from zerver.lib.recipient_users import (
    check_sender_can_access_recipients,
    recipient_for_user_profiles,
)
from zerver.lib.stream_subscription import (
    get_subscriptions_for_send_message,
    num_subscribers_for_stream_id,
)
from zerver.lib.stream_topic import StreamTopicTarget
from zerver.lib.streams import (
    access_stream_for_send_message,
    channel_events_topic_name,
    check_for_can_create_topic_group_violation,
    ensure_stream,
    get_stream_topics_policy,
    notify_stream_is_recently_active_update,
    subscribed_to_stream,
    user_has_metadata_access,
)
from zerver.lib.string_validation import check_stream_name
from zerver.lib.thumbnail import manifest_and_get_user_upload_previews, rewrite_thumbnailed_images
from zerver.lib.timestamp import timestamp_to_datetime
from zerver.lib.topic import get_topic_display_name, participants_for_topic
from zerver.lib.topic_link_util import get_message_link_label, get_stream_link_syntax
from zerver.lib.types import UserProfileChangeDict
from zerver.lib.url_encoding import message_link_url, stream_message_url
from zerver.lib.url_preview.preview import get_cached_link_embed_data, get_unavailable_preview_urls
from zerver.lib.url_preview.types import UrlEmbedData
from zerver.lib.user_groups import (
    UserGroupMembershipDetails,
    check_any_user_has_permission_by_role,
    check_user_has_permission_by_role,
    is_any_user_in_group,
    is_user_in_group,
)
from zerver.lib.user_message import UserMessageLite, bulk_insert_ums
from zerver.lib.users import (
    bulk_get_subscribers_of_target_user_subscriptions,
    check_can_access_user,
    get_user_ids_who_can_access_user,
    user_access_restricted_in_realm,
)
from zerver.lib.validator import check_widget_content
from zerver.lib.widget import do_widget_post_save_actions
from zerver.models import (
    Client,
    Device,
    IdempotentRequest,
    Message,
    PushDeviceToken,
    Realm,
    Recipient,
    Stream,
    UserMessage,
    UserPresence,
    UserProfile,
    UserTopic,
)
from zerver.models.clients import get_client
from zerver.models.groups import SystemGroups, get_realm_system_groups_name_dict
from zerver.models.recipients import (
    DirectMessageGroup,
    bulk_get_or_create_direct_message_groups,
    get_direct_message_group_hash,
    get_direct_message_group_user_ids,
)
from zerver.models.scheduled_jobs import NotificationTriggers
from zerver.models.streams import (
    StreamTopicsPolicyEnum,
    get_realm_stream,
    get_stream_by_id_in_realm,
)
from zerver.models.users import active_guest_user_ids, get_system_bot, is_cross_realm_bot_email
from zerver.tornado.django_api import send_event_on_commit


def render_incoming_message(
    message: Message,
    content: str,
    realm: Realm,
    default_code_block_language: str,
    mention_data: MentionData | None = None,
    url_embed_data: dict[str, UrlEmbedData | None] | None = None,
    email_gateway: bool = False,
    acting_user: UserProfile | None = None,
    no_previews: bool = False,
) -> MessageRenderingResult:
    realm_alert_words_automaton = get_alert_word_automaton(realm)
    try:
        rendering_result = render_message_markdown(
            message=message,
            content=content,
            realm=realm,
            realm_alert_words_automaton=realm_alert_words_automaton,
            mention_data=mention_data,
            url_embed_data=url_embed_data,
            email_gateway=email_gateway,
            no_previews=no_previews,
            acting_user=acting_user,
            default_code_block_language=default_code_block_language,
        )
    except MarkdownRenderingError:
        raise JsonableError(_("Unable to render message"))
    return rendering_result


def render_unsaved_message(
    sender: UserProfile,
    content: str,
    *,
    default_code_block_language: str | None = None,
    url_embed_data: dict[str, UrlEmbedData | None] | None = None,
) -> MessageRenderingResult:
    message = Message()
    message.sender = sender
    message.realm = sender.realm
    message.content = content
    return render_message_markdown(
        message,
        content,
        realm=sender.realm,
        default_code_block_language=default_code_block_language,
        url_embed_data=url_embed_data,
    )


# A job still queued after this long is for a preview the user has most
# likely moved on from.
URL_EMBED_DATA_JOB_TIMEOUT_SECONDS = 60 * 10


def populate_url_embed_data_for_preview(
    sender: UserProfile,
    content: str,
    links_for_preview: set[str],
    default_code_block_language: str | None,
) -> dict[str, UrlEmbedData | None]:
    content_hash = preview_draft_content_hash(content)
    cache_set(
        latest_preview_draft_cache_key(sender.id),
        content_hash,
        timeout=URL_EMBED_DATA_JOB_TIMEOUT_SECONDS,
    )
    if not links_for_preview:
        return {}

    url_embed_data = get_cached_link_embed_data(links_for_preview)
    uncached_urls = [url for url in links_for_preview if url not in url_embed_data]
    unavailable_urls = get_unavailable_preview_urls(uncached_urls)
    urls_to_fetch = [url for url in uncached_urls if url not in unavailable_urls]
    pending_cache_key = pending_preview_draft_cache_key(sender.id, content_hash)
    if urls_to_fetch and cache_get(pending_cache_key) is None:
        cache_set(pending_cache_key, True, timeout=URL_EMBED_DATA_JOB_TIMEOUT_SECONDS)
        queue_event_on_commit(
            "embed_links",
            {
                "type": "url_embed_data",
                "user_id": sender.id,
                "content": content,
                "default_code_block_language": default_code_block_language,
                # Needed to render the full draft.
                "cached_urls": list(url_embed_data),
                "urls": urls_to_fetch,
            },
        )
    return url_embed_data


def is_latest_preview_draft(user_profile_id: int, content_hash: str) -> bool:
    latest_content_hash = cache_get(latest_preview_draft_cache_key(user_profile_id))
    return latest_content_hash is not None and latest_content_hash[0] == content_hash


def do_send_url_embed_data_event(sender: UserProfile, content: str, rendered_content: str) -> None:
    event = UrlEmbedDataEvent(content=content, rendered_content=rendered_content)
    send_event_on_commit(sender.realm, event, [sender.id])


@dataclass
class RecipientInfoResult:
    active_user_ids: set[int]
    online_push_user_ids: set[int]
    dm_mention_email_disabled_user_ids: set[int]
    dm_mention_push_disabled_user_ids: set[int]
    stream_email_user_ids: set[int]
    stream_push_user_ids: set[int]
    topic_wildcard_mention_user_ids: set[int]
    stream_wildcard_mention_user_ids: set[int]
    followed_topic_email_user_ids: set[int]
    followed_topic_push_user_ids: set[int]
    topic_wildcard_mention_in_followed_topic_user_ids: set[int]
    stream_wildcard_mention_in_followed_topic_user_ids: set[int]
    muted_sender_user_ids: set[int]
    um_eligible_user_ids: set[int]
    long_term_idle_user_ids: set[int]
    default_bot_user_ids: set[int]
    message_triggered_bot_tuples: list[tuple[int, int]]
    all_bot_user_ids: set[int]
    topic_participant_user_ids: set[int]
    sender_muted_stream: bool | None
    push_device_registered_user_ids: set[int]


class ActiveUserDict(TypedDict):
    id: int
    enable_online_push_notifications: bool
    enable_offline_email_notifications: bool
    enable_offline_push_notifications: bool
    long_term_idle: bool
    is_bot: bool
    bot_type: int | None
    is_imported_stub: bool
    has_push_device_registered: bool


class UserProfileAnnotations(TypedDict):
    has_push_device_registered: bool


# Instances are cached in IdempotentRequest rows, so changes must be
# able to deserialize rows written by older server versions.
@dataclass
class SentMessageResult:
    message_id: int
    message_url: str
    message_link: str
    automatic_new_visibility_policy: int | None = None


@dataclass(frozen=True)
class PrefetchedDirectMessageData:
    """Data fetched with bulk queries for a batch of direct messages
    being prepared together."""

    # By get_direct_message_group_hash of their users.
    direct_message_groups: Mapping[str, DirectMessageGroup]
    # The get_active_user_rows rows by user ID, with None for users
    # who aren't active.
    active_user_rows: Mapping[int, ActiveUserDict | None]


def get_active_user_rows(user_ids: Collection[int]) -> list[ActiveUserDict]:
    query: QuerySet[WithAnnotations[UserProfile, UserProfileAnnotations], ActiveUserDict] = (
        # We use 'cast' because django-stubs says:
        # Currently, the mypy plugin can recognize that specific names were passed to `QuerySet.annotate`
        # and include them in the type, but does not record the types of these attributes.
        #
        # The knowledge of the specific annotated fields is not yet used in creating more specific types
        # for `QuerySet`'s `values` method, however knowledge that the model was annotated _is_ used to
        # create a broader type result type for `values`, and to allow `filter`ing on any field.
        #
        # ref: https://github.com/typeddjango/django-stubs/blob/de8e0b4dd6588129f0e02f601a71486f42799533/README.md?plain=1#L263
        cast(
            "QuerySet[WithAnnotations[UserProfile, UserProfileAnnotations], ActiveUserDict]",
            UserProfile.objects.filter(is_active=True)
            .annotate(
                # Uses index "zerver_device_user_push_token_id_idx"
                # and "zerver_pushdevicetoken_user_id_015e5dc1".
                has_push_device_registered=Exists(
                    Device.objects.filter(user_id=OuterRef("id"), push_token_id__isnull=False)
                )
                | Exists(PushDeviceToken.objects.filter(user_id=OuterRef("id")))
            )
            .values(
                "id",
                "enable_online_push_notifications",
                "enable_offline_email_notifications",
                "enable_offline_push_notifications",
                "is_bot",
                "bot_type",
                "is_imported_stub",
                "long_term_idle",
                "has_push_device_registered",
            ),
        )
    )

    # query_for_ids is fast highly optimized for large queries, and we
    # need this codepath to be fast (it's part of sending messages)
    query = query_for_ids(
        query=query,
        user_ids=sorted(user_ids),
        field="id",
    )
    return list(query)


def get_recipient_info(
    *,
    realm_id: int,
    recipient: Recipient,
    sender_id: int,
    stream_topic: StreamTopicTarget | None,
    possibly_mentioned_user_ids: AbstractSet[int] = set(),
    possibly_mentioned_user_group_member_ids: AbstractSet[int] = set(),
    possible_topic_wildcard_mention: bool = True,
    possible_stream_wildcard_mention: bool = True,
    dm_involved_user_ids: set[int] | None = None,
    prefetched_active_user_rows: Mapping[int, ActiveUserDict | None] | None = None,
) -> RecipientInfoResult:
    stream_push_user_ids: set[int] = set()
    stream_email_user_ids: set[int] = set()
    topic_wildcard_mention_user_ids: set[int] = set()
    stream_wildcard_mention_user_ids: set[int] = set()
    followed_topic_push_user_ids: set[int] = set()
    followed_topic_email_user_ids: set[int] = set()
    topic_wildcard_mention_in_followed_topic_user_ids: set[int] = set()
    stream_wildcard_mention_in_followed_topic_user_ids: set[int] = set()
    muted_sender_user_ids: set[int] = get_muting_users(sender_id)
    topic_participant_user_ids: set[int] = set()
    sender_muted_stream: bool | None = None

    if recipient.type == Recipient.STREAM:
        # Anybody calling us w/r/t a stream message needs to supply
        # stream_topic.  We may eventually want to have different versions
        # of this function for different message types.
        assert stream_topic is not None

        if possible_topic_wildcard_mention:
            # A topic participant is anyone who either sent or reacted to messages in the topic.
            # It is expensive to call `participants_for_topic` if the topic has a large number
            # of messages. But it is fine to call it here, as this gets called only if the message
            # has syntax that might be a @topic mention without having confirmed the syntax isn't, say,
            # in a code block.
            topic_participant_user_ids = participants_for_topic(
                realm_id, recipient.id, stream_topic.topic_name
            )
            # We explicitly include the sender as a topic participant because the message will
            # be actually sent at a later stage in this codepath, so `participants_for_topic`
            # misses this sender. This is useful when the sender is sending their first message
            # in the topic.
            topic_participant_user_ids.add(sender_id)
        subscription_rows = (
            get_subscriptions_for_send_message(
                realm_id=realm_id,
                stream_id=stream_topic.stream_id,
                topic_name=stream_topic.topic_name,
                possible_stream_wildcard_mention=possible_stream_wildcard_mention,
                topic_participant_user_ids=topic_participant_user_ids,
                # Mentioned soft-deactivated subscribers need UserMessage
                # rows, whether they're mentioned by name or via a group.
                possibly_mentioned_user_ids=possibly_mentioned_user_ids
                | possibly_mentioned_user_group_member_ids,
            )
            .annotate(
                user_profile_email_notifications=F(
                    "user_profile__enable_stream_email_notifications"
                ),
                user_profile_push_notifications=F("user_profile__enable_stream_push_notifications"),
                user_profile_wildcard_mentions_notify=F("user_profile__wildcard_mentions_notify"),
                followed_topic_email_notifications=F(
                    "user_profile__enable_followed_topic_email_notifications"
                ),
                followed_topic_push_notifications=F(
                    "user_profile__enable_followed_topic_push_notifications"
                ),
                followed_topic_wildcard_mentions_notify=F(
                    "user_profile__enable_followed_topic_wildcard_mentions_notify"
                ),
            )
            .values(
                "user_profile_id",
                "push_notifications",
                "email_notifications",
                "wildcard_mentions_notify",
                "followed_topic_push_notifications",
                "followed_topic_email_notifications",
                "followed_topic_wildcard_mentions_notify",
                "user_profile_email_notifications",
                "user_profile_push_notifications",
                "user_profile_wildcard_mentions_notify",
                "is_muted",
            )
            .order_by("user_profile_id")
        )

        message_to_user_id_set = set()
        for row in subscription_rows:
            message_to_user_id_set.add(row["user_profile_id"])
            # We store the 'sender_muted_stream' information here to avoid db query at
            # a later stage when we perform automatically unmute topic in muted stream operation.
            if row["user_profile_id"] == sender_id:
                sender_muted_stream = row["is_muted"]

        user_id_to_visibility_policy = stream_topic.user_id_to_visibility_policy_dict()

        def notification_recipients(
            setting: Literal[
                "email_notifications", "push_notifications", "wildcard_mentions_notify"
            ],
            user_setting: Literal[
                "user_profile_email_notifications",
                "user_profile_push_notifications",
                "user_profile_wildcard_mentions_notify",
            ],
            *,
            channel_specific_setting_overrides_mute: bool = False,
        ) -> set[int]:
            return {
                row["user_profile_id"]
                for row in subscription_rows
                if user_allows_notifications_in_StreamTopic(
                    row["is_muted"],
                    user_id_to_visibility_policy.get(
                        row["user_profile_id"], UserTopic.VisibilityPolicy.INHERIT
                    ),
                    row[setting],
                    row[user_setting],
                    channel_specific_setting_overrides_mute,
                )
            }

        stream_push_user_ids = notification_recipients(
            "push_notifications", "user_profile_push_notifications"
        )
        stream_email_user_ids = notification_recipients(
            "email_notifications", "user_profile_email_notifications"
        )

        def followed_topic_notification_recipients(
            setting: Literal[
                "email_notifications", "push_notifications", "wildcard_mentions_notify"
            ],
            followed_topic_setting: Literal[
                "followed_topic_email_notifications",
                "followed_topic_push_notifications",
                "followed_topic_wildcard_mentions_notify",
            ],
        ) -> set[int]:
            return {
                row["user_profile_id"]
                for row in subscription_rows
                if user_id_to_visibility_policy.get(
                    row["user_profile_id"], UserTopic.VisibilityPolicy.INHERIT
                )
                == UserTopic.VisibilityPolicy.FOLLOWED
                and row[followed_topic_setting]
            }

        followed_topic_email_user_ids = followed_topic_notification_recipients(
            "email_notifications", "followed_topic_email_notifications"
        )
        followed_topic_push_user_ids = followed_topic_notification_recipients(
            "push_notifications", "followed_topic_push_notifications"
        )

        if possible_stream_wildcard_mention or possible_topic_wildcard_mention:
            # We calculate `wildcard_mentions_notify_user_ids` and `followed_topic_wildcard_mentions_notify_user_ids`
            # only if there's a possible stream or topic wildcard mention in the message.
            # This is important so as to avoid unnecessarily sending huge user ID lists with
            # thousands of elements to the event queue (which can happen because these settings
            # are `True` by default for new users.)
            wildcard_mentions_notify_user_ids = notification_recipients(
                "wildcard_mentions_notify",
                "user_profile_wildcard_mentions_notify",
                channel_specific_setting_overrides_mute=True,
            )
            followed_topic_wildcard_mentions_notify_user_ids = (
                followed_topic_notification_recipients(
                    "wildcard_mentions_notify", "followed_topic_wildcard_mentions_notify"
                )
            )

        if possible_stream_wildcard_mention:
            stream_wildcard_mention_user_ids = wildcard_mentions_notify_user_ids
            stream_wildcard_mention_in_followed_topic_user_ids = (
                followed_topic_wildcard_mentions_notify_user_ids
            )

        if possible_topic_wildcard_mention:
            topic_wildcard_mention_user_ids = topic_participant_user_ids.intersection(
                wildcard_mentions_notify_user_ids
            )
            topic_wildcard_mention_in_followed_topic_user_ids = (
                topic_participant_user_ids.intersection(
                    followed_topic_wildcard_mentions_notify_user_ids
                )
            )

    elif recipient.type == Recipient.DIRECT_MESSAGE_GROUP:
        if dm_involved_user_ids is not None:
            # For production path when sending a direct message
            # passing through check_message. This avoids an extra db query.
            message_to_user_id_set = dm_involved_user_ids
        else:
            # Other paths like:
            # Message edit via update_message_content.
            # Tests that bypass check_message.
            message_to_user_id_set = set(get_direct_message_group_user_ids(recipient))

    else:
        raise ValueError("Bad recipient type")

    # Important note: Because we haven't rendered Markdown yet, we
    # don't yet know which of these possibly-mentioned users was
    # actually mentioned in the message (in other words, the
    # mention syntax might have been in a code block or otherwise
    # escaped).  `get_ids_for` will filter these extra user rows
    # for our data structures not related to bots
    user_ids = message_to_user_id_set | possibly_mentioned_user_ids

    # A message can mention users whose rows weren't fetched for its
    # batch, in which case we query as usual.
    if prefetched_active_user_rows is not None and user_ids <= prefetched_active_user_rows.keys():
        rows = [
            active_user_row
            for user_id in sorted(user_ids)
            if (active_user_row := prefetched_active_user_rows[user_id]) is not None
        ]
    elif user_ids:
        rows = get_active_user_rows(user_ids)
    else:
        # TODO: We should always have at least one user_id as a recipient
        #       of any message we send.  Right now the exception to this
        #       rule is `notify_new_user`, which, at least in a possibly
        #       contrived test scenario, can attempt to send messages
        #       to an inactive bot.  When we plug that hole, we can avoid
        #       this `else` clause and just `assert(user_ids)`.
        #
        # UPDATE: It's February 2020 (and a couple years after the above
        #         comment was written).  We have simplified notify_new_user
        #         so that it should be a little easier to reason about.
        #         There is currently some cleanup to how we handle cross
        #         realm bots that is still under development.  Once that
        #         effort is complete, we should be able to address this
        #         to-do.
        rows = []

    def get_ids_for(f: Callable[[ActiveUserDict], bool]) -> set[int]:
        """Only includes users on the explicit message to line"""
        return {row["id"] for row in rows if f(row)} & message_to_user_id_set

    active_user_ids = get_ids_for(lambda r: True)
    online_push_user_ids = get_ids_for(
        lambda r: r["enable_online_push_notifications"],
    )

    # We deal with only the users who have disabled this setting, since that
    # will usually be much smaller a set than those who have enabled it (which
    # is the default)
    dm_mention_email_disabled_user_ids = get_ids_for(
        lambda r: not r["enable_offline_email_notifications"]
    )
    dm_mention_push_disabled_user_ids = get_ids_for(
        lambda r: not r["enable_offline_push_notifications"]
    )

    # Imported users who haven't logged in yet may not expect email
    # from Zulip, so we don't send them message notification emails.
    imported_stub_user_ids = get_ids_for(lambda r: r["is_imported_stub"])
    dm_mention_email_disabled_user_ids |= imported_stub_user_ids
    stream_email_user_ids -= imported_stub_user_ids
    followed_topic_email_user_ids -= imported_stub_user_ids

    um_eligible_user_ids = get_ids_for(lambda r: True)

    long_term_idle_user_ids = get_ids_for(
        lambda r: r["long_term_idle"],
    )

    # These three bot data structures need to filter from the full set
    # of users who either are receiving the message or might have been
    # mentioned in it, and so can't use get_ids_for.
    #
    # Further in the do_send_messages code path, once
    # `mentioned_user_ids` has been computed via Markdown, we'll filter
    # these data structures for just those users who are either a
    # direct recipient or were mentioned; for now, we're just making
    # sure we have the data we need for that without extra database
    # queries.
    default_bot_user_ids = {
        row["id"] for row in rows if row["is_bot"] and row["bot_type"] == UserProfile.DEFAULT_BOT
    }

    message_triggered_bot_tuples = [
        (row["id"], row["bot_type"])
        for row in rows
        if row["is_bot"] and row["bot_type"] in UserProfile.MESSAGE_TRIGGERED_BOT_TYPES
    ]

    # We also need the user IDs of all bots, to avoid trying to send push/email
    # notifications to them. This set will be directly sent to the event queue code
    # where we determine notifiability of the message for users.
    all_bot_user_ids = {row["id"] for row in rows if row["is_bot"]}

    # Users who have at least one push device registered to receive push notifications.
    push_device_registered_user_ids = get_ids_for(lambda r: r["has_push_device_registered"])

    return RecipientInfoResult(
        active_user_ids=active_user_ids,
        online_push_user_ids=online_push_user_ids,
        dm_mention_email_disabled_user_ids=dm_mention_email_disabled_user_ids,
        dm_mention_push_disabled_user_ids=dm_mention_push_disabled_user_ids,
        stream_push_user_ids=stream_push_user_ids,
        stream_email_user_ids=stream_email_user_ids,
        topic_wildcard_mention_user_ids=topic_wildcard_mention_user_ids,
        stream_wildcard_mention_user_ids=stream_wildcard_mention_user_ids,
        followed_topic_push_user_ids=followed_topic_push_user_ids,
        followed_topic_email_user_ids=followed_topic_email_user_ids,
        topic_wildcard_mention_in_followed_topic_user_ids=topic_wildcard_mention_in_followed_topic_user_ids,
        stream_wildcard_mention_in_followed_topic_user_ids=stream_wildcard_mention_in_followed_topic_user_ids,
        muted_sender_user_ids=muted_sender_user_ids,
        um_eligible_user_ids=um_eligible_user_ids,
        long_term_idle_user_ids=long_term_idle_user_ids,
        default_bot_user_ids=default_bot_user_ids,
        message_triggered_bot_tuples=message_triggered_bot_tuples,
        all_bot_user_ids=all_bot_user_ids,
        topic_participant_user_ids=topic_participant_user_ids,
        sender_muted_stream=sender_muted_stream,
        push_device_registered_user_ids=push_device_registered_user_ids,
    )


def get_dm_mention_notifiable_user_ids(
    info: RecipientInfoResult, message: Message, rendering_result: MessageRenderingResult
) -> AbstractSet[int]:
    """Returns the users who might get a DM or mention notification
    about the message. Only these users need to be listed in the sets of
    users with those notifications disabled, which keeps message events
    for large channels small.
    """
    if not message.is_channel_message:
        return info.active_user_ids

    user_ids = rendering_result.mentions_user_ids
    if rendering_result.mentions_stream_wildcard:
        user_ids = (
            user_ids
            | info.stream_wildcard_mention_user_ids
            | info.stream_wildcard_mention_in_followed_topic_user_ids
        )
    if rendering_result.mentions_topic_wildcard:
        user_ids = (
            user_ids
            | info.topic_wildcard_mention_user_ids
            | info.topic_wildcard_mention_in_followed_topic_user_ids
        )
    return user_ids


def get_message_triggered_bot_events(
    sender: UserProfile,
    message_triggered_bot_tuples: list[tuple[int, int]],
    mentioned_user_ids: set[int],
    active_user_ids: set[int],
    recipient_type: int,
) -> dict[str, list[dict[str, Any]]]:
    event_dict: dict[str, list[dict[str, Any]]] = defaultdict(list)

    # Avoid infinite loops by preventing messages sent by bots from
    # generating message-triggered bot events.
    if sender.is_bot:
        return event_dict

    def maybe_add_event(user_profile_id: int, bot_type: int) -> None:
        if bot_type == UserProfile.OUTGOING_WEBHOOK_BOT:
            queue_name = "outgoing_webhooks"
        elif bot_type == UserProfile.EMBEDDED_BOT:
            queue_name = "embedded_bots"
        else:
            logging.error(
                "Unexpected bot_type for message-triggered bot id=%s: %s",
                user_profile_id,
                bot_type,
            )
            return

        is_stream = recipient_type == Recipient.STREAM

        # Important note: message_triggered_bot_tuples may contain
        # message-triggered bots who were not actually mentioned in the
        # message (e.g. if mention syntax for that bot appeared in a code
        # block). Thus, it is important to filter any users who aren't
        # part of either mentioned_user_ids (the actual mentioned users)
        # or active_user_ids (the actual recipients).
        #
        # So even though this is implied by the logic below, we filter
        # these not-actually-mentioned users here, to help keep this
        # function future-proof.
        if user_profile_id not in mentioned_user_ids and user_profile_id not in active_user_ids:
            return

        # Mention triggers, for stream messages
        if is_stream and user_profile_id in mentioned_user_ids:
            trigger = "mention"
        # Direct message triggers for personal and group direct messages
        elif not is_stream and user_profile_id in active_user_ids:
            trigger = NotificationTriggers.DIRECT_MESSAGE
        else:
            return

        event_dict[queue_name].append(
            {
                "trigger": trigger,
                "user_profile_id": user_profile_id,
            }
        )

    for user_profile_id, bot_type in message_triggered_bot_tuples:
        maybe_add_event(
            user_profile_id=user_profile_id,
            bot_type=bot_type,
        )

    return event_dict


def build_message_send_dict(
    message: Message,
    stream: Stream | None = None,
    local_id: str | None = None,
    sender_queue_id: str | None = None,
    widget_content_dict: dict[str, Any] | None = None,
    email_gateway: bool = False,
    mention_backend: MentionBackend | None = None,
    limit_unread_user_ids: set[int] | None = None,
    disable_external_notifications: bool = False,
    recipients_for_user_creation_events: dict[UserProfile, set[int]] | None = None,
    acting_user: UserProfile | None = None,
    no_previews: bool = False,
    user_group_membership_details: UserGroupMembershipDetails | None = None,
    sender_is_subscribed: bool | None = None,
    dm_involved_user_ids: set[int] | None = None,
    prefetched_active_user_rows: Mapping[int, ActiveUserDict | None] | None = None,
    direct_message_group: DirectMessageGroup | None = None,
) -> SendMessageRequest:
    """Returns a dictionary that can be passed into do_send_messages.  In
    production, this is always called by check_message, but some
    testing code paths call it directly.
    """
    realm = message.realm

    if mention_backend is None:
        mention_backend = MentionBackend(realm.id)

    mention_data = MentionData(
        mention_backend=mention_backend,
        content=message.content,
        message_sender=message.sender,
    )

    if message.is_channel_message:
        stream_id = message.recipient.type_id
        stream_topic: StreamTopicTarget | None = StreamTopicTarget(
            stream_id=stream_id,
            topic_name=message.topic_name(),
        )
    else:
        stream_topic = None

    info = get_recipient_info(
        realm_id=realm.id,
        recipient=message.recipient,
        sender_id=message.sender_id,
        stream_topic=stream_topic,
        possibly_mentioned_user_ids=mention_data.get_user_ids(),
        possibly_mentioned_user_group_member_ids=mention_data.get_group_member_ids(),
        possible_topic_wildcard_mention=mention_data.message_has_topic_wildcards(),
        possible_stream_wildcard_mention=mention_data.message_has_stream_wildcards(),
        dm_involved_user_ids=dm_involved_user_ids,
        prefetched_active_user_rows=prefetched_active_user_rows,
    )

    default_code_block_language = get_default_code_block_language(stream, realm)

    # Render our message_dicts.
    assert message.rendered_content is None

    rendering_result = render_incoming_message(
        message,
        message.content,
        realm,
        mention_data=mention_data,
        email_gateway=email_gateway,
        acting_user=acting_user,
        no_previews=no_previews,
        default_code_block_language=default_code_block_language,
    )
    message.rendered_content = rendering_result.rendered_content
    message.rendered_content_version = markdown_version
    links_for_embed = rendering_result.links_for_preview

    mentioned_user_groups_map = get_user_group_mentions_data(
        mentioned_user_ids=rendering_result.mentions_user_ids,
        mentioned_user_group_ids=list(rendering_result.mentions_user_group_ids),
        mention_data=mention_data,
    )

    # For single user as well as user group mentions, we set the `mentioned`
    # flag on `UserMessage`
    for group_id in rendering_result.mentions_user_group_ids:
        members = mention_data.get_group_members(group_id)
        rendering_result.mentions_user_ids.update(members)

    # Only send data to Tornado about stream or topic wildcard mentions if message
    # rendering determined the message had an actual stream or topic wildcard
    # mention in it (and not e.g. stream or topic wildcard mention syntax inside a
    # code block).
    if rendering_result.mentions_stream_wildcard:
        stream_wildcard_mention_user_ids = info.stream_wildcard_mention_user_ids
        stream_wildcard_mention_in_followed_topic_user_ids = (
            info.stream_wildcard_mention_in_followed_topic_user_ids
        )
    else:
        stream_wildcard_mention_user_ids = set()
        stream_wildcard_mention_in_followed_topic_user_ids = set()

    if rendering_result.mentions_topic_wildcard:
        topic_wildcard_mention_user_ids = info.topic_wildcard_mention_user_ids
        topic_wildcard_mention_in_followed_topic_user_ids = (
            info.topic_wildcard_mention_in_followed_topic_user_ids
        )
        topic_participant_user_ids = info.topic_participant_user_ids
    else:
        topic_wildcard_mention_user_ids = set()
        topic_wildcard_mention_in_followed_topic_user_ids = set()
        topic_participant_user_ids = set()

    dm_mention_notifiable_user_ids = get_dm_mention_notifiable_user_ids(
        info, message, rendering_result
    )
    dm_mention_email_disabled_user_ids = (
        info.dm_mention_email_disabled_user_ids & dm_mention_notifiable_user_ids
    )
    dm_mention_push_disabled_user_ids = (
        info.dm_mention_push_disabled_user_ids & dm_mention_notifiable_user_ids
    )

    """
    Once we have the actual list of mentioned ids from message
    rendering, we can patch in "default bots" (aka normal bots)
    who were directly mentioned in this message as eligible to
    get UserMessage rows.
    """
    mentioned_user_ids = rendering_result.mentions_user_ids
    default_bot_user_ids = info.default_bot_user_ids
    mentioned_bot_user_ids = default_bot_user_ids & mentioned_user_ids
    info.um_eligible_user_ids |= mentioned_bot_user_ids

    # Whether the sender may see the channel's name, so the response URL
    # references the channel by name rather than just its ID. Reuses the
    # subscription and group data already loaded to authorize the send, so
    # it adds no query; unloaded group memberships (e.g. a bot posting via
    # its owner) are treated as empty, conservatively omitting the name.
    sender_has_channel_metadata_access = False
    if stream is not None:
        if (
            user_group_membership_details is None
            or user_group_membership_details.user_recursive_group_ids is None
        ):
            user_group_membership_details = UserGroupMembershipDetails(
                user_recursive_group_ids=set()
            )
        sender_has_channel_metadata_access = user_has_metadata_access(
            message.sender,
            stream,
            user_group_membership_details,
            is_subscribed=sender_is_subscribed is True,
        )

    message_send_dict = SendMessageRequest(
        stream=stream,
        sender_muted_stream=info.sender_muted_stream,
        sender_has_channel_metadata_access=sender_has_channel_metadata_access,
        local_id=local_id,
        sender_queue_id=sender_queue_id,
        realm=realm,
        mention_data=mention_data,
        mentioned_user_groups_map=mentioned_user_groups_map,
        message=message,
        rendering_result=rendering_result,
        active_user_ids=info.active_user_ids,
        online_push_user_ids=info.online_push_user_ids,
        dm_mention_email_disabled_user_ids=dm_mention_email_disabled_user_ids,
        dm_mention_push_disabled_user_ids=dm_mention_push_disabled_user_ids,
        stream_push_user_ids=info.stream_push_user_ids,
        stream_email_user_ids=info.stream_email_user_ids,
        followed_topic_push_user_ids=info.followed_topic_push_user_ids,
        followed_topic_email_user_ids=info.followed_topic_email_user_ids,
        muted_sender_user_ids=info.muted_sender_user_ids,
        um_eligible_user_ids=info.um_eligible_user_ids,
        long_term_idle_user_ids=info.long_term_idle_user_ids,
        default_bot_user_ids=info.default_bot_user_ids,
        message_triggered_bot_tuples=info.message_triggered_bot_tuples,
        all_bot_user_ids=info.all_bot_user_ids,
        push_device_registered_user_ids=info.push_device_registered_user_ids,
        topic_wildcard_mention_user_ids=topic_wildcard_mention_user_ids,
        stream_wildcard_mention_user_ids=stream_wildcard_mention_user_ids,
        topic_wildcard_mention_in_followed_topic_user_ids=topic_wildcard_mention_in_followed_topic_user_ids,
        stream_wildcard_mention_in_followed_topic_user_ids=stream_wildcard_mention_in_followed_topic_user_ids,
        links_for_embed=links_for_embed,
        widget_content=widget_content_dict,
        limit_unread_user_ids=limit_unread_user_ids,
        disable_external_notifications=disable_external_notifications,
        topic_participant_user_ids=topic_participant_user_ids,
        recipients_for_user_creation_events=recipients_for_user_creation_events,
        dm_involved_user_ids=dm_involved_user_ids,
        direct_message_group=direct_message_group,
    )

    return message_send_dict


def create_user_messages(
    message: Message,
    rendering_result: MessageRenderingResult,
    um_eligible_user_ids: AbstractSet[int],
    long_term_idle_user_ids: AbstractSet[int],
    stream_push_user_ids: AbstractSet[int],
    stream_email_user_ids: AbstractSet[int],
    mentioned_user_ids: AbstractSet[int],
    followed_topic_push_user_ids: AbstractSet[int],
    followed_topic_email_user_ids: AbstractSet[int],
    mark_as_read_user_ids: set[int],
    limit_unread_user_ids: set[int] | None,
    topic_participant_user_ids: set[int],
) -> list[UserMessageLite]:
    # These properties on the Message are set via
    # render_message_markdown by code in the Markdown inline patterns
    ids_with_alert_words = rendering_result.user_ids_with_alert_words
    is_stream_message = message.is_channel_message

    base_flags = 0
    if rendering_result.mentions_stream_wildcard:
        base_flags |= UserMessage.flags.stream_wildcard_mentioned
    if message.recipient.type == Recipient.DIRECT_MESSAGE_GROUP:
        base_flags |= UserMessage.flags.is_private

    # For long_term_idle (aka soft-deactivated) users, we are allowed
    # to optimize by lazily not creating UserMessage rows that would
    # have the default 0 flag set (since the soft-reactivation logic
    # knows how to create those when the user comes back).  We need to
    # create the UserMessage rows for these long_term_idle users
    # non-lazily in a few cases:
    #
    # * There are nonzero flags (e.g. the user was mentioned), since
    #   that case is rare and this saves a lot of complexity in
    #   soft-reactivation.
    #
    # * If the user is going to be notified (e.g. they get push/email
    #   notifications for every message on a stream), since in that
    #   case the notifications code will call `access_message` on the
    #   message to re-verify permissions, and for private streams,
    #   will get an error if the UserMessage row doesn't exist yet.
    #
    # See https://zulip.readthedocs.io/en/latest/subsystems/sending-messages.html#soft-deactivation
    # for details on this system.
    user_messages = []
    for user_profile_id in um_eligible_user_ids:
        flags = base_flags
        if user_profile_id in mark_as_read_user_ids or (
            limit_unread_user_ids is not None and user_profile_id not in limit_unread_user_ids
        ):
            flags |= UserMessage.flags.read
        if user_profile_id in mentioned_user_ids:
            flags |= UserMessage.flags.mentioned
        if user_profile_id in ids_with_alert_words:
            flags |= UserMessage.flags.has_alert_word
        if (
            rendering_result.mentions_topic_wildcard
            and user_profile_id in topic_participant_user_ids
        ):
            flags |= UserMessage.flags.topic_wildcard_mentioned

        if (
            user_profile_id in long_term_idle_user_ids
            and user_profile_id not in stream_push_user_ids
            and user_profile_id not in stream_email_user_ids
            and user_profile_id not in followed_topic_push_user_ids
            and user_profile_id not in followed_topic_email_user_ids
            and is_stream_message
            and int(flags) == 0
        ):
            continue

        um = UserMessageLite(
            user_profile_id=user_profile_id,
            message_id=message.id,
            flags=flags,
        )
        user_messages.append(um)

    return user_messages


def filter_presence_idle_user_ids(user_ids: set[int]) -> list[int]:
    # Given a set of user IDs (the recipients of messages), accesses
    # the UserPresence table to determine which of these users are
    # currently idle and should potentially get email notifications
    # (and push notifications with
    # user_profile.enable_online_push_notifications=False).

    if not user_ids:
        return []

    recent = timezone_now() - timedelta(seconds=settings.OFFLINE_THRESHOLD_SECS)
    rows = UserPresence.objects.filter(
        user_profile_id__in=user_ids,
        last_active_time__gte=recent,
    ).values("user_profile_id")
    active_user_ids = {row["user_profile_id"] for row in rows}
    idle_user_ids = user_ids - active_user_ids
    return sorted(idle_user_ids)


def get_notifiable_if_idle_user_ids(
    realm: Realm,
    sender_id: int,
    user_notifications_data_list: list[UserMessageNotificationsData],
) -> set[int]:
    """
    Returns the users who would get a push or email notification for
    the message if they were idle.
    """

    if realm.presence_disabled:  # nocoverage
        return set()

    user_ids = set()
    for user_notifications_data in user_notifications_data_list:
        # We only need to know the presence idle state for a user if this message would be notifiable
        # for them if they were indeed idle. Only including those users in the presence query is a
        # very important optimization for open communities with many inactive users.
        if user_notifications_data.is_notifiable(sender_id, idle=True):
            user_ids.add(user_notifications_data.user_id)

    return user_ids


def get_presence_idle_user_ids_by_message_id(
    send_message_requests: list[SendMessageRequest],
    user_message_flags: dict[int, dict[int, list[str]]],
) -> dict[int, list[int]]:
    notifiable_if_idle_user_ids_by_message_id: dict[int, set[int]] = {}
    for send_request in send_message_requests:
        user_flags = user_message_flags.get(send_request.message.id, {})
        user_notifications_data_list = [
            UserMessageNotificationsData.from_user_id_sets(
                user_id=user_id,
                flags=user_flags.get(user_id, []),
                private_message=not send_request.message.is_channel_message,
                disable_external_notifications=send_request.disable_external_notifications,
                online_push_user_ids=send_request.online_push_user_ids,
                dm_mention_push_disabled_user_ids=send_request.dm_mention_push_disabled_user_ids,
                dm_mention_email_disabled_user_ids=send_request.dm_mention_email_disabled_user_ids,
                stream_push_user_ids=send_request.stream_push_user_ids,
                stream_email_user_ids=send_request.stream_email_user_ids,
                topic_wildcard_mention_user_ids=send_request.topic_wildcard_mention_user_ids,
                stream_wildcard_mention_user_ids=send_request.stream_wildcard_mention_user_ids,
                followed_topic_push_user_ids=send_request.followed_topic_push_user_ids,
                followed_topic_email_user_ids=send_request.followed_topic_email_user_ids,
                topic_wildcard_mention_in_followed_topic_user_ids=send_request.topic_wildcard_mention_in_followed_topic_user_ids,
                stream_wildcard_mention_in_followed_topic_user_ids=send_request.stream_wildcard_mention_in_followed_topic_user_ids,
                muted_sender_user_ids=send_request.muted_sender_user_ids,
                all_bot_user_ids=send_request.all_bot_user_ids,
                push_device_registered_user_ids=send_request.push_device_registered_user_ids,
            )
            for user_id in send_request.active_user_ids
        ]
        notifiable_if_idle_user_ids_by_message_id[send_request.message.id] = (
            get_notifiable_if_idle_user_ids(
                realm=send_request.realm,
                sender_id=send_request.message.sender_id,
                user_notifications_data_list=user_notifications_data_list,
            )
        )

    idle_user_ids = set(
        filter_presence_idle_user_ids(
            set().union(*notifiable_if_idle_user_ids_by_message_id.values())
        )
    )
    return {
        message_id: sorted(user_ids & idle_user_ids)
        for message_id, user_ids in notifiable_if_idle_user_ids_by_message_id.items()
    }


def get_message_url_and_link(
    send_request: SendMessageRequest, message_dict: dict[str, Any]
) -> tuple[str, str]:
    """Compute the (message_url, message_link) pair for the POST /messages
    response: the bare URL, and Markdown matching the web app's "Copy link
    to message".

    The channel name is included only when the sender has metadata access
    to it (see sender_has_channel_metadata_access), so a write-only bot
    posting to a channel it cannot read does not learn its name. Direct
    messages and that restricted case have no standard label, so
    message_link is just the URL.
    """
    realm = send_request.realm
    stream = send_request.stream
    if stream is None:
        url = message_link_url(realm, message_dict)
        return url, url

    if not send_request.sender_has_channel_metadata_access:
        url = stream_message_url(realm, message_dict, include_channel_name=False)
        return url, url

    url = stream_message_url(realm, message_dict)
    # message_link embeds the absolute url so it stays valid when used
    # outside Zulip, matching message_url and the web app's "Copy link to
    # message"; we only borrow the "#channel > topic @ 💬" label here.
    label = get_message_link_label(
        stream.name,
        send_request.message.topic_name(),
        send_request.message.id,
    )
    link = f"[{label}]({url})"
    return url, link


def get_wide_message_dicts(
    send_message_requests: list[SendMessageRequest],
) -> dict[int, dict[str, Any]]:
    messages_by_realm_id: dict[int, list[Message]] = defaultdict(list)
    for send_request in send_message_requests:
        messages_by_realm_id[send_request.message.realm_id].append(send_request.message)

    recipient_dm_user_ids = {
        send_request.message.recipient_id: send_request.dm_involved_user_ids
        for send_request in send_message_requests
        if send_request.dm_involved_user_ids is not None
    }
    submessages = {
        send_request.message.id: send_request.submessages for send_request in send_message_requests
    }
    wide_message_dicts: dict[int, dict[str, Any]] = {}
    for realm_id, messages in messages_by_realm_id.items():
        wide_message_dicts.update(
            MessageDict.wide_dicts_for_new_messages(
                messages, realm_id, recipient_dm_user_ids, submessages
            )
        )
    return wide_message_dicts


@transaction.atomic(savepoint=False)
def do_send_messages(
    send_message_requests_maybe_none: Sequence[SendMessageRequest | None],
    *,
    mark_as_read: Sequence[int] = [],
) -> list[SentMessageResult]:
    """See
    https://zulip.readthedocs.io/en/latest/subsystems/sending-messages.html
    for high-level documentation on this subsystem.
    """

    # Filter out messages which didn't pass internal_prep_message properly
    send_message_requests = [
        send_request
        for send_request in send_message_requests_maybe_none
        if send_request is not None
    ]

    # Save the message receipts in the database
    user_message_flags: dict[int, dict[int, list[str]]] = defaultdict(dict)

    Message.objects.bulk_create(send_request.message for send_request in send_message_requests)

    # Claim attachments in message
    for send_request in send_message_requests:
        if do_claim_attachments(
            send_request.message, send_request.rendering_result.potential_attachment_path_ids
        ):
            send_request.message.has_attachment = True
            update_fields = ["has_attachment"]

            # Lock the ImageAttachment rows that we pulled when rendering
            # outside of the transaction; they may be out of date now, and we
            # need to post-process the rendered_content to swap out the
            # spinner.  We would ideally take a `FOR SHARE` lock here
            # (https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-ROWS),
            # which would block UPDATEs but not other `FOR SHARE`, but Django
            # does not support this yet: (https://code.djangoproject.com/ticket/10088)
            assert send_request.message.rendered_content is not None
            if send_request.rendering_result.thumbnail_spinners:
                previews = manifest_and_get_user_upload_previews(
                    send_request.message.realm_id,
                    send_request.message.content,
                    lock=True,
                    enqueue=False,
                    path_ids=list(send_request.rendering_result.thumbnail_spinners),
                ).image_metadata
                new_rendered_content = rewrite_thumbnailed_images(
                    send_request.message.rendered_content, previews
                )[0]
                if new_rendered_content is not None:
                    send_request.message.rendered_content = new_rendered_content
                    update_fields.append("rendered_content")

            send_request.message.save(update_fields=update_fields)

    ums: list[UserMessageLite] = []
    for send_request in send_message_requests:
        mentioned_user_ids = send_request.rendering_result.mentions_user_ids

        # Extend the set with users who have muted the sender.
        mark_as_read_user_ids = send_request.muted_sender_user_ids
        mark_as_read_user_ids.update(mark_as_read)

        user_messages = create_user_messages(
            message=send_request.message,
            rendering_result=send_request.rendering_result,
            um_eligible_user_ids=send_request.um_eligible_user_ids,
            long_term_idle_user_ids=send_request.long_term_idle_user_ids,
            stream_push_user_ids=send_request.stream_push_user_ids,
            stream_email_user_ids=send_request.stream_email_user_ids,
            mentioned_user_ids=mentioned_user_ids,
            followed_topic_push_user_ids=send_request.followed_topic_push_user_ids,
            followed_topic_email_user_ids=send_request.followed_topic_email_user_ids,
            mark_as_read_user_ids=mark_as_read_user_ids,
            limit_unread_user_ids=send_request.limit_unread_user_ids,
            topic_participant_user_ids=send_request.topic_participant_user_ids,
        )

        for um in user_messages:
            user_message_flags[send_request.message.id][um.user_profile_id] = um.flags_list()

        ums.extend(user_messages)

        send_request.message_triggered_bot_queue_events = get_message_triggered_bot_events(
            sender=send_request.message.sender,
            message_triggered_bot_tuples=send_request.message_triggered_bot_tuples,
            mentioned_user_ids=mentioned_user_ids,
            active_user_ids=send_request.active_user_ids,
            recipient_type=send_request.message.recipient.type,
        )

    bulk_insert_ums(ums)

    update_direct_message_group_stats(send_message_requests)

    for send_request in send_message_requests:
        do_widget_post_save_actions(send_request)

    wide_message_dicts = get_wide_message_dicts(send_message_requests)
    presence_idle_user_ids_by_message_id = get_presence_idle_user_ids_by_message_id(
        send_message_requests, user_message_flags
    )

    # This next loop is responsible for notifying other parts of the
    # Zulip system about the messages we just committed to the database:
    # * Sender automatically follows or unmutes the topic depending on 'automatically_follow_topics_policy'
    #   and 'automatically_unmute_topics_in_muted_streams_policy' user settings.
    # * Notifying clients via send_event_on_commit
    # * Triggering outgoing webhooks via the message-triggered bot event queue.
    # * Updating the `first_message_id` field for streams without any message history.
    # * Implementing the Welcome Bot reply hack
    # * Adding links to the embed_links queue for open graph processing.
    for send_request in send_message_requests:
        realm_id: int | None = None
        if send_request.message.is_channel_message:
            if send_request.stream is None:
                stream_id = send_request.message.recipient.type_id
                send_request.stream = Stream.objects.get(id=stream_id)
            realm_id = send_request.stream.realm_id
            sender = send_request.message.sender

            # Determine and set the visibility_policy depending on 'automatically_follow_topics_policy'
            # and 'automatically_unmute_topics_in_muted_streams_policy'.
            if set_visibility_policy_possible(sender, send_request.message) and not (
                sender.automatically_follow_topics_policy
                == sender.automatically_unmute_topics_in_muted_streams_policy
                == UserProfile.AUTOMATICALLY_CHANGE_VISIBILITY_POLICY_NEVER
            ):
                try:
                    user_topic = UserTopic.objects.get(
                        user_profile=sender,
                        stream_id=send_request.stream.id,
                        topic_name__iexact=send_request.message.topic_name(),
                    )
                    visibility_policy = user_topic.visibility_policy
                except UserTopic.DoesNotExist:
                    visibility_policy = UserTopic.VisibilityPolicy.INHERIT

                new_visibility_policy = visibility_policy_for_send_message(
                    sender,
                    send_request.message,
                    send_request.stream,
                    send_request.sender_muted_stream,
                    visibility_policy,
                )
                if new_visibility_policy:
                    do_set_user_topic_visibility_policy(
                        user_profile=sender,
                        stream=send_request.stream,
                        topic_name=send_request.message.topic_name(),
                        visibility_policy=new_visibility_policy,
                    )
                    send_request.automatic_new_visibility_policy = new_visibility_policy

            # Set the visibility_policy of the users mentioned in the message
            # to "FOLLOWED" if "automatically_follow_topics_where_mentioned" is "True".
            human_user_personal_mentions = send_request.rendering_result.mentions_user_ids & (
                send_request.active_user_ids - send_request.all_bot_user_ids
            )
            expect_follow_user_profiles: set[UserProfile] = set()

            if len(human_user_personal_mentions) > 0:
                expect_follow_user_profiles = set(
                    UserProfile.objects.filter(
                        realm_id=realm_id,
                        id__in=human_user_personal_mentions,
                        automatically_follow_topics_where_mentioned=True,
                    )
                )
            if len(expect_follow_user_profiles) > 0:
                user_topics_query_set = UserTopic.objects.filter(
                    user_profile__in=expect_follow_user_profiles,
                    stream_id=send_request.stream.id,
                    topic_name__iexact=send_request.message.topic_name(),
                    visibility_policy__in=[
                        # Explicitly muted takes precedence over this setting.
                        UserTopic.VisibilityPolicy.MUTED,
                        # Already followed
                        UserTopic.VisibilityPolicy.FOLLOWED,
                    ],
                )
                skip_follow_users = {
                    user_topic.user_profile for user_topic in user_topics_query_set
                }

                to_follow_users = list(expect_follow_user_profiles - skip_follow_users)

                if to_follow_users:
                    bulk_do_set_user_topic_visibility_policy(
                        user_profiles=to_follow_users,
                        stream=send_request.stream,
                        topic_name=send_request.message.topic_name(),
                        visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
                    )

        # Deliver events to the real-time push system, as well as
        # enqueuing any additional processing triggered by the message.
        wide_message_dict = wide_message_dicts[send_request.message.id]

        send_request.message_url, send_request.message_link = get_message_url_and_link(
            send_request, wide_message_dict
        )

        user_flags = user_message_flags.get(send_request.message.id, {})

        """
        TODO:  We may want to limit user_ids to only those users who have
               UserMessage rows, if only for minor performance reasons.

               For now we queue events for all subscribers/sendees of the
               message, since downstream code may still do notifications
               that don't require UserMessage rows.

               Our automated tests have gotten better on this codepath,
               but we may have coverage gaps, so we should be careful
               about changing the next line.
        """
        user_ids = send_request.active_user_ids | set(user_flags.keys())
        sender_id = send_request.message.sender_id

        # We make sure the sender is listed first in the `users` list;
        # this results in the sender receiving the message first if
        # there are thousands of recipients, decreasing perceived latency.
        if sender_id in user_ids:
            user_list = [sender_id, *user_ids - {sender_id}]
        else:
            user_list = list(user_ids)

        class UserData(TypedDict):
            id: int
            flags: list[str]
            mentioned_user_group_id: int | None

        users: list[UserData] = []
        for user_id in user_list:
            flags = user_flags.get(user_id, [])
            # TODO/compatibility: The `wildcard_mentioned` flag was deprecated in favor of
            # the `stream_wildcard_mentioned` and `topic_wildcard_mentioned` flags.  The
            # `wildcard_mentioned` flag exists for backwards-compatibility with older
            # clients.  Remove this when we no longer support legacy clients that have not
            # been updated to access `stream_wildcard_mentioned`.
            if "stream_wildcard_mentioned" in flags or "topic_wildcard_mentioned" in flags:
                flags.append("wildcard_mentioned")
            user_data: UserData = dict(id=user_id, flags=flags, mentioned_user_group_id=None)

            if user_id in send_request.mentioned_user_groups_map:
                user_data["mentioned_user_group_id"] = send_request.mentioned_user_groups_map[
                    user_id
                ]

            users.append(user_data)

        if send_request.recipients_for_user_creation_events is not None:
            from zerver.actions.create_user import notify_created_user

            for (
                new_accessible_user,
                notify_user_ids,
            ) in send_request.recipients_for_user_creation_events.items():
                notify_created_user(new_accessible_user, list(notify_user_ids))

        event = InternalMessageEvent(
            message=send_request.message.id,
            message_dict=wide_message_dict,
            presence_idle_user_ids=presence_idle_user_ids_by_message_id[send_request.message.id],
            online_push_user_ids=list(send_request.online_push_user_ids),
            dm_mention_push_disabled_user_ids=list(send_request.dm_mention_push_disabled_user_ids),
            dm_mention_email_disabled_user_ids=list(
                send_request.dm_mention_email_disabled_user_ids
            ),
            stream_push_user_ids=list(send_request.stream_push_user_ids),
            stream_email_user_ids=list(send_request.stream_email_user_ids),
            topic_wildcard_mention_user_ids=list(send_request.topic_wildcard_mention_user_ids),
            stream_wildcard_mention_user_ids=list(send_request.stream_wildcard_mention_user_ids),
            followed_topic_push_user_ids=list(send_request.followed_topic_push_user_ids),
            followed_topic_email_user_ids=list(send_request.followed_topic_email_user_ids),
            topic_wildcard_mention_in_followed_topic_user_ids=list(
                send_request.topic_wildcard_mention_in_followed_topic_user_ids
            ),
            stream_wildcard_mention_in_followed_topic_user_ids=list(
                send_request.stream_wildcard_mention_in_followed_topic_user_ids
            ),
            muted_sender_user_ids=list(send_request.muted_sender_user_ids),
            all_bot_user_ids=list(send_request.all_bot_user_ids),
            push_device_registered_user_ids=list(send_request.push_device_registered_user_ids),
            disable_external_notifications=send_request.disable_external_notifications,
            realm_host=send_request.realm.host,
        )

        if send_request.message.is_channel_message:
            # Note: This is where authorization for single-stream
            # get_updates happens! We only attach stream data to the
            # notify new_message request if it's a public stream,
            # ensuring that in the tornado server, non-public stream
            # messages are only associated to their subscribed users.

            # assert needed because stubs for django are missing
            assert send_request.stream is not None
            stream_update_fields = []
            if send_request.stream.is_public():
                event.realm_id = send_request.stream.realm_id
                event.stream_name = send_request.stream.name
                # Tornado uses these to exclude guest users' clients
                # registered for all public channels from receiving the
                # events for unsubscribed non web-public channel
                # messages, since guests can only access such channels
                # when subscribed.
                event.realm_guest_user_ids = active_guest_user_ids(send_request.stream.realm_id)
            if send_request.stream.invite_only:
                event.invite_only = True
            if send_request.stream.is_web_public:
                event.is_web_public = True
            if send_request.stream.first_message_id is None:
                send_request.stream.first_message_id = send_request.message.id
                stream_update_fields.append("first_message_id")
            if not send_request.stream.is_recently_active:
                send_request.stream.is_recently_active = True
                stream_update_fields.append("is_recently_active")
                notify_stream_is_recently_active_update(send_request.stream, True)

            if len(stream_update_fields) > 0:
                send_request.stream.save(update_fields=stream_update_fields)

            # Performance note: This check can theoretically do
            # database queries in a loop if many messages are being
            # sent via a single do_send_messages call.
            #
            # This is not a practical concern at present, because our
            # only use case for bulk-sending messages via this API
            # endpoint is for direct messages bulk-sent by system
            # bots; and for system bots,
            # "user_access_restricted_in_realm" will always return
            # False without doing any database queries at all.
            if user_access_restricted_in_realm(
                send_request.message.sender
            ) and not subscribed_to_stream(send_request.message.sender, send_request.stream.id):
                user_ids_who_can_access_sender = get_user_ids_who_can_access_user(
                    send_request.message.sender
                )
                user_ids_receiving_event = {user["id"] for user in users}
                user_ids_without_access_to_sender = user_ids_receiving_event - set(
                    user_ids_who_can_access_sender
                )
                event.user_ids_without_access_to_sender = list(user_ids_without_access_to_sender)

        if send_request.local_id is not None:
            event.local_id = send_request.local_id
        if send_request.sender_queue_id is not None:
            event.sender_queue_id = send_request.sender_queue_id
        send_event_on_commit(send_request.realm, event, users)

        if send_request.links_for_embed:
            default_code_block_language = get_default_code_block_language(
                send_request.stream, send_request.realm
            )

            event_data = {
                "message_id": send_request.message.id,
                "message_content": send_request.message.content,
                "message_realm_id": send_request.realm.id,
                "urls": list(send_request.links_for_embed),
                "default_code_block_language": default_code_block_language,
            }
            queue_event_on_commit("embed_links", event_data)

        # Check if this is a 1:1 DM between a user and the Welcome Bot,
        # in which case we may want to send an automated response.
        if not send_request.message.is_channel_message and len(send_request.active_user_ids) == 2:
            welcome_bot_id = get_system_bot(settings.WELCOME_BOT, send_request.realm.id).id
            if (
                welcome_bot_id in send_request.active_user_ids
                and welcome_bot_id != send_request.message.sender_id
            ):
                from zerver.lib.onboarding import send_welcome_bot_response

                send_welcome_bot_response(send_request)

        assert send_request.message_triggered_bot_queue_events is not None
        for queue_name, events in send_request.message_triggered_bot_queue_events.items():
            for bot_queue_event in events:
                queue_event_on_commit(
                    queue_name,
                    {
                        "message": wide_message_dict,
                        "trigger": bot_queue_event["trigger"],
                        "user_profile_id": bot_queue_event["user_profile_id"],
                    },
                )

    sent_message_results = []
    for send_request in send_message_requests:
        assert send_request.message_url is not None
        assert send_request.message_link is not None
        sent_message_results.append(
            SentMessageResult(
                message_id=send_request.message.id,
                message_url=send_request.message_url,
                message_link=send_request.message_link,
                automatic_new_visibility_policy=send_request.automatic_new_visibility_policy,
            )
        )
    return sent_message_results


def update_direct_message_group_stats(send_message_requests: Sequence[SendMessageRequest]) -> None:
    """Update first_message, last_message, and total_messages for DirectMessageGroups."""
    # Sort send_requests by message ID to ensure correct ordering when
    # multiple messages are sent to the same DM group
    dm_group_send_requests = [
        send_request
        for send_request in send_message_requests
        if send_request.message.recipient.type == Recipient.DIRECT_MESSAGE_GROUP
        and send_request.direct_message_group is not None
    ]

    if not dm_group_send_requests:
        return

    adjustments: dict[int, tuple[int, int, int]] = {}
    for req in dm_group_send_requests:
        assert req.direct_message_group is not None
        dmg_id = req.direct_message_group.id
        msg_id = req.message.id
        if dmg_id in adjustments:
            cur_min, cur_max, cur_cnt = adjustments[dmg_id]
            adjustments[dmg_id] = (
                min(cur_min, msg_id),
                max(cur_max, msg_id),
                cur_cnt + 1,
            )
        else:
            adjustments[dmg_id] = (msg_id, msg_id, 1)

    rows = sorted((dmg_id, mn, mx, cnt) for dmg_id, (mn, mx, cnt) in adjustments.items())
    values_clause = SQL(", ").join(
        SQL("({}, {}, {}, {})").format(
            SQLLiteral(dmg_id), SQLLiteral(mn), SQLLiteral(mx), SQLLiteral(cnt)
        )
        for dmg_id, mn, mx, cnt in rows
    )

    sql = SQL("""
        WITH adjustments(dmg_id, min_msg, max_msg, cnt) AS (
            VALUES {values}
        ),
        locked AS (
            SELECT id FROM zerver_huddle
            WHERE id IN (SELECT dmg_id FROM adjustments)
            ORDER BY id
            FOR NO KEY UPDATE
        )
        UPDATE zerver_huddle h
        SET total_messages = h.total_messages + a.cnt,
            first_message_id = COALESCE(h.first_message_id, a.min_msg),
            last_message_id = GREATEST(h.last_message_id, a.max_msg)
        FROM adjustments a
        WHERE h.id = a.dmg_id
        AND h.id IN (SELECT id FROM locked);
    """).format(values=values_clause)

    with connection.cursor() as cursor:
        cursor.execute(sql)


def extract_stream_indicator(s: str) -> str | int:
    # Users can pass stream name as either an id or a name,
    # and if they choose to pass a name, they may JSON encode
    # it for legacy reasons.

    try:
        data = orjson.loads(s)
    except orjson.JSONDecodeError:
        # If there was no JSON encoding, then we just
        # have a raw stream name.
        return s

    # We should stop supporting this odd use case
    # once we improve our documentation.
    if isinstance(data, list):
        if len(data) != 1:  # nocoverage
            raise JsonableError(_("Expected exactly one channel"))
        data = data[0]

    if isinstance(data, str):
        # We had a JSON-encoded stream name.
        return data

    if isinstance(data, int):
        # We had a stream id.
        return data

    raise JsonableError(_("Invalid data type for channel"))


def extract_private_recipients(s: str) -> list[str] | list[int]:
    # We try to accept multiple incoming formats for recipients.
    # See test_extract_recipients() for examples of what we allow.

    try:
        data = orjson.loads(s)
    except orjson.JSONDecodeError:
        data = s

    if isinstance(data, str):
        data = data.split(",")

    if not isinstance(data, list):
        raise JsonableError(_("Invalid data type for recipients"))

    if not data:
        # We don't complain about empty message recipients here
        return data

    if isinstance(data[0], str):
        return get_validated_emails(data)

    if not isinstance(data[0], int):
        raise JsonableError(_("Invalid data type for recipients"))

    return get_validated_user_ids(data)


def get_validated_user_ids(user_ids: Collection[int]) -> list[int]:
    for user_id in user_ids:
        if not isinstance(user_id, int):
            raise JsonableError(_("Recipient lists may contain emails or user IDs, but not both."))

    return list(set(user_ids))


def get_validated_emails(emails: Collection[str]) -> list[str]:
    for email in emails:
        if not isinstance(email, str):
            raise JsonableError(_("Recipient lists may contain emails or user IDs, but not both."))

    return list(filter(bool, {email.strip() for email in emails}))


def check_send_stream_message(
    sender: UserProfile,
    client: Client,
    stream_name: str,
    topic_name: str,
    body: str,
    *,
    realm: Realm | None = None,
    read_by_sender: bool = False,
    no_previews: bool = False,
) -> int:
    addressee = Addressee.for_stream_name(stream_name, topic_name)
    message_request = check_message(sender, client, addressee, body, realm, no_previews=no_previews)
    sent_message_result = do_send_messages(
        [message_request], mark_as_read=[sender.id] if read_by_sender else []
    )[0]
    return sent_message_result.message_id


def check_send_stream_message_by_id(
    sender: UserProfile,
    client: Client,
    stream_id: int,
    topic_name: str,
    body: str,
    realm: Realm | None = None,
    no_previews: bool = False,
) -> int:
    addressee = Addressee.for_stream_id(stream_id, topic_name)
    message_request = check_message(sender, client, addressee, body, realm, no_previews=no_previews)
    sent_message_result = do_send_messages([message_request])[0]
    return sent_message_result.message_id


def check_send_private_message(
    sender: UserProfile,
    client: Client,
    receiving_user: UserProfile,
    body: str,
    no_previews: bool = False,
) -> int:
    addressee = Addressee.for_user_profile(receiving_user)
    message_request = check_message(sender, client, addressee, body, no_previews=no_previews)
    sent_message_result = do_send_messages([message_request])[0]
    return sent_message_result.message_id


# check_send_message:
# Returns the id of the sent message.  Has same argspec as check_message.
def check_send_message(
    sender: UserProfile,
    client: Client,
    recipient_type_name: str,
    message_to: Sequence[int] | Sequence[str],
    topic_name: str | None,
    message_content: str,
    realm: Realm | None = None,
    forged: bool = False,
    forged_timestamp: float | None = None,
    forwarder_user_profile: UserProfile | None = None,
    local_id: str | None = None,
    sender_queue_id: str | None = None,
    widget_content: str | None = None,
    *,
    skip_stream_access_check: bool = False,
    read_by_sender: bool = False,
    idempotent_request: IdempotentRequest | None = None,
) -> SentMessageResult:
    def validate() -> SendMessageRequest:
        addressee = Addressee.legacy_build(sender, recipient_type_name, message_to, topic_name)
        return check_message(
            sender,
            client,
            addressee,
            message_content,
            realm,
            forged,
            forged_timestamp,
            forwarder_user_profile,
            local_id,
            sender_queue_id,
            widget_content,
            skip_stream_access_check=skip_stream_access_check,
        )

    def send(message_request: SendMessageRequest) -> SentMessageResult:
        return do_send_messages(
            [message_request],
            mark_as_read=[sender.id] if read_by_sender else [],
        )[0]

    return run_idempotently(idempotent_request, SentMessageResult, validate, send)


def send_rate_limited_pm_notification_to_bot_owner(
    sender: UserProfile, realm: Realm, content: str
) -> None:
    """
    Sends a direct message error notification to a bot's owner if one
    hasn't already been sent in the last minute.
    """
    if sender.realm.deactivated:
        return

    if not sender.is_bot or sender.bot_owner is None:
        return

    # Don't send these notifications for cross-realm bot messages
    # (e.g. from EMAIL_GATEWAY_BOT) since the owner for
    # EMAIL_GATEWAY_BOT is probably the server administrator, not
    # the owner of the bot who could potentially fix the problem.
    if sender.realm != realm:
        return

    # We warn the user at most once a minute to avoid a flood of
    # direct messages on a misconfigured integration, reusing the
    # UserProfile.last_reminder field, which is not used for bots.
    #
    # A misconfigured bot often sends many requests at once, so we
    # claim the reminder with a single conditional UPDATE, rather
    # than checking a possibly stale copy of last_reminder, to
    # ensure only one of those requests sends the notification.
    now = timezone_now()
    waitperiod = timedelta(minutes=UserProfile.BOT_OWNER_STREAM_ALERT_WAITPERIOD)
    claimed_reminder = (
        UserProfile.objects.filter(id=sender.id)
        .filter(Q(last_reminder__isnull=True) | Q(last_reminder__lt=now - waitperiod))
        .update(last_reminder=now)
    )
    if not claimed_reminder:
        return
    sender.last_reminder = now

    internal_send_private_message(
        get_system_bot(settings.NOTIFICATION_BOT, sender.bot_owner.realm_id),
        sender.bot_owner,
        content,
    )


def send_pm_if_empty_stream(
    stream: Stream | None,
    realm: Realm,
    sender: UserProfile,
    stream_name: str | None = None,
    stream_id: int | None = None,
) -> None:
    """If a bot sends a message to a stream that doesn't exist or has no
    subscribers, sends a notification to the bot owner (if not a
    cross-realm bot) so that the owner can correct the issue."""
    if not sender.is_bot:
        return

    if sender.bot_owner is not None:
        with override_language(sender.bot_owner.default_language):
            arg_dict: dict[str, Any] = {
                "bot_identity": f"`{sender.delivery_email}`",
            }
            if stream is None:
                if stream_id is not None:
                    arg_dict = {
                        **arg_dict,
                        "channel_id": stream_id,
                    }
                    content = _(
                        "Your bot {bot_identity} tried to send a message to channel ID "
                        "{channel_id}, but there is no channel with that ID."
                    ).format(**arg_dict)
                else:
                    assert stream_name is not None
                    arg_dict = {
                        **arg_dict,
                        "channel_name": f"#**{stream_name}**",
                        "new_channel_link": "#channels/new",
                    }
                    content = _(
                        "Your bot {bot_identity} tried to send a message to channel "
                        "{channel_name}, but that channel does not exist. "
                        "Click [here]({new_channel_link}) to create it."
                    ).format(**arg_dict)
            else:
                if num_subscribers_for_stream_id(stream.id) > 0:
                    return
                arg_dict = {
                    **arg_dict,
                    "channel_name": f"{get_stream_link_syntax(stream.id, stream.name)}",
                }
                content = _(
                    "Your bot {bot_identity} tried to send a message to "
                    "channel {channel_name}. The channel exists but "
                    "does not have any subscribers."
                ).format(**arg_dict)

        send_rate_limited_pm_notification_to_bot_owner(sender, realm, content)


def validate_stream_name_with_pm_notification(
    stream_name: str, realm: Realm, sender: UserProfile
) -> Stream:
    stream_name = stream_name.strip()
    check_stream_name(stream_name)

    try:
        stream = get_realm_stream(stream_name, realm.id)
        send_pm_if_empty_stream(stream, realm, sender)
    except Stream.DoesNotExist:
        send_pm_if_empty_stream(None, realm, sender, stream_name=stream_name)
        raise StreamDoesNotExistError(escape(stream_name))

    return stream


def validate_stream_id_with_pm_notification(
    stream_id: int, realm: Realm, sender: UserProfile
) -> Stream:
    try:
        stream = get_stream_by_id_in_realm(stream_id, realm)
        send_pm_if_empty_stream(stream, realm, sender)
    except Stream.DoesNotExist:
        send_pm_if_empty_stream(None, realm, sender, stream_id=stream_id)
        raise StreamWithIDDoesNotExistError(stream_id)

    return stream


def check_can_send_direct_message(
    realm: Realm, sender: UserProfile, recipient_users: Sequence[UserProfile], recipient: Recipient
) -> None:
    if sender.is_bot:
        return

    if all(user_profile.is_bot or user_profile.id == sender.id for user_profile in recipient_users):
        return

    system_groups_name_dict = get_realm_system_groups_name_dict(realm.id)
    if realm.direct_message_permission_group_id in system_groups_name_dict:
        users = set(recipient_users) | {sender}
        if not check_any_user_has_permission_by_role(
            users, realm.direct_message_permission_group_id, system_groups_name_dict
        ):
            is_nobody_group = (
                system_groups_name_dict[realm.direct_message_permission_group_id]
                == SystemGroups.NOBODY
            )
            raise DirectMessagePermissionError(is_nobody_group)
    else:
        user_ids = {recipient_user.id for recipient_user in recipient_users} | {sender.id}
        if not is_any_user_in_group(realm.direct_message_permission_group_id, user_ids):
            raise DirectMessagePermissionError(is_nobody_group=False)

    if realm.direct_message_initiator_group_id in system_groups_name_dict:
        if check_user_has_permission_by_role(
            sender, realm.direct_message_initiator_group_id, system_groups_name_dict
        ):
            return
    else:
        if is_user_in_group(realm.direct_message_initiator_group_id, sender):
            return

    # TODO: This check is inefficient; we should in the future be able to cache
    # on the Huddle object whether the conversation already exists, likely in the
    # form of a `first_message_id` field, and be able to save doing this check in the
    # common case that this is not the first message in a conversation.
    assert recipient.type == Recipient.DIRECT_MESSAGE_GROUP
    previous_messages_exist = Message.objects.filter(
        realm=realm,
        recipient=recipient,
    ).exists()
    if not previous_messages_exist:
        raise DirectMessageInitiationError


def get_recipients_for_user_creation_events(
    realm: Realm, sender: UserProfile, user_profiles: Sequence[UserProfile]
) -> dict[UserProfile, set[int]]:
    """
    This function returns a dictionary with data about which users would
    receive user creation events due to gaining access to a user.
    The key of the dictionary is a user object and the value is a set of
    user_ids that would gain access to that user.
    """
    recipients_for_user_creation_events: dict[UserProfile, set[int]] = defaultdict(set)

    # If none of the direct message recipients are guests,
    # then there is no possible can_access_all_users_group
    # policy that would mean sending this message changes any user's
    # user access to other users.
    guest_recipients = [user for user in user_profiles if user.is_guest]
    if len(guest_recipients) == 0:
        return recipients_for_user_creation_events

    if not user_access_restricted_in_realm(sender):
        return recipients_for_user_creation_events

    if len(user_profiles) == 1:
        if not check_can_access_user(sender, user_profiles[0]):
            recipients_for_user_creation_events[sender].add(user_profiles[0].id)
        return recipients_for_user_creation_events

    # Here, we check if all participants have a common DirectMessageGroup
    # with at least one message, which would mean that every user
    # already has access to every other user, and no need to proceed.
    all_participant_ids = list({user.id for user in user_profiles} | {sender.id})
    if DirectMessageGroup.objects.filter(
        Exists(Message.objects.filter(realm=realm, recipient_id=OuterRef("recipient_id"))),
        huddle_hash=get_direct_message_group_hash(all_participant_ids),
    ).exists():
        return recipients_for_user_creation_events

    subscribers_of_guest_recipient_subscriptions = (
        bulk_get_subscribers_of_target_user_subscriptions(guest_recipients)
    )

    for recipient_user in guest_recipients:
        for user in user_profiles:
            if user.id == recipient_user.id or user.is_bot:
                continue

            if user.id not in subscribers_of_guest_recipient_subscriptions[recipient_user.id]:
                recipients_for_user_creation_events[user].add(recipient_user.id)

        if (
            not sender.is_bot
            and sender.id not in subscribers_of_guest_recipient_subscriptions[recipient_user.id]
        ):
            recipients_for_user_creation_events[sender].add(recipient_user.id)

    return recipients_for_user_creation_events


# check_message:
# Returns message ready for sending with do_send_message on success or the error message (string) on error.
def check_message(
    sender: UserProfile,
    client: Client,
    addressee: Addressee,
    message_content_raw: str,
    realm: Realm | None = None,
    forged: bool = False,
    forged_timestamp: float | None = None,
    forwarder_user_profile: UserProfile | None = None,
    local_id: str | None = None,
    sender_queue_id: str | None = None,
    widget_content: str | None = None,
    email_gateway: bool = False,
    *,
    skip_stream_access_check: bool = False,
    message_type: int = Message.MessageType.NORMAL,
    mention_backend: MentionBackend | None = None,
    limit_unread_user_ids: set[int] | None = None,
    disable_external_notifications: bool = False,
    archived_channel_notice: bool = False,
    no_previews: bool = False,
    acting_user: UserProfile | None = None,
    prefetched_direct_message_data: PrefetchedDirectMessageData | None = None,
) -> SendMessageRequest:
    """See
    https://zulip.readthedocs.io/en/latest/subsystems/sending-messages.html
    for high-level documentation on this subsystem.

    prefetched_direct_message_data has data already fetched for a
    batch of direct messages that this message is part of.
    """
    stream = None
    user_group_membership_details: UserGroupMembershipDetails | None = None
    sender_is_subscribed: bool | None = None
    direct_message_group = None

    message_content = normalize_body(message_content_raw)

    if realm is None:
        realm = sender.realm

    # IDs of the DM sender and recipient users, deduplicated.
    # None for stream message.
    dm_involved_user_ids: set[int] | None = None

    recipients_for_user_creation_events = None
    if addressee.is_stream():
        topic_name = addressee.topic_name()
        topic_name = truncate_topic(topic_name)

        stream_name = addressee.stream_name()
        stream_id = addressee.stream_id()

        if stream_name is not None:
            stream = validate_stream_name_with_pm_notification(stream_name, realm, sender)
        elif stream_id is not None:
            stream = validate_stream_id_with_pm_notification(stream_id, realm, sender)
        else:
            stream = addressee.stream()
        assert stream is not None

        # To save a database round trip, we construct the Recipient
        # object for the Stream rather than fetching it from the
        # database using the stream.recipient foreign key.
        #
        # This is simpler than ensuring that code paths that fetch a
        # Stream that will be used for sending a message have a
        # `select_related("recipient"), which would also needlessly
        # expand Stream objects in memory (all the fields of Recipient
        # are already known given the Stream object).
        recipient = Recipient(
            id=stream.recipient_id,
            type_id=stream.id,
            type=Recipient.STREAM,
        )

        user_group_membership_details = UserGroupMembershipDetails(user_recursive_group_ids=None)
        system_groups_name_dict = get_realm_system_groups_name_dict(stream.realm_id)
        if not skip_stream_access_check:
            stream_access_result = access_stream_for_send_message(
                sender=sender,
                stream=stream,
                forwarder_user_profile=forwarder_user_profile,
                archived_channel_notice=archived_channel_notice,
                user_group_membership_details=user_group_membership_details,
                system_groups_name_dict=system_groups_name_dict,
            )
            sender_is_subscribed = stream_access_result["is_subscribed"]
        else:
            # Defensive assertion - the only currently supported use case
            # for this option is for outgoing webhook bots and since this
            # is security-sensitive code, it's beneficial to ensure nothing
            # else can sneak past the access check.
            assert sender.bot_type == sender.OUTGOING_WEBHOOK_BOT

        check_for_can_create_topic_group_violation(
            user_profile=sender,
            stream=stream,
            topic_name=topic_name,
            user_group_membership_details=user_group_membership_details,
            system_groups_name_dict=system_groups_name_dict,
        )

        topics_policy = get_stream_topics_policy(realm, stream)
        empty_topic_display_name = get_topic_display_name("", sender.default_language)
        if topics_policy == StreamTopicsPolicyEnum.disable_empty_topic.value and topic_name == "":
            raise MessagesNotAllowedInEmptyTopicError(empty_topic_display_name)

        if topics_policy == StreamTopicsPolicyEnum.empty_topic_only.value and topic_name != "":
            raise TopicsNotAllowedError(empty_topic_display_name)

    elif addressee.is_private():
        recipient_users = addressee.user_profiles()

        dm_involved_user_ids = {user.id for user in recipient_users} | {sender.id}

        check_sender_can_access_recipients(sender, recipient_users)

        recipients_for_user_creation_events = get_recipients_for_user_creation_events(
            realm, sender, recipient_users
        )

        try:
            recipient, direct_message_group = recipient_for_user_profiles(
                recipient_users,
                forwarder_user_profile,
                sender,
                forged=forged,
                prefetched_direct_message_groups=(
                    prefetched_direct_message_data.direct_message_groups
                    if prefetched_direct_message_data is not None
                    else None
                ),
            )
        except ValidationError as e:
            assert isinstance(e.messages[0], str)
            raise JsonableError(e.messages[0])

        check_can_send_direct_message(realm, sender, recipient_users, recipient)
    else:
        # This is defensive code--Addressee already validates
        # the message type.
        raise AssertionError("Invalid message type")

    message = Message()
    message.sender = sender
    message.content = message_content
    message.recipient = recipient
    message.type = message_type
    message.realm = realm
    if addressee.is_stream():
        message.set_topic_name(topic_name)
        message.is_channel_message = True
    else:
        message.set_topic_name(Message.DM_TOPIC)
        message.is_channel_message = False
    if forged and forged_timestamp is not None:
        # Forged messages come with a timestamp
        message.date_sent = timestamp_to_datetime(forged_timestamp)
    else:
        message.date_sent = timezone_now()
    message.sending_client = client

    # We render messages later in the process.
    assert message.rendered_content is None

    widget_content_dict = None
    if widget_content is not None:
        try:
            widget_content_dict = orjson.loads(widget_content)
        except orjson.JSONDecodeError:
            raise JsonableError(_("Widgets: API programmer sent invalid JSON content"))

        try:
            check_widget_content(widget_content_dict)
        except ValidationError as error:
            raise JsonableError(
                _("Widgets: {error_msg}").format(
                    error_msg=error.message,
                )
            )

    message_send_dict = build_message_send_dict(
        message=message,
        stream=stream,
        local_id=local_id,
        sender_queue_id=sender_queue_id,
        widget_content_dict=widget_content_dict,
        email_gateway=email_gateway,
        mention_backend=mention_backend,
        limit_unread_user_ids=limit_unread_user_ids,
        disable_external_notifications=disable_external_notifications,
        recipients_for_user_creation_events=recipients_for_user_creation_events,
        acting_user=acting_user,
        no_previews=no_previews,
        user_group_membership_details=user_group_membership_details,
        sender_is_subscribed=sender_is_subscribed,
        dm_involved_user_ids=dm_involved_user_ids,
        prefetched_active_user_rows=(
            prefetched_direct_message_data.active_user_rows
            if prefetched_direct_message_data is not None
            else None
        ),
        direct_message_group=direct_message_group,
    )

    if (
        stream is not None
        and message_send_dict.rendering_result.mentions_stream_wildcard
        and not stream_wildcard_mention_allowed(sender, stream, realm)
    ):
        raise StreamWildcardMentionNotAllowedError

    topic_participant_count = len(message_send_dict.topic_participant_user_ids)
    if (
        stream is not None
        and message_send_dict.rendering_result.mentions_topic_wildcard
        and not topic_wildcard_mention_allowed(sender, topic_participant_count, realm)
    ):
        raise TopicWildcardMentionNotAllowedError

    if message_send_dict.rendering_result.mentions_user_group_ids:
        mentioned_group_ids = list(message_send_dict.rendering_result.mentions_user_group_ids)
        check_user_group_mention_allowed(sender, mentioned_group_ids)

    return message_send_dict


def _internal_prep_message(
    realm: Realm,
    sender: UserProfile,
    addressee: Addressee,
    content: str,
    *,
    email_gateway: bool = False,
    message_type: int = Message.MessageType.NORMAL,
    mention_backend: MentionBackend | None = None,
    limit_unread_user_ids: set[int] | None = None,
    disable_external_notifications: bool = False,
    forged: bool = False,
    forged_timestamp: float | None = None,
    archived_channel_notice: bool = False,
    acting_user: UserProfile | None = None,
    prefetched_direct_message_data: PrefetchedDirectMessageData | None = None,
) -> SendMessageRequest | None:
    """
    Create a message object and checks it, but doesn't send it or save it to the database.
    The internal function that calls this can therefore batch send a bunch of created
    messages together as one database query.
    Call do_send_messages with a list of the return values of this method.
    """
    # If we have a stream name, and the stream doesn't exist, we
    # create it here (though this code path should probably be removed
    # eventually, moving that responsibility to the caller).  If
    # addressee.stream_name() is None (i.e. we're sending to a stream
    # by ID), we skip this, as the stream object must already exist.
    if addressee.is_stream():
        stream_name = addressee.stream_name()
        if stream_name is not None:
            ensure_stream(realm, stream_name, acting_user=sender)

    try:
        return check_message(
            sender,
            get_client("Internal"),
            addressee,
            content,
            realm=realm,
            email_gateway=email_gateway,
            message_type=message_type,
            mention_backend=mention_backend,
            limit_unread_user_ids=limit_unread_user_ids,
            disable_external_notifications=disable_external_notifications,
            forged=forged,
            forged_timestamp=forged_timestamp,
            archived_channel_notice=archived_channel_notice,
            acting_user=acting_user,
            prefetched_direct_message_data=prefetched_direct_message_data,
        )
    except JsonableError as e:
        logging.exception(
            "Error queueing internal message by %s: %s",
            sender.delivery_email,
            e.msg,
            stack_info=True,
        )

    return None


def internal_prep_stream_message(
    sender: UserProfile,
    stream: Stream,
    topic_name: str,
    content: str,
    *,
    email_gateway: bool = False,
    message_type: int = Message.MessageType.NORMAL,
    mention_backend: MentionBackend | None = None,
    limit_unread_user_ids: set[int] | None = None,
    forged: bool = False,
    forged_timestamp: float | None = None,
    archived_channel_notice: bool = False,
    acting_user: UserProfile | None = None,
) -> SendMessageRequest | None:
    """
    See _internal_prep_message for details of how this works.
    """
    realm = stream.realm
    addressee = Addressee.for_stream(stream, topic_name)

    return _internal_prep_message(
        realm=realm,
        sender=sender,
        addressee=addressee,
        content=content,
        email_gateway=email_gateway,
        message_type=message_type,
        mention_backend=mention_backend,
        limit_unread_user_ids=limit_unread_user_ids,
        forged=forged,
        forged_timestamp=forged_timestamp,
        archived_channel_notice=archived_channel_notice,
        acting_user=acting_user,
    )


def internal_prep_stream_message_by_name(
    realm: Realm,
    sender: UserProfile,
    stream_name: str,
    topic_name: str,
    content: str,
) -> SendMessageRequest | None:
    """
    See _internal_prep_message for details of how this works.
    """
    addressee = Addressee.for_stream_name(stream_name, topic_name)

    return _internal_prep_message(
        realm=realm,
        sender=sender,
        addressee=addressee,
        content=content,
    )


def internal_prep_private_message(
    sender: UserProfile,
    recipient_user: UserProfile,
    content: str,
    *,
    mention_backend: MentionBackend | None = None,
    disable_external_notifications: bool = False,
    acting_user: UserProfile | None = None,
    prefetched_direct_message_data: PrefetchedDirectMessageData | None = None,
) -> SendMessageRequest | None:
    """
    See _internal_prep_message for details of how this works.
    """
    addressee = Addressee.for_user_profile(recipient_user)
    if not is_cross_realm_bot_email(recipient_user.delivery_email):
        realm = recipient_user.realm
    else:
        realm = sender.realm

    return _internal_prep_message(
        realm=realm,
        sender=sender,
        addressee=addressee,
        content=content,
        mention_backend=mention_backend,
        disable_external_notifications=disable_external_notifications,
        acting_user=acting_user,
        prefetched_direct_message_data=prefetched_direct_message_data,
    )


def internal_prep_private_messages(
    realm: Realm,
    sender: UserProfile,
    recipient_users_and_contents: Sequence[tuple[UserProfile, str]],
    *,
    acting_user: UserProfile | None = None,
) -> list[SendMessageRequest | None]:
    """
    Prepares direct messages from one sender to several users in the
    given realm, such as Notification Bot's messages to the users
    affected by an action. The sender must be allowed to send direct
    messages to each of them.
    See _internal_prep_message for details of how this works.
    """
    mention_backend = MentionBackend(realm.id)

    # Messages about a user's action usually mention that user, so we
    # fetch their row along with those of the messages' users.
    user_ids = {sender.id} | {
        recipient_user.id for recipient_user, content in recipient_users_and_contents
    }
    if acting_user is not None:
        user_ids.add(acting_user.id)
    active_user_rows = {row["id"]: row for row in get_active_user_rows(user_ids)}

    prefetched_direct_message_data = PrefetchedDirectMessageData(
        # Deactivated users can't receive these messages, so we don't
        # create DM groups for them. Mirror dummy users are the
        # exception; their groups are created one at a time.
        direct_message_groups=bulk_get_or_create_direct_message_groups(
            [
                list({sender.id, recipient_user.id})
                for recipient_user, content in recipient_users_and_contents
                if recipient_user.is_active
            ]
        ),
        active_user_rows={user_id: active_user_rows.get(user_id) for user_id in user_ids},
    )
    return [
        internal_prep_private_message(
            sender,
            recipient_user,
            content,
            mention_backend=mention_backend,
            acting_user=acting_user,
            prefetched_direct_message_data=prefetched_direct_message_data,
        )
        for recipient_user, content in recipient_users_and_contents
    ]


def internal_send_private_message(
    sender: UserProfile,
    recipient_user: UserProfile,
    content: str,
    *,
    disable_external_notifications: bool = False,
    acting_user: UserProfile | None = None,
) -> int | None:
    message_request = internal_prep_private_message(
        sender,
        recipient_user,
        content,
        disable_external_notifications=disable_external_notifications,
        acting_user=acting_user,
    )
    if message_request is None:
        return None
    sent_message_result = do_send_messages([message_request])[0]
    return sent_message_result.message_id


def internal_send_stream_message(
    sender: UserProfile,
    stream: Stream,
    topic_name: str,
    content: str,
    *,
    email_gateway: bool = False,
    message_type: int = Message.MessageType.NORMAL,
    mention_backend: MentionBackend | None = None,
    limit_unread_user_ids: set[int] | None = None,
    mark_as_read_for_acting_user: bool = False,
    archived_channel_notice: bool = False,
    acting_user: UserProfile | None = None,
) -> int | None:
    message_request = internal_prep_stream_message(
        sender,
        stream,
        topic_name,
        content,
        email_gateway=email_gateway,
        message_type=message_type,
        mention_backend=mention_backend,
        limit_unread_user_ids=limit_unread_user_ids,
        archived_channel_notice=archived_channel_notice,
        acting_user=acting_user,
    )

    if message_request is None:
        return None

    mark_as_read = []
    if mark_as_read_for_acting_user and acting_user is not None:
        mark_as_read.append(acting_user.id)

    sent_message_result = do_send_messages([message_request], mark_as_read=mark_as_read)[0]
    return sent_message_result.message_id


def internal_send_stream_message_by_name(
    realm: Realm,
    sender: UserProfile,
    stream_name: str,
    topic_name: str,
    content: str,
) -> int | None:
    message_request = internal_prep_stream_message_by_name(
        realm,
        sender,
        stream_name,
        topic_name,
        content,
    )

    if message_request is None:
        return None
    sent_message_result = do_send_messages([message_request])[0]
    return sent_message_result.message_id


def internal_prep_group_direct_message(
    realm: Realm,
    sender: UserProfile,
    content: str,
    *,
    emails: list[str] | None = None,
    recipient_users: list[UserProfile] | None = None,
) -> SendMessageRequest | None:
    if recipient_users is not None:
        addressee = Addressee.for_user_profiles(recipient_users)
    else:
        assert emails is not None
        addressee = Addressee.for_private(emails, realm)

    return _internal_prep_message(
        realm=realm,
        sender=sender,
        addressee=addressee,
        content=content,
    )


def internal_send_group_direct_message(
    realm: Realm,
    sender: UserProfile,
    content: str,
    *,
    emails: list[str] | None = None,
    recipient_users: list[UserProfile] | None = None,
) -> int | None:
    message_request = internal_prep_group_direct_message(
        realm, sender, content, emails=emails, recipient_users=recipient_users
    )

    if message_request is None:
        return None

    sent_message_result = do_send_messages([message_request])[0]
    return sent_message_result.message_id


def maybe_send_channel_events_notice(
    sender: UserProfile,
    stream: Stream,
    content: str,
    *,
    email_gateway: bool = False,
    message_type: int = Message.MessageType.NORMAL,
    limit_unread_user_ids: set[int] | None = None,
    mark_as_read_for_acting_user: bool = False,
    archived_channel_notice: bool = False,
    acting_user: UserProfile | None = None,
) -> int | None:
    if not stream.realm.send_channel_events_messages:
        return None

    return internal_send_stream_message(
        sender,
        stream,
        channel_events_topic_name(stream),
        content,
        email_gateway=email_gateway,
        message_type=message_type,
        limit_unread_user_ids=limit_unread_user_ids,
        mark_as_read_for_acting_user=mark_as_read_for_acting_user,
        archived_channel_notice=archived_channel_notice,
        acting_user=acting_user,
    )


def send_user_profile_update_notification(
    user_profile: UserProfile,
    acting_user: UserProfile | None,
    changes: list[UserProfileChangeDict],
) -> None:
    if not user_profile.is_active:
        return

    if user_profile.is_bot:
        return

    if acting_user is not None and acting_user.id == user_profile.id:
        return

    notification_bot = get_system_bot(settings.NOTIFICATION_BOT, user_profile.realm_id)

    def format_empty_value(value: str) -> str:
        """Return italicized 'None' for empty values, otherwise return the value."""
        if value == "":
            return "*None*"
        return value

    with override_language(user_profile.default_language):
        # We can't name which user made the change, since it was done either on the command line or via an automated job like LDAP synchronization.
        # It's still useful to tell the user about the update.
        if acting_user is None:
            message = _("The following changes have been made to your account.")
        else:
            user_mention = silent_mention_syntax_for_user(acting_user)
            message = _("{user} has made the following changes to your account.").format(
                user=user_mention
            )

        for i, change in enumerate(changes):
            message += _(
                "\n- **Old {field_name}:** {old_value}\n- **New {field_name}:** {new_value}\n"
            ).format(
                field_name=change["field_name"],
                old_value=format_empty_value(change["old_value"]),
                new_value=format_empty_value(change["new_value"]),
            )
            if i < len(changes) - 1:
                message += "____\n\n"

    internal_send_private_message(notification_bot, user_profile, message)
