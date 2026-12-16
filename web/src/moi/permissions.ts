// Which message actions the user may take, following the old web
// app's message_edit.ts, message_delete.ts and settings_data.ts. The
// server checks again; these only decide which buttons to show.

import type {ComposeTarget} from "./Composer.tsx";
import type {ChannelInfo, GroupSettingValue, Message, State, Subscription} from "./store.ts";
import * as store from "./store.ts";

// Values of a user's role in the API.
const ROLE_OWNER = 100;
const ROLE_ADMIN = 200;
const ROLE_MODERATOR = 300;
export const ROLE_GUEST = 600;

function my_role(state: State): number | undefined {
    return state.users.get(state.user_id)?.role;
}

export function is_owner(state: State): boolean {
    return my_role(state) === ROLE_OWNER;
}

export function is_admin(state: State): boolean {
    const role = my_role(state);
    return role !== undefined && role <= ROLE_ADMIN;
}

export function is_moderator(state: State): boolean {
    const role = my_role(state);
    return role !== undefined && role <= ROLE_MODERATOR;
}

export function is_user_in_setting_group(
    state: State,
    setting: GroupSettingValue,
    user_id: number,
): boolean {
    if (typeof setting === "number") {
        return store.is_user_in_group(state, setting, user_id);
    }
    return (
        setting.direct_members.includes(user_id) ||
        setting.direct_subgroups.some((group_id) =>
            store.is_user_in_group(state, group_id, user_id),
        )
    );
}

// `allow_guests` is false for the settings whose configuration does
// not allow the everyone group, which guests never get, even through
// a group they are in.
export function has_permission(
    state: State,
    setting: GroupSettingValue,
    allow_guests = true,
): boolean {
    if (!allow_guests && my_role(state) === ROLE_GUEST) {
        return false;
    }
    return is_user_in_setting_group(state, setting, state.user_id);
}

export function message_subscription(state: State, message: Message): Subscription | undefined {
    if (message.type !== "stream") {
        return undefined;
    }
    return state.subscriptions.find(({stream_id}) => stream_id === message.stream_id);
}

function is_in_archived_channel(state: State, message: Message): boolean {
    return message_subscription(state, message)?.is_archived ?? false;
}

// Whether `limit_seconds` (null for no limit) has not yet passed since
// the message was sent.
export function within_limit(message: Message, limit_seconds: number | null): boolean {
    return limit_seconds === null || limit_seconds + (message.timestamp - Date.now() / 1000) > 0;
}

export function can_edit_content(state: State, message: Message): boolean {
    const permissions = state.message_permissions;
    return (
        permissions.allow_message_editing &&
        message.sender_id === state.user_id &&
        // Polls and to-do lists can't be edited.
        message.submessages.length === 0 &&
        !is_in_archived_channel(state, message) &&
        within_limit(message, permissions.message_content_edit_limit_seconds)
    );
}

function is_sent_by_my_bot(state: State, message: Message): boolean {
    const sender = state.users.get(message.sender_id);
    return sender?.is_bot === true && sender.bot_owner_id === state.user_id;
}

export function can_delete(state: State, message: Message): boolean {
    if (is_in_archived_channel(state, message)) {
        return false;
    }
    const permissions = state.message_permissions;
    if (has_permission(state, permissions.can_delete_any_message_group, false)) {
        return true;
    }
    const subscription = message_subscription(state, message);
    if (
        subscription !== undefined &&
        has_permission(state, subscription.can_delete_any_message_group)
    ) {
        return true;
    }
    if (message.sender_id !== state.user_id && !is_sent_by_my_bot(state, message)) {
        return false;
    }
    if (
        !has_permission(state, permissions.can_delete_own_message_group) &&
        (subscription === undefined ||
            !has_permission(state, subscription.can_delete_own_message_group))
    ) {
        return false;
    }
    return within_limit(message, permissions.message_content_delete_limit_seconds);
}

function channel_topics_policy(state: State, subscription: Subscription): string {
    return subscription.topics_policy === undefined || subscription.topics_policy === "inherit"
        ? state.message_permissions.topics_policy
        : subscription.topics_policy;
}

function is_empty_topic_only_channel(state: State, subscription: Subscription): boolean {
    return channel_topics_policy(state, subscription) === "empty_topic_only";
}

function can_administer_channel(state: State, subscription: Subscription): boolean {
    return has_permission(state, subscription.can_administer_channel_group, false);
}

// Whether the user may move messages between the channel's topics,
// leaving aside the time limit, as the old web app's topic menu checks
// before offering to move or rename a topic.
export function can_move_topics_in_channel(
    state: State,
    subscription: Subscription | undefined,
): boolean {
    return (
        subscription !== undefined &&
        !subscription.is_archived &&
        !is_empty_topic_only_channel(state, subscription) &&
        (can_administer_channel(state, subscription) ||
            has_permission(
                state,
                state.message_permissions.can_move_messages_between_topics_group,
            ) ||
            has_permission(state, subscription.can_move_messages_within_channel_group))
    );
}

// Whether the user may move the message to another topic.
export function can_move_to_topic(state: State, message: Message): boolean {
    if (!can_move_topics_in_channel(state, message_subscription(state, message))) {
        return false;
    }
    const permissions = state.message_permissions;
    // Moderators and above have no time limit.
    return (
        is_moderator(state) ||
        within_limit(message, permissions.move_messages_within_stream_limit_seconds)
    );
}

// Whether the user may move the message to another channel.
export function can_move_to_channel(state: State, message: Message): boolean {
    const subscription = message_subscription(state, message);
    if (subscription === undefined || subscription.is_archived) {
        return false;
    }
    const permissions = state.message_permissions;
    if (
        !can_administer_channel(state, subscription) &&
        !has_permission(state, permissions.can_move_messages_between_channels_group, false) &&
        !has_permission(state, subscription.can_move_messages_out_of_channel_group)
    ) {
        return false;
    }
    return (
        is_moderator(state) ||
        within_limit(message, permissions.move_messages_between_streams_limit_seconds)
    );
}

export function can_resolve_topics(state: State, subscription: Subscription): boolean {
    return (
        !subscription.is_archived &&
        (has_permission(state, state.message_permissions.can_resolve_topics_group) ||
            has_permission(state, subscription.can_resolve_topics_group))
    );
}

// As in the old web app's settings_data.ts and stream_data.ts; guests
// never get these permissions.
export function can_create_public_channel(state: State): boolean {
    return has_permission(state, state.message_permissions.can_create_public_channel_group, false);
}

export function can_create_private_channel(state: State): boolean {
    return has_permission(state, state.message_permissions.can_create_private_channel_group, false);
}

// Whether the user may start a topic in the channel, for the
// sidebar's "new topic" button.
export function can_create_topic(state: State, subscription: Subscription): boolean {
    return (
        !subscription.is_archived &&
        !is_empty_topic_only_channel(state, subscription) &&
        has_permission(state, subscription.can_send_message_group) &&
        has_permission(state, subscription.can_create_topic_group)
    );
}

export function can_set_topics_policy(state: State): boolean {
    return has_permission(state, state.message_permissions.can_set_topics_policy_group, false);
}

export function can_add_subscribers(state: State, subscription: Subscription): boolean {
    return (
        !subscription.is_archived &&
        (has_permission(state, state.message_permissions.can_add_subscribers_group, false) ||
            can_administer_channel(state, subscription) ||
            has_permission(state, subscription.can_add_subscribers_group, false))
    );
}

export function can_invite_users(state: State): boolean {
    return state.can_invite_others_to_realm;
}

// Guests never get the permission to create invite links.
export function can_create_multiuse_invite(state: State): boolean {
    return has_permission(state, state.create_multiuse_invite_group, false);
}

// Channels with more subscribers than this need the permission to
// mention many users for "@all", as in the old web app.
const WILDCARD_MENTION_THRESHOLD = 15;

// The wildcard mentions to suggest in a message to the channel
// `stream_id`, or in a direct message when it is undefined.
export function wildcard_mentions(state: State, stream_id: number | undefined): string[] {
    if (stream_id === undefined) {
        return ["all", "everyone"];
    }
    const subscription = state.subscriptions.find(
        (subscription) => subscription.stream_id === stream_id,
    );
    if (
        (subscription?.subscriber_count ?? 0) <= WILDCARD_MENTION_THRESHOLD ||
        has_permission(state, state.message_permissions.can_mention_many_users_group)
    ) {
        return ["all", "everyone", "channel", "topic"];
    }
    return ["topic"];
}

// Whether no user can ever be in the setting's group, like the
// "Nobody" system group.
function is_setting_group_empty(state: State, setting: GroupSettingValue): boolean {
    if (typeof setting === "number") {
        const group = state.user_groups.find(({id}) => id === setting);
        return (
            group === undefined ||
            (group.members.length === 0 &&
                group.direct_subgroup_ids.every((id) => is_setting_group_empty(state, id)))
        );
    }
    return (
        setting.direct_members.length === 0 &&
        setting.direct_subgroups.every((id) => is_setting_group_empty(state, id))
    );
}

// A direct message needs the sender or one of the other human
// recipients to be in the organization's direct_message_permission_group.
function can_direct_message(state: State, user_ids: number[]): boolean {
    const setting = state.message_permissions.direct_message_permission_group;
    if (is_user_in_setting_group(state, setting, state.user_id)) {
        return true;
    }
    const humans = user_ids.filter(
        (user_id) => user_id !== state.user_id && state.users.get(user_id)?.is_bot !== true,
    );
    return (
        humans.length === 0 ||
        humans.some((user_id) => is_user_in_setting_group(state, setting, user_id))
    );
}

export type ComposeBlockedReason =
    | "compose_channel_archived"
    | "compose_no_post_permission"
    | "compose_dm_disabled"
    | "compose_dm_not_authorized";

// Why the user can't send messages to `target`, following the old web
// app's compose_validate.ts; undefined when they can.
export function compose_blocked_reason(
    state: State,
    target: ComposeTarget,
): ComposeBlockedReason | undefined {
    if (target.type === "dm") {
        if (can_direct_message(state, target.user_ids)) {
            return undefined;
        }
        return is_setting_group_empty(
            state,
            state.message_permissions.direct_message_permission_group,
        )
            ? "compose_dm_disabled"
            : "compose_dm_not_authorized";
    }
    const subscription = state.subscriptions.find(({stream_id}) => stream_id === target.stream_id);
    if (subscription === undefined) {
        return undefined;
    }
    if (subscription.is_archived) {
        return "compose_channel_archived";
    }
    if (!has_permission(state, subscription.can_send_message_group)) {
        return "compose_no_post_permission";
    }
    return undefined;
}

// Whether the user may join a channel they aren't subscribed to, as
// in the old web app's stream_data.can_toggle_subscription. Guests
// can only be added by others.
export function can_join_channel(state: State, channel: ChannelInfo): boolean {
    if (my_role(state) === ROLE_GUEST) {
        return false;
    }
    return (
        !channel.invite_only ||
        has_permission(state, channel.can_subscribe_group) ||
        has_permission(state, channel.can_add_subscribers_group)
    );
}

// The icon for a channel: a lock for private channels.
export function channel_icon(state: State, stream_id: number): "lock" | "hash" {
    const subscription = state.subscriptions.find(
        (subscription) => subscription.stream_id === stream_id,
    );
    return subscription?.invite_only === true ? "lock" : "hash";
}

export type TopicBlockedReason = "compose_topic_required" | "compose_no_new_topic";

// Why the user can't send to `topic` in the channel `stream_id`,
// following the old web app's compose_validate.ts; undefined when
// they can. `known_topics` is the channel's topic history, or
// undefined while it is loading.
export function topic_blocked_reason(
    state: State,
    stream_id: number,
    topic: string,
    known_topics: string[] | undefined,
): TopicBlockedReason | undefined {
    const subscription = state.subscriptions.find(
        (subscription) => subscription.stream_id === stream_id,
    );
    if (subscription === undefined) {
        return undefined;
    }
    const can_create_topic = has_permission(state, subscription.can_create_topic_group);
    const is_known_topic =
        known_topics?.some((name) => name.toLowerCase() === topic.trim().toLowerCase()) ?? true;
    if (
        topic.trim() === "" &&
        (channel_topics_policy(state, subscription) === "disable_empty_topic" ||
            (!can_create_topic && !is_known_topic))
    ) {
        return "compose_topic_required";
    }
    if (!can_create_topic && !is_known_topic) {
        return "compose_no_new_topic";
    }
    return undefined;
}
