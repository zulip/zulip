import itertools
from collections import defaultdict
from collections.abc import Callable, Iterable
from collections.abc import Set as AbstractSet
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

from django.conf import settings
from django.db import transaction
from django.db.models import Exists, OuterRef, Q
from django.utils.timezone import now as timezone_now
from django.utils.translation import gettext as _
from django.utils.translation import gettext_lazy
from django.utils.translation import override as override_language
from django_stubs_ext import StrPromise

from zerver.actions.message_delete import do_delete_messages
from zerver.actions.message_flags import do_update_mobile_push_notification
from zerver.actions.message_send import (
    create_user_messages,
    filter_presence_idle_user_ids,
    get_dm_mention_notifiable_user_ids,
    get_recipient_info,
    internal_send_stream_message,
    render_incoming_message,
)
from zerver.actions.uploads import AttachmentChangeResult, check_attachment_reference_change
from zerver.actions.user_topics import bulk_do_set_user_topic_visibility_policy
from zerver.lib import utils
from zerver.lib.addressee import Addressee
from zerver.lib.cache import (
    cache_delete,
    cache_delete_many,
    cache_get_many,
    preview_url_cache_key,
    to_dict_cache_key_id,
)
from zerver.lib.event_types import TopicLink
from zerver.lib.exceptions import (
    JsonableError,
    MessageMoveError,
    MessagesNotAllowedInEmptyTopicError,
    PreviousMessageContentMismatchedError,
    StreamWildcardMentionNotAllowedError,
    TopicsNotAllowedError,
    TopicWildcardMentionNotAllowedError,
)
from zerver.lib.internal_event_types import InternalDeleteMessageEvent, InternalUpdateMessageEvent
from zerver.lib.markdown import (
    MessageRenderingResult,
    image_preview_enabled,
    topic_links,
    url_embed_preview_enabled,
)
from zerver.lib.markdown import version as markdown_version
from zerver.lib.mention import (
    ChannelTopicInfo,
    MentionBackend,
    MentionData,
    get_mention_backend_with_user,
    silent_mention_syntax_for_user,
)
from zerver.lib.message import (
    access_message,
    bulk_access_stream_messages_query,
    check_user_group_mention_allowed,
    event_recipient_ids_for_action_on_messages,
    get_default_code_block_language,
    normalize_body,
    should_change_visibility_policy,
    stream_wildcard_mention_allowed,
    topic_wildcard_mention_allowed,
    truncate_topic,
)
from zerver.lib.queue import queue_event_on_commit
from zerver.lib.soft_deactivation import get_soft_deactivated_users_missing_message
from zerver.lib.stream_subscription import get_active_subscriptions_for_stream_id
from zerver.lib.stream_topic import StreamTopicTarget
from zerver.lib.streams import (
    access_stream_by_id,
    can_access_stream_history,
    can_edit_topic,
    can_move_messages_out_of_channel,
    can_resolve_topics,
    check_for_can_create_topic_group_violation,
    check_stream_access_based_on_can_send_message_group,
    get_stream_topics_policy,
    notify_stream_is_recently_active_update,
    user_has_content_access,
)
from zerver.lib.string_validation import check_stream_topic
from zerver.lib.thumbnail import manifest_and_get_user_upload_previews, rewrite_thumbnailed_images
from zerver.lib.timestamp import datetime_to_timestamp
from zerver.lib.topic import (
    RESOLVED_TOPIC_PREFIX,
    get_latest_message_for_user_in_topic,
    get_topic_display_name,
    maybe_rename_general_chat_to_empty_topic,
    messages_for_topic,
    participants_for_topic,
    save_message_for_edit_use_case,
    update_edit_history,
    update_messages_for_topic_edit,
)
from zerver.lib.topic_link_util import (
    get_stream_topic_link_syntax,
    topic_link_needs_fallback_markdown_link,
)
from zerver.lib.types import (
    DirectMessageEditRequest,
    EditHistoryEvent,
    PropagateMode,
    StreamMessageEditRequest,
)
from zerver.lib.url_encoding import stream_message_url
from zerver.lib.user_groups import (
    UserGroupMembershipDetails,
    get_user_id_annotated_recursive_membership_groups_for_users,
)
from zerver.lib.user_message import bulk_insert_all_ums, bulk_insert_ums
from zerver.lib.user_topics import get_users_with_user_topic_visibility_policy
from zerver.lib.widget import is_widget_message
from zerver.models import (
    ArchivedAttachment,
    ArchivedMessage,
    Attachment,
    Message,
    Reaction,
    Recipient,
    Stream,
    SubMessage,
    Subscription,
    UserMessage,
    UserProfile,
    UserTopic,
)
from zerver.models.groups import get_realm_system_groups_name_dict
from zerver.models.streams import StreamTopicsPolicyEnum
from zerver.models.users import ResolvedTopicNoticeAutoReadPolicyEnum, get_system_bot
from zerver.tornado.django_api import send_event_on_commit


@dataclass
class UpdateMessageResult:
    changed_message_count: int
    detached_uploads: list[dict[str, Any]]


# Allow a small server-side buffer for borderline edits, since the web app
# already lets users keep editing near the deadline via
# `min_seconds_to_edit + seconds_left_buffer` in `message_edit.ts`.
MESSAGE_EDIT_TIME_LIMIT_BUFFER_SECONDS = 20


def subscriber_info(user_id: int) -> dict[str, Any]:
    return {"id": user_id, "flags": ["read"]}


def validate_message_edit_payload(
    message: Message,
    stream_id: int | None,
    topic_name: str | None,
    propagate_mode: PropagateMode | None,
    content: str | None,
    prev_content_sha256: str | None,
) -> None:
    """
    Validates that a message edit request is well-formed. Does not handle permissions.
    """
    if topic_name is None and content is None and stream_id is None:
        raise JsonableError(_("Nothing to change"))

    if not message.is_channel_message:
        if stream_id is not None:
            raise JsonableError(_("Direct messages cannot be moved to channels."))
        if topic_name is not None:
            raise JsonableError(_("Direct messages cannot have topics."))

    if propagate_mode != "change_one" and topic_name is None and stream_id is None:
        raise JsonableError(_("Invalid propagate_mode without topic or channel edit"))

    if topic_name in {
        RESOLVED_TOPIC_PREFIX.strip(),
        f"{RESOLVED_TOPIC_PREFIX}{Message.EMPTY_TOPIC_FALLBACK_NAME}",
    }:
        raise JsonableError(_("General chat cannot be marked as resolved"))

    if topic_name is not None:
        check_stream_topic(topic_name)

    if stream_id is not None and content is not None:
        raise JsonableError(_("Cannot change message content while changing channel"))

    # Right now, we prevent users from editing widgets.
    if content is not None and is_widget_message(message):
        raise JsonableError(_("Widgets cannot be edited."))

    # We don't restrict this check to requests to edit content, to
    # give the parameter a pure meaning. But clients sending this for
    # topic moves are likely doing so in error.
    if prev_content_sha256 is not None and prev_content_sha256 != utils.sha256_hash(
        message.content
    ):
        raise PreviousMessageContentMismatchedError


def validate_user_can_edit_message(
    user_profile: UserProfile, message: Message, edit_limit_buffer: int
) -> None:
    """
    Checks if the user has the permission to edit the message.
    """
    if not user_profile.realm.allow_message_editing:
        raise JsonableError(_("Your organization has turned off message editing"))

    # You cannot edit the content of message sent by someone else.
    if message.sender_id != user_profile.id:
        raise JsonableError(_("You don't have permission to edit this message"))

    if user_profile.realm.message_content_edit_limit_seconds is not None:
        deadline_seconds = user_profile.realm.message_content_edit_limit_seconds + edit_limit_buffer
        if (timezone_now() - message.date_sent) > timedelta(seconds=deadline_seconds):
            raise JsonableError(_("The time limit for editing this message has passed"))


def get_unread_user_ids_for_resolved_topic_notifications(
    stream: Stream,
    topic_name: str,
    users_following_topic: set[UserProfile] | None,
) -> set[int]:
    unread_user_ids: set[int] = set()

    all_stream_user_profiles = UserProfile.objects.filter(
        id__in=get_active_subscriptions_for_stream_id(
            stream.id, include_deactivated_users=False
        ).values_list("user_profile_id", flat=True),
        is_bot=False,
    )

    user_ids_following_topic: set[int] = set()
    if users_following_topic is not None:
        user_ids_following_topic = {user.id for user in users_following_topic}
    else:
        user_ids_following_topic = set(
            UserTopic.objects.filter(
                stream=stream,
                topic_name__iexact=topic_name,
                visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
            ).values_list("user_profile_id", flat=True)
        )

    for user_profile in all_stream_user_profiles:
        if (
            user_profile.resolved_topic_notice_auto_read_policy
            == ResolvedTopicNoticeAutoReadPolicyEnum.never.value
        ):
            unread_user_ids.add(user_profile.id)
        elif (
            user_profile.resolved_topic_notice_auto_read_policy
            == ResolvedTopicNoticeAutoReadPolicyEnum.except_followed.value
            and user_profile.id in user_ids_following_topic
        ):
            unread_user_ids.add(user_profile.id)

    return unread_user_ids


def maybe_send_resolve_topic_notifications(
    *,
    user_profile: UserProfile,
    message_edit_request: StreamMessageEditRequest,
    users_following_topic: set[UserProfile] | None,
) -> tuple[int | None, bool]:
    """Returns resolved_topic_message_id if resolve topic notifications were in fact sent."""
    # Note that topics will have already been stripped in check_update_message.
    topic_resolved = message_edit_request.topic_resolved
    topic_unresolved = message_edit_request.topic_unresolved
    if not topic_resolved and not topic_unresolved:
        # If there's some other weird topic that does not toggle the
        # state of "topic starts with RESOLVED_TOPIC_PREFIX", we do
        # nothing. Any other logic could result in cases where we send
        # these notifications in a non-alternating fashion.
        #
        # Note that it is still possible for an individual topic to
        # have multiple "This topic was marked as resolved"
        # notifications in a row: one can send new messages to the
        # pre-resolve topic and then resolve the topic created that
        # way to get multiple in the resolved topic. And then an
        # administrator can delete the messages in between. We consider this
        # to be a fundamental risk of irresponsible message deletion,
        # not a bug with the "resolve topics" feature.
        return None, False

    stream = message_edit_request.orig_stream
    # Sometimes a user might accidentally resolve a topic, and then
    # have to undo the action. We don't want to spam "resolved",
    # "unresolved" messages one after another in such a situation.
    # For that reason, we apply a short grace period during which
    # such an undo action will just delete the previous notification
    # message instead.
    if maybe_delete_previous_resolve_topic_notification(
        user_profile, stream, message_edit_request.target_topic_name
    ):
        return None, True

    # Compute the users for whom this message should be marked as unread
    # based on the `resolved_topic_notice_auto_read_policy` user setting.
    topic_name = message_edit_request.target_topic_name
    unread_user_ids = get_unread_user_ids_for_resolved_topic_notifications(
        stream=stream,
        topic_name=topic_name,
        users_following_topic=users_following_topic,
    )

    sender = get_system_bot(settings.NOTIFICATION_BOT, user_profile.realm_id)
    user_mention = silent_mention_syntax_for_user(user_profile)
    with override_language(stream.realm.default_language):
        if topic_resolved:
            notification_string = _("{user} has marked this topic as resolved.")
        elif topic_unresolved:
            notification_string = _("{user} has marked this topic as unresolved.")

        resolved_topic_message_id = internal_send_stream_message(
            sender,
            stream,
            topic_name,
            notification_string.format(
                user=user_mention,
            ),
            message_type=Message.MessageType.RESOLVE_TOPIC_NOTIFICATION,
            mention_backend=get_mention_backend_with_user(user_profile, sender),
            limit_unread_user_ids=unread_user_ids,
            mark_as_read_for_acting_user=True,
            acting_user=user_profile,
        )

    return resolved_topic_message_id, False


def maybe_delete_previous_resolve_topic_notification(
    user_profile: UserProfile, stream: Stream, topic: str
) -> bool:
    assert stream.recipient_id is not None
    last_message = messages_for_topic(stream.realm_id, stream.recipient_id, topic).last()

    if last_message is None:
        return False

    if last_message.type != Message.MessageType.RESOLVE_TOPIC_NOTIFICATION:
        return False

    current_time = timezone_now()
    time_difference = (current_time - last_message.date_sent).total_seconds()

    if time_difference > settings.RESOLVE_TOPIC_UNDO_GRACE_PERIOD_SECONDS:
        return False

    do_delete_messages(stream.realm, [last_message], acting_user=user_profile)
    return True


def get_topic_link_syntax_for_move_notification(
    stream: Stream, topic_name: str, user_profile: UserProfile, mention_backend: MentionBackend
) -> str:
    # The #**channel>topic** syntax gets its `with` operand from
    # mention_backend when it is rendered, so we only find one here
    # when that syntax can't be used.
    with_message_id = None
    if topic_link_needs_fallback_markdown_link(stream.name, topic_name):
        channel_topic = ChannelTopicInfo(stream.name, topic_name)
        if channel_topic in mention_backend.topic_cache:
            with_message_id = mention_backend.topic_cache[channel_topic]
        else:
            assert stream.recipient_id is not None
            with_message_id = get_latest_message_for_user_in_topic(
                stream.realm_id,
                user_profile,
                stream.recipient_id,
                topic_name,
                stream.is_history_public_to_subscribers(),
                acting_user_has_channel_content_access=True,
            )
    return get_stream_topic_link_syntax(
        stream.id, stream.name, topic_name, with_message_id=with_message_id
    )


def send_message_moved_breadcrumbs(
    target_message: Message,
    user_profile: UserProfile,
    message_edit_request: StreamMessageEditRequest,
    old_thread_notification_string: StrPromise | None,
    new_thread_notification_string: StrPromise | None,
    changed_messages_count: int,
    moved_all_visible_messages: bool,
) -> None:
    # Since moving content between streams is highly disruptive,
    # it's worth adding a couple tombstone messages showing what
    # happened.
    old_stream = message_edit_request.orig_stream
    sender = get_system_bot(settings.NOTIFICATION_BOT, old_stream.realm_id)

    user_mention = silent_mention_syntax_for_user(user_profile)
    old_topic_name = message_edit_request.orig_topic_name
    new_stream = message_edit_request.target_stream
    new_topic_name = message_edit_request.target_topic_name
    message = {
        "id": target_message.id,
        "stream_id": new_stream.id,
        "display_recipient": new_stream.name,
        "topic": new_topic_name,
    }
    moved_message_link = stream_message_url(target_message.realm, message)
    # Both notifications have the same sender and acting user, so
    # they can share MentionBackend's caches.
    mention_backend = get_mention_backend_with_user(user_profile, sender)

    if new_thread_notification_string is not None:
        # If the move took every message the acting user can access out
        # of the original topic, links to it have no `with` operand until
        # the notification to it is sent. Topics are matched with the
        # database's UPPER(), so a rename such as "ς" to "σ", which
        # differs under lower() and so sends notifications, leaves the
        # moved messages in the original topic.
        if moved_all_visible_messages and (
            message_edit_request.is_stream_edited
            or new_topic_name.upper() != old_topic_name.upper()
        ):
            mention_backend.add_topic_to_cache(old_stream.name, old_topic_name, None)
        old_topic_link = get_topic_link_syntax_for_move_notification(
            old_stream, old_topic_name, user_profile, mention_backend
        )
        with override_language(new_stream.realm.default_language):
            new_thread_notification_id = internal_send_stream_message(
                sender,
                new_stream,
                new_topic_name,
                new_thread_notification_string.format(
                    message_link=moved_message_link,
                    old_location=old_topic_link,
                    user=user_mention,
                    changed_messages_count=changed_messages_count,
                ),
                mention_backend=mention_backend,
                mark_as_read_for_acting_user=True,
                acting_user=user_profile,
            )
        # The notification is now the latest message in the new topic, unless
        # sending it put it in a different topic: sending a message to
        # "(no topic)" uses the empty topic, while moving messages there
        # doesn't. In channels with protected history, the acting user may
        # not have received the notification, as when they can access the
        # channel without being subscribed to it.
        if (
            new_thread_notification_id is not None
            and Addressee.for_stream(new_stream, new_topic_name).topic_name() == new_topic_name
            and new_stream.is_history_public_to_subscribers()
        ):
            mention_backend.add_topic_to_cache(
                new_stream.name, new_topic_name, new_thread_notification_id
            )

    if old_thread_notification_string is not None:
        new_topic_link = get_topic_link_syntax_for_move_notification(
            new_stream, new_topic_name, user_profile, mention_backend
        )
        with override_language(old_stream.realm.default_language):
            # Send a notification to the old stream that the topic was moved.
            internal_send_stream_message(
                sender,
                old_stream,
                old_topic_name,
                old_thread_notification_string.format(
                    user=user_mention,
                    new_location=new_topic_link,
                    changed_messages_count=changed_messages_count,
                ),
                mention_backend=mention_backend,
                mark_as_read_for_acting_user=True,
                acting_user=user_profile,
            )


def get_mentions_for_message_updates(message: Message) -> set[int]:
    # We exclude UserMessage.flags.historical rows since those
    # users did not receive the message originally, and thus
    # probably are not relevant for reprocessed alert_words,
    # mentions and similar rendering features.  This may be a
    # decision we change in the future.
    mentioned_user_ids = set(
        UserMessage.objects.filter(
            message=message.id,
            flags=~UserMessage.flags.historical,
        )
        .filter(
            Q(
                flags__andnz=UserMessage.flags.mentioned
                | UserMessage.flags.stream_wildcard_mentioned
                | UserMessage.flags.topic_wildcard_mentioned
                | UserMessage.flags.group_mentioned
            )
        )
        .values_list("user_profile_id", flat=True)
    )
    if not mentioned_user_ids:
        return set()

    user_ids_having_message_access = event_recipient_ids_for_action_on_messages(
        [message.id], message.is_channel_message, exclude_long_term_idle_users=False
    )

    return mentioned_user_ids & user_ids_having_message_access


def update_user_message_flags(
    rendering_result: MessageRenderingResult,
    ums: Iterable[UserMessage],
    topic_participant_user_ids: AbstractSet[int] = set(),
) -> None:
    mentioned_ids = rendering_result.mentions_user_ids
    ids_with_alert_words = rendering_result.user_ids_with_alert_words
    stream_wildcard_mentioned = rendering_result.mentions_stream_wildcard
    changed_ums: set[UserMessage] = set()

    def update_flag(um: UserMessage, should_set: bool, flag: int) -> None:
        if should_set:
            if not (um.flags & flag):
                um.flags |= flag
                changed_ums.add(um)
        else:
            if um.flags & flag:
                um.flags &= ~flag
                changed_ums.add(um)

    for um in ums:
        has_alert_word = um.user_profile_id in ids_with_alert_words
        update_flag(um, has_alert_word, UserMessage.flags.has_alert_word)

        mentioned = um.user_profile_id in mentioned_ids
        update_flag(um, mentioned, UserMessage.flags.mentioned)

        update_flag(um, stream_wildcard_mentioned, UserMessage.flags.stream_wildcard_mentioned)

        topic_wildcard_mentioned = um.user_profile_id in topic_participant_user_ids
        update_flag(um, topic_wildcard_mentioned, UserMessage.flags.topic_wildcard_mentioned)

    for um in changed_ums:
        um.save(update_fields=["flags"])


def do_update_embedded_data(
    user_profile: UserProfile,
    message: Message,
    rendered_content: str | MessageRenderingResult,
    mention_data: MentionData | None = None,
) -> None:
    ums = UserMessage.objects.filter(message=message.id)
    update_fields = ["rendered_content"]
    if isinstance(rendered_content, MessageRenderingResult):
        assert mention_data is not None
        for group_id in rendered_content.mentions_user_group_ids:
            members = mention_data.get_group_members(group_id)
            rendered_content.mentions_user_ids.update(members)

        topic_participant_user_ids: set[int] = set()
        if rendered_content.mentions_topic_wildcard and message.is_channel_message:
            topic_participant_user_ids = participants_for_topic(
                message.realm_id, message.recipient_id, message.topic_name()
            )
        update_user_message_flags(rendered_content, ums, topic_participant_user_ids)
        message.rendered_content = rendered_content.rendered_content
        message.rendered_content_version = markdown_version
        update_fields.append("rendered_content_version")
    else:
        message.rendered_content = rendered_content
    message.save(update_fields=update_fields)

    event = InternalUpdateMessageEvent(
        user_id=None,
        edit_timestamp=datetime_to_timestamp(timezone_now()),
        message_id=message.id,
        message_ids=[message.id],
        content=message.content,
        rendered_content=message.rendered_content,
        rendering_only=True,
    )

    users_to_notify = event_recipient_ids_for_action_on_messages(
        [message.id], message.is_channel_message
    )
    filtered_ums = [um for um in ums if um.user_profile_id in users_to_notify]

    def user_info(um: UserMessage) -> dict[str, Any]:
        return {
            "id": um.user_profile_id,
            "flags": um.flags_list(),
        }

    send_event_on_commit(user_profile.realm, event, list(map(user_info, filtered_ums)))


def get_visibility_policy_after_merge(
    orig_topic_visibility_policy: int, target_topic_visibility_policy: int
) -> int:
    # This function determines the final visibility_policy after the merge
    # operation, based on the visibility policies of the original and target
    # topics.
    #
    # The algorithm to decide is based on:
    # Whichever of the two policies is most visible is what we keep.
    # The general motivation is to err on the side of showing messages
    # rather than hiding them.
    visibility_policies = {orig_topic_visibility_policy, target_topic_visibility_policy}

    if UserTopic.VisibilityPolicy.FOLLOWED in visibility_policies:
        return UserTopic.VisibilityPolicy.FOLLOWED

    if UserTopic.VisibilityPolicy.UNMUTED in visibility_policies:
        return UserTopic.VisibilityPolicy.UNMUTED

    if UserTopic.VisibilityPolicy.INHERIT in visibility_policies:
        return UserTopic.VisibilityPolicy.INHERIT

    return UserTopic.VisibilityPolicy.MUTED


def update_message_content(
    user_profile: UserProfile,
    target_message: Message,
    content: str,
    rendering_result: MessageRenderingResult,
    prior_mention_user_ids: set[int],
    mention_data: MentionData,
    event: InternalUpdateMessageEvent,
    edit_history_event: EditHistoryEvent,
    stream_topic: StreamTopicTarget | None,
) -> None:
    realm = user_profile.realm

    ums = UserMessage.objects.filter(message=target_message.id)

    # add data from group mentions to mentions_user_ids.
    for group_id in rendering_result.mentions_user_group_ids:
        members = mention_data.get_group_members(group_id)
        rendering_result.mentions_user_ids.update(members)

    # One could imagine checking realm.message_edit_history_visibility_policy here and
    # modifying the events based on that setting, but doing so
    # doesn't really make sense.  We need to send the edit event
    # to clients regardless, and a client already had access to
    # the original/pre-edit content of the message anyway.  That
    # setting must be enforced on the client side, and making a
    # change here simply complicates the logic for clients parsing
    # edit history events.
    edit_history_event["prev_content"] = target_message.content
    edit_history_event["prev_rendered_content"] = target_message.rendered_content
    edit_history_event["prev_rendered_content_version"] = target_message.rendered_content_version

    event.orig_content = target_message.content
    event.orig_rendered_content = target_message.rendered_content
    event.content = content
    event.rendered_content = rendering_result.rendered_content
    event.is_me_message = Message.is_status_message(content, rendering_result.rendered_content)

    target_message.content = content
    target_message.rendered_content = rendering_result.rendered_content
    target_message.rendered_content_version = markdown_version
    # An edit that takes a link out of the message leaves no preview to keep
    # removed, so writing that link again shows its preview once more.
    target_message.removed_preview_urls = [
        url
        for url in target_message.removed_preview_urls
        if url in rendering_result.retained_removed_preview_urls
    ]

    info = get_recipient_info(
        realm_id=realm.id,
        recipient=target_message.recipient,
        sender_id=target_message.sender_id,
        stream_topic=stream_topic,
        possibly_mentioned_user_ids=mention_data.get_user_ids(),
        possibly_mentioned_user_group_member_ids=mention_data.get_group_member_ids(),
        possible_topic_wildcard_mention=mention_data.message_has_topic_wildcards(),
        possible_stream_wildcard_mention=mention_data.message_has_stream_wildcards(),
    )

    dm_mention_notifiable_user_ids = get_dm_mention_notifiable_user_ids(
        info, target_message, rendering_result
    )
    event.online_push_user_ids = list(info.online_push_user_ids)
    event.dm_mention_push_disabled_user_ids = list(
        info.dm_mention_push_disabled_user_ids & dm_mention_notifiable_user_ids
    )
    event.dm_mention_email_disabled_user_ids = list(
        info.dm_mention_email_disabled_user_ids & dm_mention_notifiable_user_ids
    )
    event.stream_push_user_ids = list(info.stream_push_user_ids)
    event.stream_email_user_ids = list(info.stream_email_user_ids)
    event.followed_topic_push_user_ids = list(info.followed_topic_push_user_ids)
    event.followed_topic_email_user_ids = list(info.followed_topic_email_user_ids)
    event.muted_sender_user_ids = list(info.muted_sender_user_ids)
    event.prior_mention_user_ids = list(prior_mention_user_ids)
    event.presence_idle_user_ids = filter_presence_idle_user_ids(info.active_user_ids)
    event.all_bot_user_ids = list(info.all_bot_user_ids)
    event.push_device_registered_user_ids = list(info.push_device_registered_user_ids)
    if rendering_result.mentions_stream_wildcard:
        event.stream_wildcard_mention_user_ids = list(info.stream_wildcard_mention_user_ids)
        event.stream_wildcard_mention_in_followed_topic_user_ids = list(
            info.stream_wildcard_mention_in_followed_topic_user_ids
        )
    else:
        event.stream_wildcard_mention_user_ids = []
        event.stream_wildcard_mention_in_followed_topic_user_ids = []

    if rendering_result.mentions_topic_wildcard:
        event.topic_wildcard_mention_user_ids = list(info.topic_wildcard_mention_user_ids)
        event.topic_wildcard_mention_in_followed_topic_user_ids = list(
            info.topic_wildcard_mention_in_followed_topic_user_ids
        )
        topic_participant_user_ids = info.topic_participant_user_ids
    else:
        event.topic_wildcard_mention_user_ids = []
        event.topic_wildcard_mention_in_followed_topic_user_ids = []
        topic_participant_user_ids = set()

    # Soft-deactivated subscribers often don't have a UserMessage row
    # for a channel message. Create one for those whom the edited
    # message mentions or otherwise flags, as sending it would have.
    if target_message.is_channel_message:
        user_ids_without_usermessage = info.long_term_idle_user_ids - {
            um.user_profile_id for um in ums
        }
        user_messages = create_user_messages(
            message=target_message,
            rendering_result=rendering_result,
            um_eligible_user_ids=user_ids_without_usermessage,
            long_term_idle_user_ids=user_ids_without_usermessage,
            # Edits don't send channel or followed topic notifications.
            stream_push_user_ids=set(),
            stream_email_user_ids=set(),
            mentioned_user_ids=rendering_result.mentions_user_ids,
            followed_topic_push_user_ids=set(),
            followed_topic_email_user_ids=set(),
            mark_as_read_user_ids=info.muted_sender_user_ids,
            limit_unread_user_ids=None,
            topic_participant_user_ids=topic_participant_user_ids,
        )
        if user_messages:
            # Current subscribers may have subscribed after the message
            # was sent, and so must not get a row for it.
            user_ids_missing_message = get_soft_deactivated_users_missing_message(
                target_message, {um.user_profile_id for um in user_messages}
            )
            bulk_insert_ums(
                [um for um in user_messages if um.user_profile_id in user_ids_missing_message]
            )

    update_user_message_flags(rendering_result, ums, topic_participant_user_ids)

    wildcard_mention_user_ids = set(
        event.stream_wildcard_mention_user_ids
        + event.stream_wildcard_mention_in_followed_topic_user_ids
        + event.topic_wildcard_mention_user_ids
        + event.topic_wildcard_mention_in_followed_topic_user_ids
    )
    do_update_mobile_push_notification(
        target_message,
        prior_mention_user_ids,
        rendering_result.mentions_user_ids,
        wildcard_mention_user_ids,
        info.stream_push_user_ids,
        info.followed_topic_push_user_ids,
    )


def update_user_topic_visibility_policies_on_move(
    is_stream_edited: bool,
    stream_being_edited: Stream,
    orig_topic_name: str,
    target_stream: Stream,
    target_topic_name: str,
    target_topic_has_messages: bool,
    remove_orig_topic_visibility_policy: bool,
    filter_to_user_ids: set[int] | None = None,
) -> dict[UserProfile, int]:
    stream_inaccessible_to_user_profiles: list[UserProfile] = []
    orig_topic_user_profile_to_visibility_policy: dict[UserProfile, int] = {}
    target_topic_user_profile_to_visibility_policy: dict[UserProfile, int] = {}

    orig_topic_user_topics_query = get_users_with_user_topic_visibility_policy(
        stream_being_edited.id, orig_topic_name
    )
    target_topic_user_topics_query = get_users_with_user_topic_visibility_policy(
        target_stream.id, target_topic_name
    )
    if filter_to_user_ids is not None:
        orig_topic_user_topics_query = orig_topic_user_topics_query.filter(
            user_profile_id__in=filter_to_user_ids
        )
        target_topic_user_topics_query = target_topic_user_topics_query.filter(
            user_profile_id__in=filter_to_user_ids
        )

    # We annotate whether each user is subscribed to the target
    # channel, so user_has_content_access below needs no extra
    # per-user or subscriber query.
    assert target_stream.recipient_id is not None
    orig_topic_user_topics = list(
        orig_topic_user_topics_query.annotate(
            is_target_stream_subscriber=Exists(
                Subscription.objects.filter(
                    recipient_id=target_stream.recipient_id,
                    user_profile_id=OuterRef("user_profile_id"),
                    active=True,
                )
            )
        )
    )

    recursive_group_ids_by_user: dict[int, set[int]] = {}
    if is_stream_edited and not target_stream.is_public():
        # Do not compute group memberships for public streams as it
        # is required only to check content access to private streams.
        for group in get_user_id_annotated_recursive_membership_groups_for_users(
            [user_topic.user_profile_id for user_topic in orig_topic_user_topics]
        ):
            recursive_group_ids_by_user.setdefault(group.user_id, set()).add(group.id)  # type: ignore[attr-defined]  # user_id is an annotated field.

    for orig_user_topic in orig_topic_user_topics:
        user_profile = orig_user_topic.user_profile
        if is_stream_edited and not user_has_content_access(
            user_profile,
            target_stream,
            UserGroupMembershipDetails(
                user_recursive_group_ids=recursive_group_ids_by_user.get(user_profile.id, set())
            ),
            is_subscribed=orig_user_topic.is_target_stream_subscriber,
        ):
            # A topic visibility policy is migrated to the target channel
            # only for users who have content access to it. Users without
            # content access have their policy removed instead, so we never
            # leave a UserTopic row referencing a channel they cannot access.
            stream_inaccessible_to_user_profiles.append(user_profile)
        else:
            orig_topic_user_profile_to_visibility_policy[user_profile] = (
                orig_user_topic.visibility_policy
            )

    for user_topic in target_topic_user_topics_query:
        target_topic_user_profile_to_visibility_policy[user_topic.user_profile] = (
            user_topic.visibility_policy
        )

    # User profiles having any of the visibility policies set for either the original or target topic.
    user_profiles_having_visibility_policy: set[UserProfile] = set(
        itertools.chain(
            orig_topic_user_profile_to_visibility_policy.keys(),
            target_topic_user_profile_to_visibility_policy.keys(),
        )
    )

    user_profiles_for_visibility_policy_pair: dict[tuple[int, int], list[UserProfile]] = (
        defaultdict(list)
    )
    for user_profile_with_policy in user_profiles_having_visibility_policy:
        if user_profile_with_policy not in target_topic_user_profile_to_visibility_policy:
            target_topic_user_profile_to_visibility_policy[user_profile_with_policy] = (
                UserTopic.VisibilityPolicy.INHERIT
            )
        elif user_profile_with_policy not in orig_topic_user_profile_to_visibility_policy:
            orig_topic_user_profile_to_visibility_policy[user_profile_with_policy] = (
                UserTopic.VisibilityPolicy.INHERIT
            )

        orig_topic_visibility_policy = orig_topic_user_profile_to_visibility_policy[
            user_profile_with_policy
        ]
        target_topic_visibility_policy = target_topic_user_profile_to_visibility_policy[
            user_profile_with_policy
        ]
        user_profiles_for_visibility_policy_pair[
            (orig_topic_visibility_policy, target_topic_visibility_policy)
        ].append(user_profile_with_policy)

    if remove_orig_topic_visibility_policy:
        # If the messages are being moved to a stream the user
        # cannot access, then we treat this as the
        # messages/topic being deleted for this user. This is
        # important for security reasons; we don't want to
        # give users a UserTopic row in a stream they cannot
        # access. Remove the user topic rows for such users.
        bulk_do_set_user_topic_visibility_policy(
            stream_inaccessible_to_user_profiles,
            stream_being_edited,
            orig_topic_name,
            visibility_policy=UserTopic.VisibilityPolicy.INHERIT,
        )

    # A case-only rename within the same channel resolves to the
    # same UserTopic rows for both the original and target topic,
    # since topic matching is case-insensitive.
    topics_share_user_topic_rows = (
        stream_being_edited.id == target_stream.id
        and orig_topic_name.lower() == target_topic_name.lower()
    )

    # If the messages are being moved to a stream the user _can_
    # access, we move the user topic records, by removing the old
    # topic visibility_policy and creating a new one.
    #
    # Algorithm used for the 'merge userTopic states' case:
    # Using the 'user_profiles_for_visibility_policy_pair' dictionary,
    # we have 'orig_topic_visibility_policy', 'target_topic_visibility_policy',
    # and a list of 'user_profiles' having the mentioned visibility policies.
    #
    # For every 'orig_topic_visibility_policy and target_topic_visibility_policy' pair,
    # we determine the final visibility_policy that should be after the merge.
    # Update the visibility_policy for the concerned set of user_profiles.
    for (
        visibility_policy_pair,
        user_profiles,
    ) in user_profiles_for_visibility_policy_pair.items():
        orig_topic_visibility_policy, target_topic_visibility_policy = visibility_policy_pair

        if (
            remove_orig_topic_visibility_policy
            and orig_topic_visibility_policy != UserTopic.VisibilityPolicy.INHERIT
        ):
            bulk_do_set_user_topic_visibility_policy(
                user_profiles,
                stream_being_edited,
                orig_topic_name,
                visibility_policy=UserTopic.VisibilityPolicy.INHERIT,
                # bulk_do_set_user_topic_visibility_policy with visibility_policy
                # set to 'new_visibility_policy' will send an updated muted topic
                # event, which contains the full set of muted
                # topics, just after this.
                skip_muted_topics_event=True,
            )

        new_visibility_policy = orig_topic_visibility_policy

        if target_topic_has_messages:
            # Here, we handle the complex case when target_topic already has
            # some messages. We determine the resultant visibility_policy
            # based on the visibility_policy of the orig_topic + target_topic.
            # Finally, bulk_update the user_topic rows with the new visibility_policy.
            new_visibility_policy = get_visibility_policy_after_merge(
                orig_topic_visibility_policy, target_topic_visibility_policy
            )
            if (
                new_visibility_policy == target_topic_visibility_policy
                # If topics share the UserTopic rows, we need to
                # recreate because we deleted the rows above.
                and not topics_share_user_topic_rows
            ):
                continue
            bulk_do_set_user_topic_visibility_policy(
                user_profiles,
                target_stream,
                target_topic_name,
                visibility_policy=new_visibility_policy,
            )
        else:
            # This corresponds to the case when messages are moved
            # to a stream-topic pair that didn't exist. There can
            # still be UserTopic rows for the stream-topic pair
            # that didn't exist if the messages in that topic had
            # been deleted.
            if new_visibility_policy == target_topic_visibility_policy:
                # This avoids unnecessary db operations and INFO logs.
                continue
            bulk_do_set_user_topic_visibility_policy(
                user_profiles,
                target_stream,
                target_topic_name,
                visibility_policy=new_visibility_policy,
            )

    return orig_topic_user_profile_to_visibility_policy


def get_participant_user_ids_in_moved_messages(
    moved_message_ids: list[int],
) -> set[int]:
    user_ids = set(
        Message.objects.filter(id__in=moved_message_ids).values_list("sender_id", flat=True)
    )

    user_ids.update(
        UserMessage.objects.filter(
            message_id__in=moved_message_ids,
            flags=~UserMessage.flags.historical,
        )
        .filter(Q(flags__andnz=UserMessage.flags.mentioned))
        .values_list("user_profile_id", flat=True)
    )

    user_ids.update(
        Reaction.objects.filter(message_id__in=moved_message_ids).values_list(
            "user_profile_id", flat=True
        )
    )

    user_ids.update(
        SubMessage.objects.filter(message_id__in=moved_message_ids).values_list(
            "sender_id", flat=True
        )
    )

    return user_ids


def apply_automatic_unmute_follow_topics_policy(
    user_profile: UserProfile,
    target_stream: Stream,
    target_topic_name: str,
) -> None:
    visibility_policy = None
    if (
        user_profile.automatically_follow_topics_policy
        == UserProfile.AUTOMATICALLY_CHANGE_VISIBILITY_POLICY_ON_INITIATION
    ):
        visibility_policy = UserTopic.VisibilityPolicy.FOLLOWED
    elif (
        user_profile.automatically_unmute_topics_in_muted_streams_policy
        == UserProfile.AUTOMATICALLY_CHANGE_VISIBILITY_POLICY_ON_INITIATION
    ):
        subscription = Subscription.objects.filter(
            recipient=target_stream.recipient,
            user_profile=user_profile,
            active=True,
            is_user_active=True,
        ).first()

        if subscription is not None and subscription.is_muted:
            visibility_policy = UserTopic.VisibilityPolicy.UNMUTED

    # These automatic policies may only increase the user's visibility
    # policy for the topic. In particular, the partial-move logic above
    # may already have carried the user's FOLLOWED policy over from the
    # original topic, and we must not downgrade that to UNMUTED.
    if visibility_policy is not None and should_change_visibility_policy(
        visibility_policy,
        user_profile,
        target_stream.id,
        target_topic_name,
    ):
        bulk_do_set_user_topic_visibility_policy(
            [user_profile],
            target_stream,
            target_topic_name,
            visibility_policy=visibility_policy,
        )


# This must be called already in a transaction, with a write lock on
# the target_message.
@transaction.atomic(savepoint=False)
def do_update_message(
    user_profile: UserProfile,
    target_message: Message,
    message_edit_request: StreamMessageEditRequest | DirectMessageEditRequest,
    send_notification_to_old_thread: bool,
    send_notification_to_new_thread: bool,
    rendering_result: MessageRenderingResult | None,
    prior_mention_user_ids: set[int],
    mention_data: MentionData | None = None,
) -> UpdateMessageResult:
    """
    The main function for message editing.  A message edit event can
    modify:
    * the message's content (in which case the caller will have set
      both content and rendered_content in message_edit_request object),
    * the topic, in which case the caller will have set target_topic_name
      field with the new topic name in message_edit_request object
    * or both message's content and the topic
    * or stream and/or topic, in which case the caller will have set
      target_stream and/or target_topic_name to their new values in
      message_edit_request object.

    With topic edits, propagate_mode field in message_edit_request
    determines whether other message also have their topics edited.
    """
    timestamp = timezone_now()
    target_message.last_edit_time = timestamp

    event = InternalUpdateMessageEvent(
        user_id=user_profile.id,
        edit_timestamp=datetime_to_timestamp(timestamp),
        message_id=target_message.id,
        rendering_only=False,
    )

    edit_history_event: EditHistoryEvent = {
        "user_id": user_profile.id,
        "timestamp": event.edit_timestamp,
    }

    realm = user_profile.realm
    attachment_reference_change = AttachmentChangeResult(False, [])

    ums = UserMessage.objects.filter(message=target_message.id)

    def user_info(um: UserMessage) -> dict[str, Any]:
        return {
            "id": um.user_profile_id,
            "flags": um.flags_list(),
        }

    if message_edit_request.is_content_edited:
        assert rendering_result is not None

        # mention_data is required if there's a content edit.
        assert mention_data is not None

        if isinstance(message_edit_request, StreamMessageEditRequest):
            # We do not allow changing content and stream together,
            # so we use ID of orig_stream.
            stream_topic: StreamTopicTarget | None = StreamTopicTarget(
                stream_id=message_edit_request.orig_stream.id,
                topic_name=message_edit_request.target_topic_name,
            )
        else:
            stream_topic = None

        update_message_content(
            user_profile,
            target_message,
            message_edit_request.content,
            rendering_result,
            prior_mention_user_ids,
            mention_data,
            event,
            edit_history_event,
            stream_topic,
        )

        # target_message.has_image and target_message.has_link will have been
        # already updated by Markdown rendering in the caller.
        attachment_reference_change = check_attachment_reference_change(
            target_message, rendering_result
        )
        target_message.has_attachment = attachment_reference_change.did_attachment_change

        if isinstance(message_edit_request, DirectMessageEditRequest):
            update_edit_history(target_message, timestamp, edit_history_event)

            # This does message.save(update_fields=[...])
            save_message_for_edit_use_case(message=target_message)

            # Invalidate the message cache.  The delete is buffered
            # until this atomic block commits (see
            # zerver.lib.cache_invalidation_buffer).
            cache_delete(to_dict_cache_key_id(target_message.id))
            event.message_ids = [target_message.id]
            users_to_be_notified = list(map(user_info, ums))
            send_event_on_commit(user_profile.realm, event, users_to_be_notified)

            changed_messages_count = 1
            return UpdateMessageResult(
                changed_messages_count, attachment_reference_change.detached_attachments
            )

    assert isinstance(message_edit_request, StreamMessageEditRequest)

    stream_being_edited = message_edit_request.orig_stream
    orig_topic_name = message_edit_request.orig_topic_name

    event.stream_name = stream_being_edited.name
    event.stream_id = stream_being_edited.id

    if message_edit_request.is_message_moved:
        event.propagate_mode = message_edit_request.propagate_mode

    user_ids_losing_access: set[int] = set()
    user_ids_gaining_usermessages: list[int] = []

    # The sets below describe the old and new streams' subscribers.
    # Which of them are needed depends on the kind of move, so each
    # branch fetches what its case consumes.
    old_stream_all_user_ids: set[int] = set()
    old_stream_current_user_ids: set[int] = set()
    old_stream_active_user_ids: set[int] = set()

    new_stream_current_user_ids: set[int] = set()
    new_stream_active_user_ids: set[int] = set()

    guest_user_ids: set[int] = set()

    # In both conditions, we exclude long-term idle users from
    # new_stream_active_user_ids and old_stream_active_user_ids,
    # because they have no active clients, so they are never
    # notified about the move.
    if message_edit_request.is_stream_edited:
        new_stream = message_edit_request.target_stream
        # A move to another stream needs several overlapping subsets of
        # both streams' subscribers; fetch their Subscriptions in
        # a single query and derive every set from it in one pass.
        subscriptions = Subscription.objects.filter(
            recipient__type=Recipient.STREAM,
            recipient__type_id__in=[stream_being_edited.id, new_stream.id],
        )
        for (
            user_id,
            stream_id,
            sub_active,
            is_user_active,
            user_long_term_idle,
            user_role,
        ) in subscriptions.values_list(
            "user_profile_id",
            "recipient__type_id",
            "active",
            "is_user_active",
            "user_profile__long_term_idle",
            "user_profile__role",
        ):
            if user_role == UserProfile.ROLE_GUEST:
                guest_user_ids.add(user_id)

            if stream_id == stream_being_edited.id:
                old_stream_all_user_ids.add(user_id)
                if sub_active:
                    old_stream_current_user_ids.add(user_id)

                if sub_active and is_user_active and not user_long_term_idle:
                    old_stream_active_user_ids.add(user_id)

            if stream_id == new_stream.id and sub_active:
                new_stream_current_user_ids.add(user_id)
                if is_user_active and not user_long_term_idle:
                    new_stream_active_user_ids.add(user_id)

    elif stream_being_edited.is_history_public_to_subscribers():
        # A topic-only move only needs new_stream_active_user_ids.
        new_stream_active_user_ids = set(
            get_active_subscriptions_for_stream_id(
                message_edit_request.target_stream.id, include_deactivated_users=False
            )
            .exclude(user_profile__long_term_idle=True)
            .values_list("user_profile_id", flat=True)
        )

    if message_edit_request.is_stream_edited:
        edit_history_event["prev_stream"] = stream_being_edited.id
        edit_history_event["stream"] = new_stream.id
        event.orig_subject = orig_topic_name
        assert new_stream.recipient_id is not None
        target_message.recipient_id = new_stream.recipient_id

        event.new_stream_id = new_stream.id
        event.propagate_mode = message_edit_request.propagate_mode

        # When messages are moved from one stream to another, some
        # users may lose access to those messages, including guest
        # users and users not subscribed to the new stream (if it is a
        # private stream).  For those users, their experience is as
        # though the messages were deleted, and we should send a
        # delete_message event to them instead.

        # old_stream_all_user_ids is all users with old stream subscriptions,
        # not just active ones, since there may be users who were
        # previously subscribed when the message was sent, but are no
        # longer, who should also lose their UserMessage rows.
        not_subscribed_to_new_stream_user_ids = (
            old_stream_all_user_ids - new_stream_current_user_ids
        )
        users_losing_usermessages = UserProfile.objects.filter(
            id__in=not_subscribed_to_new_stream_user_ids
        )

        if new_stream.is_public():
            # If it's moving to a public stream, only non-subscribed guest users are losing access.
            user_ids_losing_access = not_subscribed_to_new_stream_user_ids & guest_user_ids
        else:
            # If it's moving to a private stream, all non-subscribed users are losing access.
            user_ids_losing_access = not_subscribed_to_new_stream_user_ids

        unmodified_user_messages = ums.exclude(user_profile__in=users_losing_usermessages)

        if not new_stream.is_history_public_to_subscribers():
            # We need to guarantee that every currently-subscribed
            # user of the new stream has a UserMessage row, since
            # being a member when the message is moved is always
            # enough to have access.  We cannot reduce that set by
            # removing either active or all subscribers from the old
            # stream, since neither set guarantees that the user was
            # subscribed when these messages were sent -- in fact, it
            # may not be consistent across the messages.
            #
            # There may be current users of the new stream who already
            # have a usermessage row -- we handle this via `ON
            # CONFLICT DO NOTHING` during insert.
            user_ids_gaining_usermessages = list(new_stream_current_user_ids)
    else:
        # If we're not moving the topic to another stream, we don't
        # modify the original set of UserMessage objects queried.
        unmodified_user_messages = ums

    if message_edit_request.is_topic_edited:
        topic_name = message_edit_request.target_topic_name
        target_message.set_topic_name(topic_name)

        # These fields have legacy field names.
        event.orig_subject = orig_topic_name
        event.subject = topic_name
        event.topic_links = [
            TopicLink(**link) for link in topic_links(target_message.realm_id, topic_name)
        ]
        edit_history_event["prev_topic"] = orig_topic_name
        edit_history_event["topic"] = topic_name

    update_edit_history(target_message, timestamp, edit_history_event)

    # 'target_topic_has_messages', 'target_stream', and 'target_topic_name'
    # will be used while migrating user_topic records later in this
    # function, and 'target_topic_has_messages' also while wording the
    # move notifications.
    #
    # We need to calculate 'target_topic_has_messages' here,
    # as we are moving the messages in the next step.
    if message_edit_request.is_message_moved:
        target_stream = message_edit_request.target_stream
        target_topic_name = message_edit_request.target_topic_name

        assert target_stream.recipient_id is not None
        target_topic_has_messages = messages_for_topic(
            realm.id, target_stream.recipient_id, target_topic_name
        ).exists()

    changed_messages = Message.objects.filter(id=target_message.id)
    changed_message_ids = [target_message.id]
    changed_messages_count = 1
    save_changes_for_propagation_mode: Callable[[], None] = lambda: None
    if message_edit_request.propagate_mode in ["change_later", "change_all"]:
        # Other messages should only get topic/stream fields in their edit history.
        topic_only_edit_history_event: EditHistoryEvent = {
            "user_id": edit_history_event["user_id"],
            "timestamp": edit_history_event["timestamp"],
        }
        if message_edit_request.is_topic_edited:
            topic_only_edit_history_event["prev_topic"] = edit_history_event["prev_topic"]
            topic_only_edit_history_event["topic"] = edit_history_event["topic"]
        if message_edit_request.is_stream_edited:
            topic_only_edit_history_event["prev_stream"] = edit_history_event["prev_stream"]
            topic_only_edit_history_event["stream"] = edit_history_event["stream"]

        later_messages, save_changes_for_propagation_mode = update_messages_for_topic_edit(
            acting_user=user_profile,
            edited_message=target_message,
            message_edit_request=message_edit_request,
            edit_history_event=topic_only_edit_history_event,
            last_edit_time=timestamp,
        )
        changed_messages |= later_messages
        changed_message_ids = list(changed_messages.values_list("id", flat=True))
        changed_messages_count = len(changed_message_ids)

    if message_edit_request.is_stream_edited:
        # The fact that the user didn't have a UserMessage
        # originally means we can infer that the user was not
        # mentioned in the original message (even if mention
        # syntax was present, it would not take effect for a user
        # who was not subscribed). If we were editing the
        # message's content, we would rerender the message and
        # then use the new stream's data to determine whether this
        # is a mention of a subscriber; but as we are not doing
        # so, we choose to preserve the "was this mention syntax
        # an actual mention" decision made during the original
        # rendering for implementation simplicity. As a result,
        # the only flag to consider applying here is read.
        bulk_insert_all_ums(
            user_ids_gaining_usermessages, changed_message_ids, UserMessage.flags.read
        )

        # Delete UserMessage objects for users who will no
        # longer have access to these messages.  Note: This could be
        # very expensive, since it's N guest users x M messages.
        UserMessage.objects.filter(
            id__in=UserMessage.objects.filter(
                user_profile__in=users_losing_usermessages, message__in=changed_messages
            )
            .order_by("id")
            .select_for_update(no_key=False)
            .values_list("id", flat=True),
        ).delete()

        delete_event = InternalDeleteMessageEvent(
            message_ids=changed_message_ids,
            message_type="stream",
            stream_id=stream_being_edited.id,
            topic=orig_topic_name,
        )
        send_event_on_commit(user_profile.realm, delete_event, user_ids_losing_access)

        # Reset the Attachment.is_*_public caches for all messages
        # moved to another stream with different access permissions.
        if message_edit_request.target_stream.invite_only != stream_being_edited.invite_only:
            Attachment.objects.filter(messages__in=changed_messages.values("id")).update(
                is_realm_public=None,
            )
            ArchivedAttachment.objects.filter(messages__in=changed_messages.values("id")).update(
                is_realm_public=None,
            )

        if message_edit_request.target_stream.is_web_public != stream_being_edited.is_web_public:
            Attachment.objects.filter(messages__in=changed_messages.values("id")).update(
                is_web_public=None,
            )
            ArchivedAttachment.objects.filter(messages__in=changed_messages.values("id")).update(
                is_web_public=None,
            )

    # This does message.save(update_fields=[...])
    save_message_for_edit_use_case(message=target_message)

    # Execute the bulk UPDATE of topic/stream/edit_history fields
    # for any propagated messages.
    save_changes_for_propagation_mode()

    # Invalidate the message cache for all changed messages; they'll
    # be lazily rebuilt from the database on next access.  The delete
    # is buffered until this atomic block commits (see
    # zerver.lib.cache_invalidation_buffer).
    cache_delete_many(to_dict_cache_key_id(msg_id) for msg_id in changed_message_ids)
    event.message_ids = sorted(changed_message_ids)

    # The following blocks arranges that users who are subscribed to a
    # stream and can see history from before they subscribed get
    # live-update when old messages are edited (e.g. if the user does
    # a topic edit themself).
    #
    # We still don't send an update event to users who are not
    # subscribed to this stream and don't have a UserMessage row. This
    # means if a non-subscriber is viewing the narrow, they won't get
    # a real-time updates. This is a balance between sending
    # message-edit notifications for every public stream to every user
    # in the organization (too expansive, and also not what we do for
    # newly sent messages anyway) and having magical live-updates
    # where possible.
    #
    # Only notify users who can currently access the (possibly moved)
    # messages. A UserMessage row by itself does not grant access, so
    # notifying every UserMessage-row holder would leak the edited
    # content to users who have lost access.
    #
    # The users checked here all have a UserMessage row for the edited
    # message, and for them, event_recipient_ids_for_action_on_messages
    # gives the same answer for just that message as for all the moved
    # messages. Passing only its ID avoids reading a UserMessage row for
    # every moved message and recipient.
    #
    # TODO: We can improve some unnecessary computation that is being
    # done currently as event_recipient_ids_for_action_on_messages
    # also computes UserMessage rows and the target stream subscribers.
    message_access_user_ids = event_recipient_ids_for_action_on_messages(
        [target_message.id],
        is_channel_message=True,
        channel=message_edit_request.target_stream,
        exclude_long_term_idle_users=False,
    )
    users_to_be_notified = [
        user_info(um)
        for um in unmodified_user_messages
        if um.user_profile_id in message_access_user_ids
    ]
    if stream_being_edited.is_history_public_to_subscribers():
        subscriber_ids = new_stream_active_user_ids.copy()

        if message_edit_request.is_stream_edited:
            # TODO: Guest users don't see the new moved topic
            # unless breadcrumb message for new stream is
            # enabled. Excluding these users from receiving this
            # event helps us avoid an error traceback for our
            # clients. We should figure out a way to inform the
            # guest users of this new topic if sending a 'message'
            # event for these messages is not an option.
            #
            # Don't send this event to guest subs who are not
            # subscribers of the old stream but are subscribed to
            # the new stream; clients will be confused.
            new_stream_guest_users_not_in_old_stream = (
                new_stream_current_user_ids & guest_user_ids
            ) - old_stream_current_user_ids
            subscriber_ids -= new_stream_guest_users_not_in_old_stream

            # Subscribers of the old stream are notified of the move too.
            subscriber_ids |= old_stream_active_user_ids

            # Exclude users who are losing access;
            # instead they get a delete_message event.
            subscriber_ids -= user_ids_losing_access

        # Exclude the id of users already in users_to_be_notified list.
        # This is the case where a user both has a UserMessage row
        # and is a current Subscriber
        unmodified_user_messages_user_ids = {um.user_profile_id for um in unmodified_user_messages}
        subscriber_ids -= unmodified_user_messages_user_ids
        users_to_be_notified += map(subscriber_info, sorted(subscriber_ids))

    # UserTopic updates and the content of notifications depend on
    # whether we've moved the entire topic, or just part of it. We
    # make that determination here.
    moved_all_visible_messages = False
    if message_edit_request.is_message_moved:
        if message_edit_request.propagate_mode == "change_all":
            moved_all_visible_messages = True
        else:
            # With other propagate modes, if the user in fact moved
            # all messages in the stream, we want to explain it was a
            # full-topic move.
            #
            # For security model reasons, we don't want to allow a
            # user to take any action (e.g. post a message about
            # having not moved the whole topic) that would leak
            # information about older messages they cannot access
            # (e.g. there were earlier inaccessible messages in the
            # topic, in a stream without shared history). The
            # bulk_access_stream_messages_query call below addresses
            # that concern.
            assert stream_being_edited.recipient_id is not None
            unmoved_messages = messages_for_topic(
                realm.id,
                stream_being_edited.recipient_id,
                orig_topic_name,
            )
            visible_unmoved_messages = bulk_access_stream_messages_query(
                user_profile, unmoved_messages, stream_being_edited
            )
            moved_all_visible_messages = not visible_unmoved_messages.exists()

    # Migrate 'topic with visibility_policy' configuration in the following
    # circumstances:
    #
    # * If propagate_mode is change_all, do so unconditionally.
    #
    # * If propagate_mode is change_later or change_one, do so when
    #   the acting user has moved the entire topic (as visible to them).
    #
    # This rule corresponds to checking moved_all_visible_messages.
    if moved_all_visible_messages:
        orig_topic_user_profile_to_visibility_policy = (
            update_user_topic_visibility_policies_on_move(
                is_stream_edited=message_edit_request.is_stream_edited,
                stream_being_edited=stream_being_edited,
                orig_topic_name=orig_topic_name,
                target_stream=target_stream,
                target_topic_name=target_topic_name,
                target_topic_has_messages=target_topic_has_messages,
                remove_orig_topic_visibility_policy=True,
            )
        )

    elif message_edit_request.is_stream_edited or message_edit_request.is_topic_edited:
        sender = target_message.sender

        target_stream = message_edit_request.target_stream
        target_topic = message_edit_request.target_topic_name

        assert target_stream.recipient_id is not None

        participant_user_ids_in_moved_messages = get_participant_user_ids_in_moved_messages(
            changed_message_ids
        )

        update_user_topic_visibility_policies_on_move(
            is_stream_edited=message_edit_request.is_stream_edited,
            stream_being_edited=stream_being_edited,
            orig_topic_name=orig_topic_name,
            target_stream=target_stream,
            target_topic_name=target_topic,
            target_topic_has_messages=target_topic_has_messages,
            remove_orig_topic_visibility_policy=False,
            filter_to_user_ids=participant_user_ids_in_moved_messages,
        )

        messages_in_target_topic = messages_for_topic(
            realm.id, target_stream.recipient_id, target_topic
        ).exclude(id__in=[*changed_message_ids])

        # All behavior in channels with protected history depends on
        # the permissions of users who might glean information about
        # whether the topic previously existed. So we need to look at
        # whether this message is becoming the first message in the
        # target topic, as seen by the user who we might change topic
        # visibility policy for in this code path.
        first_message_in_target_topic = bulk_access_stream_messages_query(
            sender, messages_in_target_topic, target_stream
        ).first()

        is_target_message_first = False
        # the target_message would be the first message in the moved topic
        # either if the moved topic doesn't have any messages, or if the
        # target_message is sent before the first message in the moved
        # topic.
        if (
            first_message_in_target_topic is None
            or target_message.id < first_message_in_target_topic.id
        ):
            is_target_message_first = True

        if (
            not sender.is_bot
            and sender.id not in user_ids_losing_access
            and is_target_message_first
        ):
            apply_automatic_unmute_follow_topics_policy(sender, target_stream, target_topic)

    send_event_on_commit(user_profile.realm, event, users_to_be_notified)

    resolved_topic_message_id = None
    # We calculate the users for which the resolved-topic notification
    # should be marked as unread using the topic visibility policy and
    # the `resolved_topic_notice_auto_read_policy` user setting.
    users_following_original_topic = None
    if moved_all_visible_messages:
        users_following_original_topic = {
            user
            for user, visibility_policy in orig_topic_user_profile_to_visibility_policy.items()
            if visibility_policy == UserTopic.VisibilityPolicy.FOLLOWED
        }

    if (
        message_edit_request.is_topic_edited
        and not message_edit_request.is_content_edited
        and not message_edit_request.is_stream_edited
    ):
        resolved_topic_message_id, _resolved_topic_message_deleted = (
            maybe_send_resolve_topic_notifications(
                user_profile=user_profile,
                message_edit_request=message_edit_request,
                users_following_topic=users_following_original_topic,
            )
        )

    if message_edit_request.is_nontrivial_move:
        # Notify users that the topic was moved.
        old_thread_notification_string = None
        if send_notification_to_old_thread:
            if moved_all_visible_messages:
                old_thread_notification_string = gettext_lazy(
                    "This topic was moved to {new_location} by {user}."
                )
            elif changed_messages_count == 1:
                old_thread_notification_string = gettext_lazy(
                    "A message was moved from this topic to {new_location} by {user}."
                )
            else:
                old_thread_notification_string = gettext_lazy(
                    "{changed_messages_count} messages were moved from this topic to {new_location} by {user}."
                )

        # The new thread notification code path is a bit subtle. We
        # don't want every resolve-topic action to also annoyingly
        # send an extra notification that the topic was moved!
        new_thread_notification_string = None
        if send_notification_to_new_thread and (
            # The stream changed -> eligible to notify.
            message_edit_request.is_stream_edited
            # The topic changed -> eligible to notify.
            or (
                message_edit_request.is_topic_edited
                and not message_edit_request.topic_resolved
                and not message_edit_request.topic_unresolved
            )
        ):
            stream_for_new_topic = message_edit_request.target_stream
            assert stream_for_new_topic.recipient_id is not None

            new_topic_name = message_edit_request.target_topic_name

            # We calculate whether the user moved the entire topic
            # using that user's own permissions, which is important to
            # avoid leaking information about whether there are
            # messages in the destination topic's deeper history that
            # the acting user does not have permission to access.
            preexisting_topic_messages = messages_for_topic(
                realm.id, stream_for_new_topic.recipient_id, new_topic_name
            ).exclude(id__in=[*changed_message_ids, resolved_topic_message_id])

            if moved_all_visible_messages and not (
                target_topic_has_messages
                and bulk_access_stream_messages_query(
                    user_profile, preexisting_topic_messages, stream_for_new_topic
                ).exists()
            ):
                new_thread_notification_string = gettext_lazy(
                    "This topic was moved here from {old_location} by {user}."
                )
            else:
                if changed_messages_count == 1:
                    new_thread_notification_string = gettext_lazy(
                        "[A message]({message_link}) was moved here from {old_location} by {user}."
                    )
                else:
                    new_thread_notification_string = gettext_lazy(
                        "{changed_messages_count} messages were moved here from {old_location} by {user}."
                    )

        send_message_moved_breadcrumbs(
            target_message,
            user_profile,
            message_edit_request,
            old_thread_notification_string,
            new_thread_notification_string,
            changed_messages_count,
            moved_all_visible_messages,
        )

    return UpdateMessageResult(
        changed_messages_count, attachment_reference_change.detached_attachments
    )


def check_time_limit_for_change_all_propagate_mode(
    message: Message,
    orig_stream: Stream,
    user_profile: UserProfile,
    topic_name: str | None = None,
    stream_id: int | None = None,
) -> None:
    realm = user_profile.realm

    topic_edit_deadline_seconds = None
    if topic_name is not None and realm.move_messages_within_stream_limit_seconds is not None:
        # We set topic_edit_deadline_seconds only if topic is actually
        # changed and there is some time limit to edit topic.
        topic_edit_deadline_seconds = (
            realm.move_messages_within_stream_limit_seconds + MESSAGE_EDIT_TIME_LIMIT_BUFFER_SECONDS
        )

    stream_edit_deadline_seconds = None
    if stream_id is not None and realm.move_messages_between_streams_limit_seconds is not None:
        # We set stream_edit_deadline_seconds only if stream is
        # actually changed and there is some time limit to edit
        # stream.
        stream_edit_deadline_seconds = (
            realm.move_messages_between_streams_limit_seconds
            + MESSAGE_EDIT_TIME_LIMIT_BUFFER_SECONDS
        )

    # Calculate whichever of the applicable topic and stream moving
    # limits is stricter, and use that.
    if topic_edit_deadline_seconds is not None and stream_edit_deadline_seconds is not None:
        # When both stream and topic are changed, we consider the
        # minimum of the two limits to make sure that we raise the
        # error even when user cannot change one of topic or stream.
        message_move_deadline_seconds = min(
            topic_edit_deadline_seconds, stream_edit_deadline_seconds
        )
    elif topic_edit_deadline_seconds is not None:
        message_move_deadline_seconds = topic_edit_deadline_seconds
    elif stream_edit_deadline_seconds is not None:
        message_move_deadline_seconds = stream_edit_deadline_seconds
    else:
        # There is no applicable time limit for this move request, so
        # approve it.
        return

    if not can_access_stream_history(user_profile, orig_stream):
        # If the user doesn't have full access to the stream's
        # history, check if the user can move the entire portion that
        # they do have access to.
        accessible_messages_in_topic = UserMessage.objects.filter(
            user_profile=user_profile,
            message__recipient_id=message.recipient_id,
            message__subject__iexact=message.topic_name(),
            message__is_channel_message=True,
        ).values_list("message_id", flat=True)
        messages_allowed_to_move: list[int] = list(
            Message.objects.filter(
                # Uses index: zerver_message_pkey
                id__in=accessible_messages_in_topic,
                date_sent__gt=timezone_now() - timedelta(seconds=message_move_deadline_seconds),
            )
            .order_by("date_sent")
            .values_list("id", flat=True)
        )
        total_messages_requested_to_move = len(accessible_messages_in_topic)
    else:
        all_messages_in_topic = (
            messages_for_topic(message.realm_id, message.recipient_id, message.topic_name())
            .order_by("id")
            .values_list("id", "date_sent")
        )
        oldest_allowed_message_date = timezone_now() - timedelta(
            seconds=message_move_deadline_seconds
        )
        messages_allowed_to_move = [
            message[0]
            for message in all_messages_in_topic
            if message[1] > oldest_allowed_message_date
        ]
        total_messages_requested_to_move = len(all_messages_in_topic)

    if total_messages_requested_to_move == len(messages_allowed_to_move):
        # We return if all messages are allowed to move.
        return

    if len(messages_allowed_to_move) == 0:
        raise JsonableError(_("The time limit for moving this topic has passed."))

    raise MessageMoveError(
        first_message_id_allowed_to_move=messages_allowed_to_move[0],
        total_messages_in_topic=total_messages_requested_to_move,
        total_messages_allowed_to_move=len(messages_allowed_to_move),
    )


def build_message_edit_request(
    *,
    message: Message,
    user_profile: UserProfile,
    propagate_mode: PropagateMode,
    stream_id: int | None = None,
    topic_name: str | None = None,
    content: str | None = None,
) -> StreamMessageEditRequest | DirectMessageEditRequest:
    is_content_edited = False
    new_content = message.content
    if content is not None:
        is_content_edited = True
        if content.rstrip() == "":
            content = "(deleted)"
        new_content = normalize_body(content)

    if not message.is_channel_message:
        # We have already validated that at least one of content, topic, or stream
        # must be modified, and for DMs, only the content can be edited.
        return DirectMessageEditRequest(
            content=new_content,
            orig_content=message.content,
            is_content_edited=True,
        )

    is_topic_edited = False
    is_topic_case_only_rename = False
    topic_resolved = False
    topic_unresolved = False
    old_topic_name = message.topic_name()
    target_topic_name = old_topic_name

    if topic_name is not None:
        is_topic_edited = True
        pre_truncation_target_topic_name = topic_name
        target_topic_name = truncate_topic(topic_name)
        is_topic_case_only_rename = old_topic_name.lower() == target_topic_name.lower()

        resolved_prefix_len = len(RESOLVED_TOPIC_PREFIX)
        topic_resolved = (
            target_topic_name.startswith(RESOLVED_TOPIC_PREFIX)
            and not old_topic_name.startswith(RESOLVED_TOPIC_PREFIX)
            and pre_truncation_target_topic_name[resolved_prefix_len:] == old_topic_name
        )
        topic_unresolved = (
            old_topic_name.startswith(RESOLVED_TOPIC_PREFIX)
            and not target_topic_name.startswith(RESOLVED_TOPIC_PREFIX)
            # lstrip is intentional here. unresolve_name() in
            # web/src/resolved_topic.ts strips all leading "✔"
            # and space characters to guarantee the result never
            # still looks resolved. This check mirrors that behavior.
            and old_topic_name.lstrip(RESOLVED_TOPIC_PREFIX) == target_topic_name
        )

    # check_update_message gets the message from access_message, which
    # fetches its channel and realm along with it.
    orig_stream = message.recipient.stream
    assert orig_stream.realm_id == message.realm_id
    orig_stream.realm = message.realm

    is_stream_edited = False
    target_stream = orig_stream
    if stream_id is not None:
        target_stream = access_stream_by_id(user_profile, stream_id)[0]
        is_stream_edited = True

    topics_policy = get_stream_topics_policy(message.realm, target_stream)
    empty_topic_display_name = get_topic_display_name("", user_profile.default_language)
    target_topic_empty = target_topic_name in ("(no topic)", "")
    if (
        target_topic_empty
        and (is_topic_edited or is_stream_edited)
        and topics_policy == StreamTopicsPolicyEnum.disable_empty_topic.value
    ):
        raise MessagesNotAllowedInEmptyTopicError(empty_topic_display_name)

    if topics_policy == StreamTopicsPolicyEnum.empty_topic_only.value and not target_topic_empty:
        raise TopicsNotAllowedError(empty_topic_display_name)

    return StreamMessageEditRequest(
        is_content_edited=is_content_edited,
        content=new_content,
        is_topic_edited=is_topic_edited,
        target_topic_name=target_topic_name,
        is_stream_edited=is_stream_edited,
        is_nontrivial_move=is_stream_edited or (is_topic_edited and not is_topic_case_only_rename),
        topic_resolved=topic_resolved,
        topic_unresolved=topic_unresolved,
        orig_content=message.content,
        orig_topic_name=old_topic_name,
        orig_stream=orig_stream,
        propagate_mode=propagate_mode,
        target_stream=target_stream,
        is_message_moved=is_stream_edited or is_topic_edited,
    )


def check_stream_topic_edit_permissions(
    *,
    user_profile: UserProfile,
    message: Message,
    message_edit_request: StreamMessageEditRequest,
    edit_limit_buffer: int,
) -> None:
    if message_edit_request.topic_resolved or message_edit_request.topic_unresolved:
        if not can_resolve_topics(
            user_profile, message_edit_request.orig_stream, message_edit_request.target_stream
        ):
            raise JsonableError(_("You don't have permission to resolve topics in this channel."))
        return

    if not can_edit_topic(
        user_profile, message_edit_request.orig_stream, message_edit_request.target_stream
    ):
        raise JsonableError(_("You don't have permission to edit this message"))

    # If there is a change to the topic, check that the user is allowed to
    # edit it and that it has not been too long. If user is not admin or moderator,
    # and the time limit for editing topics is passed, raise an error.
    if (
        user_profile.realm.move_messages_within_stream_limit_seconds is not None
        and not user_profile.is_moderator
        and message_edit_request.propagate_mode != "change_all"
    ):
        deadline_seconds = (
            user_profile.realm.move_messages_within_stream_limit_seconds + edit_limit_buffer
        )
        if (timezone_now() - message.date_sent) > timedelta(seconds=deadline_seconds):
            raise JsonableError(_("The time limit for editing this message's topic has passed."))


@transaction.atomic(durable=True)
def check_update_message(
    user_profile: UserProfile,
    message_id: int,
    stream_id: int | None = None,
    topic_name: str | None = None,
    propagate_mode: PropagateMode = "change_one",
    send_notification_to_old_thread: bool = True,
    send_notification_to_new_thread: bool = True,
    content: str | None = None,
    prev_content_sha256: str | None = None,
) -> UpdateMessageResult:
    """This will update a message given the message id and user profile.
    It checks whether the user profile has the permission to edit the message
    and raises a JsonableError if otherwise.
    It returns the number changed.
    """
    message = access_message(user_profile, message_id, lock_message=True, is_modifying_message=True)

    # If there is a change to the content, check that it hasn't been too long
    # This buffer stays in sync with the client-side editing grace period.
    edit_limit_buffer = MESSAGE_EDIT_TIME_LIMIT_BUFFER_SECONDS
    if content is not None:
        validate_user_can_edit_message(user_profile, message, edit_limit_buffer)

    if topic_name is not None:
        # The zerver/views/message_edit.py call point already strips this
        # via OptionalTopic; so we can delete this line if we arrange a
        # contract where future callers in the embedded bots system strip
        # use OptionalTopic as well (or otherwise are guaranteed to strip input).
        topic_name = topic_name.strip()
        topic_name = maybe_rename_general_chat_to_empty_topic(topic_name)
        if topic_name == message.topic_name():
            topic_name = None

    if (
        stream_id is not None
        and message.is_channel_message
        and stream_id == message.recipient.type_id
    ):
        stream_id = None

    validate_message_edit_payload(
        message, stream_id, topic_name, propagate_mode, content, prev_content_sha256
    )

    message_edit_request = build_message_edit_request(
        message=message,
        user_profile=user_profile,
        propagate_mode=propagate_mode,
        stream_id=stream_id,
        topic_name=topic_name,
        content=content,
    )

    if isinstance(message_edit_request, StreamMessageEditRequest):
        default_code_block_language = get_default_code_block_language(
            message_edit_request.orig_stream, message.realm
        )
    else:
        default_code_block_language = get_default_code_block_language(None, message.realm)

    if (
        isinstance(message_edit_request, StreamMessageEditRequest)
        and message_edit_request.is_topic_edited
    ):
        check_stream_topic_edit_permissions(
            user_profile=user_profile,
            message=message,
            message_edit_request=message_edit_request,
            edit_limit_buffer=edit_limit_buffer,
        )

    rendering_result = None
    links_for_embed: set[str] = set()
    prior_mention_user_ids: set[int] = set()
    mention_data: MentionData | None = None
    if message_edit_request.is_content_edited:
        mention_backend = MentionBackend(user_profile.realm_id)
        mention_data = MentionData(
            mention_backend=mention_backend,
            content=message_edit_request.content,
            message_sender=message.sender,
        )
        prior_mention_user_ids = get_mentions_for_message_updates(message)

        # We render the message using the current user's realm; since
        # the cross-realm bots never edit messages, this should be
        # always correct.
        # Note: If rendering fails, the called code will raise a JsonableError.
        rendering_result = render_incoming_message(
            message,
            message_edit_request.content,
            user_profile.realm,
            mention_data=mention_data,
            default_code_block_language=default_code_block_language,
        )
        links_for_embed |= rendering_result.links_for_preview

        if message.is_channel_message and rendering_result.mentions_stream_wildcard:
            stream = access_stream_by_id(user_profile, message.recipient.type_id)[0]
            if not stream_wildcard_mention_allowed(message.sender, stream, message.realm):
                raise StreamWildcardMentionNotAllowedError

        if message.is_channel_message and rendering_result.mentions_topic_wildcard:
            topic_participant_count = len(
                participants_for_topic(message.realm.id, message.recipient.id, message.topic_name())
            )
            if not topic_wildcard_mention_allowed(
                message.sender, topic_participant_count, message.realm
            ):
                raise TopicWildcardMentionNotAllowedError

        if rendering_result.mentions_user_group_ids:
            mentioned_group_ids = list(rendering_result.mentions_user_group_ids)
            check_user_group_mention_allowed(user_profile, mentioned_group_ids)

    if isinstance(message_edit_request, StreamMessageEditRequest):
        user_group_membership_details = UserGroupMembershipDetails(user_recursive_group_ids=None)
        system_groups_name_dict = get_realm_system_groups_name_dict(user_profile.realm_id)
        if message_edit_request.is_stream_edited:
            assert message.is_channel_message
            if not can_move_messages_out_of_channel(user_profile, message_edit_request.orig_stream):
                raise JsonableError(_("You don't have permission to move this message"))

            check_stream_access_based_on_can_send_message_group(
                user_profile,
                message_edit_request.target_stream,
                user_group_membership_details,
                system_groups_name_dict,
            )

            if (
                user_profile.realm.move_messages_between_streams_limit_seconds is not None
                and not user_profile.is_moderator
                and propagate_mode != "change_all"
            ):
                deadline_seconds = (
                    user_profile.realm.move_messages_between_streams_limit_seconds
                    + edit_limit_buffer
                )
                if (timezone_now() - message.date_sent) > timedelta(seconds=deadline_seconds):
                    raise JsonableError(
                        _("The time limit for editing this message's channel has passed")
                    )

        if (
            propagate_mode == "change_all"
            and not user_profile.is_moderator
            and message_edit_request.is_message_moved
            and not message_edit_request.topic_resolved
            and not message_edit_request.topic_unresolved
        ):
            check_time_limit_for_change_all_propagate_mode(
                message, message_edit_request.orig_stream, user_profile, topic_name, stream_id
            )

        if (
            message_edit_request.is_message_moved
            and not message_edit_request.topic_resolved
            and not message_edit_request.topic_unresolved
        ):
            check_for_can_create_topic_group_violation(
                user_profile,
                message_edit_request.target_stream,
                message_edit_request.target_topic_name,
                user_group_membership_details,
                system_groups_name_dict,
            )

    updated_message_result = do_update_message(
        user_profile,
        message,
        message_edit_request,
        send_notification_to_old_thread,
        send_notification_to_new_thread,
        rendering_result,
        prior_mention_user_ids,
        mention_data,
    )

    if links_for_embed:
        event_data = {
            "message_id": message.id,
            "message_content": message.content,
            # The choice of `user_profile.realm_id` rather than
            # `sender.realm_id` must match the decision made in the
            # `render_incoming_message` call earlier in this function.
            "message_realm_id": user_profile.realm_id,
            "urls": list(links_for_embed),
            "default_code_block_language": default_code_block_language,
        }
        queue_event_on_commit("embed_links", event_data)

    # Update stream active status after we have successfully moved the
    # messages. We only update the new stream here and let the daily
    # cron job handle updating the old stream. User might still want
    # to interact with the old stream and keeping it placed in the same
    # position in the left sidebar might help user.
    if (
        isinstance(message_edit_request, StreamMessageEditRequest)
        and message_edit_request.is_stream_edited
        and not message_edit_request.target_stream.is_recently_active
    ):
        date_days_ago = timezone_now() - timedelta(days=Stream.LAST_ACTIVITY_DAYS_BEFORE_FOR_ACTIVE)
        new_stream = message_edit_request.target_stream
        is_stream_active = Message.objects.filter(
            date_sent__gte=date_days_ago,
            recipient__type=Recipient.STREAM,
            realm=user_profile.realm,
            recipient__type_id=new_stream.id,
        ).exists()

        if is_stream_active != new_stream.is_recently_active:
            new_stream.is_recently_active = is_stream_active
            new_stream.save(update_fields=["is_recently_active"])
            notify_stream_is_recently_active_update(new_stream, is_stream_active)

    return updated_message_result


@transaction.atomic(durable=True)
def check_remove_link_previews(
    user_profile: UserProfile,
    message_id: int,
    urls: list[str],
) -> None:
    """Removes the link previews for the given URLs on a message, and
    re-renders it. Requires the permission to edit the message's content,
    since this changes how the message looks for everyone.
    """
    message = access_message(user_profile, message_id, lock_message=True, is_modifying_message=True)
    validate_user_can_edit_message(user_profile, message, MESSAGE_EDIT_TIME_LIMIT_BUFFER_SECONDS)

    removed_preview_urls = message.removed_preview_urls
    # Removing an already-removed preview is a no-op, and is not validated
    # below, so that a client removing several previews at once doesn't fail
    # on one it already removed. dict.fromkeys drops duplicates while
    # keeping the order the URLs were sent in.
    urls_to_remove = [url for url in dict.fromkeys(urls) if url not in removed_preview_urls]
    if not urls_to_remove:
        return

    realm = message.get_realm()
    # An organization that generates neither kind of preview has none to
    # remove, so the request can be rejected without rendering the message.
    if not image_preview_enabled(message, realm) and not url_embed_preview_enabled(message, realm):
        raise JsonableError(
            _("URL does not have a link preview: {url}").format(url=urls_to_remove[0])
        )

    stream = None
    if message.is_channel_message:
        stream = Stream.objects.get(id=message.recipient.type_id)
    default_code_block_language = get_default_code_block_language(stream, realm)
    mention_data = MentionData(
        mention_backend=MentionBackend(message.realm_id),
        content=message.content,
        message_sender=message.sender,
    )
    # Render before applying the removals, so that the URLs being removed
    # are still among the ones this render generates a preview for.
    rendering_result_before_removal = render_incoming_message(
        message,
        message.content,
        realm,
        mention_data=mention_data,
        default_code_block_language=default_code_block_language,
    )
    for url in urls_to_remove:
        if url not in rendering_result_before_removal.removable_preview_urls:
            raise JsonableError(_("URL does not have a link preview: {url}").format(url=url))

    message.removed_preview_urls = [*removed_preview_urls, *urls_to_remove]

    # Embed HTML is rendered inline and not stored, so re-rendering drops
    # the previews that are staying. Reuse their cached embed data to keep
    # them inline; those missing from the cache are left to the worker.
    remaining_preview_urls = rendering_result_before_removal.links_for_preview - set(urls_to_remove)
    cache_keys = {preview_url_cache_key(url): url for url in remaining_preview_urls}
    url_embed_data = {
        cache_keys[key]: cached[0] for key, cached in cache_get_many(list(cache_keys)).items()
    }
    rendering_result = render_incoming_message(
        message,
        message.content,
        realm,
        url_embed_data=url_embed_data,
        mention_data=mention_data,
        default_code_block_language=default_code_block_language,
    )

    # The re-render updated has_image, which `has:image` searches use.
    message.save(update_fields=["removed_preview_urls", "has_image"])

    if remaining_preview_urls - url_embed_data.keys():
        # The worker re-renders with only the embed data it fetches, so
        # omitting the cached URLs would drop their previews again.
        event_data = {
            "message_id": message.id,
            "message_content": message.content,
            "message_realm_id": realm.id,
            "urls": list(remaining_preview_urls),
            "default_code_block_language": default_code_block_language,
        }
        queue_event_on_commit("embed_links", event_data)

    do_update_embedded_data(user_profile, message, rendering_result, mention_data)


@transaction.atomic(durable=True)
def re_thumbnail(
    message_class: type[Message] | type[ArchivedMessage], message_id: int, enqueue: bool
) -> None:
    message = message_class.objects.select_for_update(no_key=True).get(id=message_id)
    assert message.rendered_content is not None
    image_metadata = manifest_and_get_user_upload_previews(
        message.realm_id,
        message.rendered_content,
        enqueue=enqueue,
        lock=True,
    ).image_metadata

    new_content, _ = rewrite_thumbnailed_images(
        message.rendered_content,
        image_metadata,
    )

    if new_content is None:
        pass
    elif isinstance(message, Message):
        do_update_embedded_data(message.sender, message, new_content)
    else:
        assert isinstance(message, ArchivedMessage)
        message.rendered_content = new_content
        message.save(update_fields=["rendered_content"])
