import * as z from "zod/mini";

import {api_delete, api_get, api_post} from "./api.ts";
import type {TypingSettings} from "./typing.ts";
import * as typing from "./typing.ts";

const user_schema = z.object({
    user_id: z.number(),
    email: z.string(),
    full_name: z.string(),
    avatar_url: z.nullable(z.string()),
    is_bot: z.boolean(),
    role: z.optional(z.number()),
    bot_owner_id: z.optional(z.nullable(z.number())),
});

// Who has a permission: a user group's id, or the members and
// subgroups of an unnamed group.
export const group_setting_schema = z.union([
    z.number(),
    z.object({direct_members: z.array(z.number()), direct_subgroups: z.array(z.number())}),
]);

export type GroupSettingValue = z.infer<typeof group_setting_schema>;

// The organization's settings for sending, editing, deleting and
// moving messages, and for creating channels and adding people to
// them, under their names in the API without the "realm_" prefix.
const message_permissions_schema = z.object({
    allow_message_editing: z.boolean(),
    message_content_edit_limit_seconds: z.nullable(z.number()),
    message_content_delete_limit_seconds: z.nullable(z.number()),
    move_messages_within_stream_limit_seconds: z.nullable(z.number()),
    move_messages_between_streams_limit_seconds: z.nullable(z.number()),
    can_delete_any_message_group: group_setting_schema,
    can_delete_own_message_group: group_setting_schema,
    can_move_messages_between_topics_group: group_setting_schema,
    can_move_messages_between_channels_group: group_setting_schema,
    can_resolve_topics_group: group_setting_schema,
    can_mention_many_users_group: group_setting_schema,
    direct_message_permission_group: group_setting_schema,
    topics_policy: z.string(),
    message_edit_history_visibility_policy: z.enum(["all", "moves", "none"]),
    can_add_subscribers_group: group_setting_schema,
    can_create_public_channel_group: group_setting_schema,
    can_create_private_channel_group: group_setting_schema,
    can_set_topics_policy_group: group_setting_schema,
});

export type MessagePermissions = z.infer<typeof message_permissions_schema>;

const subscription_schema = z.object({
    stream_id: z.number(),
    name: z.string(),
    description: z.string(),
    color: z.string(),
    pin_to_top: z.boolean(),
    is_muted: z.boolean(),
    // How this channel's notifications differ from the user's
    // settings; null follows them.
    desktop_notifications: z.nullable(z.boolean()),
    audible_notifications: z.nullable(z.boolean()),
    push_notifications: z.nullable(z.boolean()),
    email_notifications: z.nullable(z.boolean()),
    wildcard_mentions_notify: z.nullable(z.boolean()),
    invite_only: z.boolean(),
    is_archived: z.boolean(),
    is_recently_active: z.boolean(),
    folder_id: z.nullable(z.number()),
    can_add_subscribers_group: group_setting_schema,
    can_administer_channel_group: group_setting_schema,
    can_create_topic_group: group_setting_schema,
    can_delete_any_message_group: group_setting_schema,
    can_delete_own_message_group: group_setting_schema,
    can_move_messages_out_of_channel_group: group_setting_schema,
    can_move_messages_within_channel_group: group_setting_schema,
    can_resolve_topics_group: group_setting_schema,
    can_send_message_group: group_setting_schema,
    can_subscribe_group: group_setting_schema,
    topics_policy: z.optional(z.string()),
    subscriber_count: z.number(),
});

const channel_folder_schema = z.object({
    id: z.number(),
    name: z.string(),
    order: z.number(),
    is_archived: z.boolean(),
});

const user_group_schema = z.object({
    id: z.number(),
    name: z.string(),
    description: z.string(),
    is_system_group: z.boolean(),
    deactivated: z.optional(z.boolean()),
    members: z.array(z.number()),
    direct_subgroup_ids: z.array(z.number()),
    can_mention_group: group_setting_schema,
});

const realm_emoji_schema = z.object({
    id: z.string(),
    name: z.string(),
    source_url: z.string(),
    deactivated: z.boolean(),
});

const unread_ids_schema = z.array(z.number());

const user_topic_schema = z.object({
    stream_id: z.number(),
    topic_name: z.string(),
    visibility_policy: z.number(),
});

const presence_schema = z.object({
    active_timestamp: z.optional(z.number()),
    idle_timestamp: z.optional(z.number()),
});

const presences_schema = z.record(z.string(), presence_schema);

const saved_snippet_schema = z.object({
    id: z.number(),
    title: z.string(),
    content: z.string(),
    date_created: z.number(),
});

export type SavedSnippet = z.infer<typeof saved_snippet_schema>;

const scheduled_message_schema = z.intersection(
    z.object({
        scheduled_message_id: z.number(),
        content: z.string(),
        rendered_content: z.string(),
        scheduled_delivery_timestamp: z.number(),
        failed: z.boolean(),
    }),
    z.discriminatedUnion("type", [
        z.object({type: z.literal("private"), to: z.array(z.number())}),
        z.object({type: z.literal("stream"), to: z.number(), topic: z.string()}),
    ]),
);

export type ScheduledMessage = z.infer<typeof scheduled_message_schema>;

const reminder_schema = z.object({
    reminder_id: z.number(),
    content: z.string(),
    rendered_content: z.string(),
    scheduled_delivery_timestamp: z.number(),
    failed: z.boolean(),
    reminder_target_message_id: z.number(),
});

export type Reminder = z.infer<typeof reminder_schema>;

const user_status_schema = z.object({
    status_text: z.optional(z.string()),
    emoji_name: z.optional(z.string()),
    emoji_code: z.optional(z.string()),
    reaction_type: z.optional(z.string()),
});

export type UserStatus = z.infer<typeof user_status_schema>;

// The user's settings for notifications, under their names in the API.
export const NOTIFICATION_SETTING_NAMES = [
    "enable_desktop_notifications",
    "enable_sounds",
    "enable_stream_desktop_notifications",
    "enable_stream_audible_notifications",
    "wildcard_mentions_notify",
    "enable_followed_topic_desktop_notifications",
    "enable_followed_topic_audible_notifications",
    "enable_followed_topic_wildcard_mentions_notify",
    "pm_content_in_desktop_notifications",
] as const;

export type NotificationSettings = Record<(typeof NOTIFICATION_SETTING_NAMES)[number], boolean> & {
    notification_sound: string;
    // Which unread messages the browser tab's title counts.
    desktop_icon_count_display: number;
};

export type DisplaySettings = {
    font_size_px: number;
    line_height_percent: number;
    fluid_layout_width: boolean;
};

const register_schema = z.object({
    queue_id: z.string(),
    last_event_id: z.number(),
    user_id: z.number(),
    realm_name: z.string(),
    realm_icon_url: z.string(),
    realm_icon_source: z.string(),
    realm_video_chat_provider: z.number(),
    realm_available_video_chat_providers: z.record(
        z.string(),
        z.object({id: z.number(), name: z.string()}),
    ),
    realm_jitsi_server_url: z.nullable(z.string()),
    server_jitsi_server_url: z.nullable(z.string()),
    server_google_meet_app_internal: z.boolean(),
    has_google_meet_token: z.boolean(),
    has_webex_token: z.boolean(),
    has_zoom_token: z.boolean(),
    max_topic_length: z.number(),
    max_reminder_note_length: z.number(),
    max_message_length: z.number(),
    realm_allow_message_editing: z.boolean(),
    realm_enable_read_receipts: z.boolean(),
    realm_media_preview_size: z.number(),
    server_thumbnail_formats: z.array(
        z.object({
            name: z.string(),
            max_width: z.number(),
            format: z.string(),
            animated: z.boolean(),
        }),
    ),
    realm_moderation_request_channel_id: z.number(),
    server_report_message_types: z.array(z.object({key: z.string(), name: z.string()})),
    realm_message_content_edit_limit_seconds: z.nullable(z.number()),
    realm_message_content_delete_limit_seconds: z.nullable(z.number()),
    realm_move_messages_within_stream_limit_seconds: z.nullable(z.number()),
    realm_move_messages_between_streams_limit_seconds: z.nullable(z.number()),
    realm_can_delete_any_message_group: group_setting_schema,
    realm_can_delete_own_message_group: group_setting_schema,
    realm_create_multiuse_invite_group: group_setting_schema,
    can_invite_others_to_realm: z.boolean(),
    realm_can_move_messages_between_topics_group: group_setting_schema,
    realm_can_move_messages_between_channels_group: group_setting_schema,
    realm_can_resolve_topics_group: group_setting_schema,
    realm_can_mention_many_users_group: group_setting_schema,
    realm_direct_message_permission_group: group_setting_schema,
    realm_topics_policy: z.string(),
    realm_can_add_subscribers_group: group_setting_schema,
    realm_can_create_public_channel_group: group_setting_schema,
    realm_can_create_private_channel_group: group_setting_schema,
    realm_can_set_topics_policy_group: group_setting_schema,
    realm_message_edit_history_visibility_policy: z.enum(["all", "moves", "none"]),
    max_file_upload_size_mib: z.number(),
    presences: presences_schema,
    presence_last_update_id: z.number(),
    server_timestamp: z.number(),
    server_presence_ping_interval_seconds: z.number(),
    server_presence_offline_threshold_seconds: z.number(),
    server_typing_started_wait_period_milliseconds: z.number(),
    server_typing_stopped_wait_period_milliseconds: z.number(),
    server_typing_started_expiry_period_milliseconds: z.number(),
    user_settings: z.object({
        default_language: z.string(),
        emojiset: z.string(),
        starred_message_counts: z.boolean(),
        demote_inactive_streams: z.number(),
        web_stream_unreads_count_display_policy: z.number(),
        web_left_sidebar_show_channel_folders: z.boolean(),
        presence_enabled: z.boolean(),
        web_escape_navigates_to_home_view: z.boolean(),
        enter_sends: z.boolean(),
        web_mark_read_on_scroll_policy: z.number(),
        web_home_view: z.enum(["inbox", "recent_topics", "all_messages"]),
        send_private_typing_notifications: z.boolean(),
        send_stream_typing_notifications: z.boolean(),
        web_animate_image_previews: z.enum(["always", "on_hover", "never"]),
        enable_desktop_notifications: z.boolean(),
        enable_sounds: z.boolean(),
        enable_stream_desktop_notifications: z.boolean(),
        enable_stream_audible_notifications: z.boolean(),
        wildcard_mentions_notify: z.boolean(),
        enable_followed_topic_desktop_notifications: z.boolean(),
        enable_followed_topic_audible_notifications: z.boolean(),
        enable_followed_topic_wildcard_mentions_notify: z.boolean(),
        pm_content_in_desktop_notifications: z.boolean(),
        notification_sound: z.string(),
        desktop_icon_count_display: z.number(),
        web_font_size_px: z.number(),
        web_line_height_percent: z.number(),
        fluid_layout_width: z.boolean(),
    }),
    realm_users: z.array(user_schema),
    realm_user_groups: z.array(user_group_schema),
    realm_emoji: z.record(z.string(), realm_emoji_schema),
    cross_realm_bots: z.array(user_schema),
    subscriptions: z.array(subscription_schema),
    starred_messages: z.array(z.number()),
    muted_users: z.array(z.object({id: z.number(), timestamp: z.number()})),
    alert_words: z.array(z.string()),
    channel_folders: z.array(channel_folder_schema),
    scheduled_messages: z.array(scheduled_message_schema),
    reminders: z.array(reminder_schema),
    user_status: z.record(z.string(), user_status_schema),
    saved_snippets: z.array(saved_snippet_schema),
    recent_private_conversations: z.array(
        z.object({max_message_id: z.number(), user_ids: z.array(z.number())}),
    ),
    user_topics: z.array(user_topic_schema),
    unread_msgs: z.object({
        streams: z.array(
            z.object({
                stream_id: z.number(),
                topic: z.string(),
                unread_message_ids: unread_ids_schema,
            }),
        ),
        pms: z.array(z.object({other_user_id: z.number(), unread_message_ids: unread_ids_schema})),
        huddles: z.array(
            z.object({user_ids_string: z.string(), unread_message_ids: unread_ids_schema}),
        ),
        mentions: unread_ids_schema,
    }),
});

const submessage_schema = z.object({
    id: z.number(),
    message_id: z.number(),
    sender_id: z.number(),
    msg_type: z.string(),
    content: z.string(),
});

export type Submessage = z.infer<typeof submessage_schema>;

const reaction_schema = z.object({
    emoji_name: z.string(),
    emoji_code: z.string(),
    reaction_type: z.enum(["unicode_emoji", "realm_emoji", "zulip_extra_emoji"]),
    user_id: z.number(),
});

export type Reaction = z.infer<typeof reaction_schema>;

export const message_schema = z.object({
    id: z.number(),
    sender_id: z.number(),
    sender_full_name: z.string(),
    sender_email: z.string(),
    avatar_url: z.nullable(z.string()),
    content: z.string(),
    timestamp: z.number(),
    type: z.enum(["stream", "private"]),
    stream_id: z.optional(z.number()),
    subject: z.string(),
    display_recipient: z.union([z.string(), z.array(z.object({id: z.number()}))]),
    flags: z.optional(z.array(z.string())),
    // The data of polls and to-do lists, in the order they were sent.
    submessages: z.array(submessage_schema),
    // In search results, the content with the matching words highlighted.
    match_content: z.optional(z.string()),
    last_edit_timestamp: z.optional(z.number()),
    last_moved_timestamp: z.optional(z.number()),
    reactions: z.array(reaction_schema),
});

export type Message = z.infer<typeof message_schema>;
export type User = z.infer<typeof user_schema>;
export type UserGroup = z.infer<typeof user_group_schema>;
export type Subscription = z.infer<typeof subscription_schema>;
export type ChannelFolder = z.infer<typeof channel_folder_schema>;

const event_schema = z.discriminatedUnion("type", [
    z.object({
        type: z.literal("message"),
        id: z.number(),
        message: message_schema,
        flags: z.array(z.string()),
    }),
    z.object({
        type: z.literal("update_message_flags"),
        id: z.number(),
        op: z.enum(["add", "remove"]),
        flag: z.string(),
        messages: z.array(z.number()),
        all: z.optional(z.boolean()),
        message_details: z.optional(
            z.record(
                z.string(),
                z.object({
                    type: z.enum(["stream", "private"]),
                    stream_id: z.optional(z.number()),
                    topic: z.optional(z.string()),
                    user_ids: z.optional(z.array(z.number())),
                    mentioned: z.optional(z.boolean()),
                }),
            ),
        ),
    }),
    z.object({type: z.literal("user_topic"), id: z.number(), ...user_topic_schema.shape}),
    z.object({
        type: z.literal("subscription"),
        id: z.number(),
        op: z.string(),
        subscriptions: z.optional(z.array(z.unknown())),
        stream_id: z.optional(z.number()),
        property: z.optional(z.string()),
        value: z.optional(z.unknown()),
        stream_ids: z.optional(z.array(z.number())),
        user_ids: z.optional(z.array(z.number())),
    }),
    z.object({
        type: z.literal("stream"),
        id: z.number(),
        op: z.string(),
        stream_id: z.optional(z.number()),
        property: z.optional(z.string()),
        value: z.optional(z.unknown()),
    }),
    z.object({
        type: z.literal("channel_folder"),
        id: z.number(),
        op: z.string(),
        channel_folder: z.optional(channel_folder_schema),
        channel_folder_id: z.optional(z.number()),
        data: z.optional(
            z.object({name: z.optional(z.string()), is_archived: z.optional(z.boolean())}),
        ),
        order: z.optional(z.array(z.number())),
    }),
    z.object({
        type: z.literal("presence"),
        id: z.number(),
        presences: presences_schema,
    }),
    z.object({
        type: z.literal("user_settings"),
        id: z.number(),
        op: z.literal("update"),
        property: z.string(),
        value: z.unknown(),
    }),
    z.object({
        type: z.literal("muted_users"),
        id: z.number(),
        muted_users: z.array(z.object({id: z.number(), timestamp: z.number()})),
    }),
    z.object({
        type: z.literal("alert_words"),
        id: z.number(),
        alert_words: z.array(z.string()),
    }),
    z.object({
        type: z.literal("scheduled_messages"),
        id: z.number(),
        op: z.enum(["add", "update", "remove"]),
        scheduled_messages: z.optional(z.array(scheduled_message_schema)),
        scheduled_message: z.optional(scheduled_message_schema),
        scheduled_message_id: z.optional(z.number()),
    }),
    z.object({
        type: z.literal("user_status"),
        id: z.number(),
        user_id: z.number(),
        status_text: z.optional(z.string()),
        emoji_name: z.optional(z.string()),
        emoji_code: z.optional(z.nullable(z.string())),
        reaction_type: z.optional(z.nullable(z.string())),
    }),
    z.object({
        type: z.literal("reminders"),
        id: z.number(),
        op: z.enum(["add", "remove"]),
        reminders: z.optional(z.array(reminder_schema)),
        reminder_id: z.optional(z.number()),
    }),
    z.object({
        type: z.literal("saved_snippets"),
        id: z.number(),
        op: z.enum(["add", "update", "remove"]),
        saved_snippet: z.optional(saved_snippet_schema),
        saved_snippet_id: z.optional(z.number()),
    }),
    z.object({
        type: z.literal("submessage"),
        id: z.number(),
        message_id: z.number(),
        submessage_id: z.number(),
        sender_id: z.number(),
        msg_type: z.string(),
        content: z.string(),
    }),
    z.object({
        type: z.enum(["has_google_meet_token", "has_webex_token", "has_zoom_token"]),
        id: z.number(),
        value: z.boolean(),
    }),
    z.object({
        type: z.literal("realm"),
        id: z.number(),
        op: z.string(),
        property: z.optional(z.string()),
        value: z.optional(z.unknown()),
        data: z.optional(z.record(z.string(), z.unknown())),
    }),
    z.object({
        type: z.literal("realm_user"),
        id: z.number(),
        op: z.string(),
        person: z.object({
            user_id: z.number(),
            full_name: z.optional(z.string()),
            role: z.optional(z.number()),
        }),
    }),
    z.object({
        type: z.literal("update_message"),
        id: z.number(),
        message_id: z.number(),
        message_ids: z.array(z.number()),
        rendered_content: z.optional(z.string()),
        edit_timestamp: z.number(),
        rendering_only: z.optional(z.boolean()),
        // For moves: the old channel and topic, and the new ones.
        stream_id: z.optional(z.number()),
        new_stream_id: z.optional(z.number()),
        orig_subject: z.optional(z.string()),
        subject: z.optional(z.string()),
        propagate_mode: z.optional(z.string()),
    }),
    z.object({
        type: z.literal("reaction"),
        id: z.number(),
        op: z.enum(["add", "remove"]),
        message_id: z.number(),
        ...reaction_schema.shape,
    }),
    z.object({
        type: z.literal("delete_message"),
        id: z.number(),
        message_ids: z.array(z.number()),
    }),
    z.object({
        type: z.literal("user_group"),
        id: z.number(),
        op: z.string(),
        group: z.optional(user_group_schema),
        group_id: z.optional(z.number()),
        user_ids: z.optional(z.array(z.number())),
        direct_subgroup_ids: z.optional(z.array(z.number())),
        data: z.optional(
            z.object({
                name: z.optional(z.string()),
                deactivated: z.optional(z.boolean()),
                can_mention_group: z.optional(group_setting_schema),
            }),
        ),
    }),
    z.object({
        type: z.literal("typing"),
        id: z.number(),
        op: z.enum(["start", "stop"]),
        message_type: z.enum(["direct", "stream"]),
        sender: z.object({user_id: z.number()}),
        recipients: z.optional(z.array(z.object({user_id: z.number()}))),
        stream_id: z.optional(z.number()),
        topic: z.optional(z.string()),
    }),
    z.object({type: z.literal("heartbeat"), id: z.number()}),
]);

const events_response_schema = z.object({
    events: z.array(z.union([event_schema, z.object({type: z.string(), id: z.number()})])),
});

// A conversation is a channel topic or a direct message thread; its key
// is "channel:<stream id>:<topic>" or "dm:<sorted user ids>", where a
// direct message thread lists everyone in it except the current user.
export type Conversation =
    {type: "channel"; stream_id: number; topic: string} | {type: "dm"; user_ids: number[]};

export function conversation_key(conversation: Conversation): string {
    if (conversation.type === "channel") {
        return `channel:${conversation.stream_id}:${conversation.topic}`;
    }
    return `dm:${conversation.user_ids.join(",")}`;
}

export type OAuthCallProvider = "google_meet" | "webex" | "zoom";

export type VideoCalls = {
    provider: number;
    // The ids of the providers this server supports, by name.
    provider_ids: Map<string, number>;
    jitsi_server_url: string | null;
    google_meet_app_internal: boolean;
    // Whether the user has connected their account with each provider.
    has_token: Record<OAuthCallProvider, boolean>;
};

// What the server's rendered message HTML needs to show image
// previews, as in the old web app's thumbnail.ts.
export type MediaSettings = {
    // A percentage of the default preview height.
    media_preview_size: number;
    thumbnail_name: string;
    animated_thumbnail_name: string;
    animate_image_previews: "always" | "on_hover" | "never";
};

// Like the old web app, picks the thumbnail sizes closest to 840px
// wide, preferring webp.
function thumbnail_names(
    formats: {name: string; max_width: number; format: string; animated: boolean}[],
): {thumbnail_name: string; animated_thumbnail_name: string} {
    const format_preferences = ["webp", "jpg", "gif"];
    const rank = (format: string): number => {
        const index = format_preferences.indexOf(format);
        return index === -1 ? format_preferences.length : index;
    };
    const sorted = formats.toSorted((a, b) => {
        if (a.max_width !== b.max_width) {
            return Math.abs(a.max_width - 840) < Math.abs(b.max_width - 840) ? -1 : 1;
        }
        return rank(a.format) - rank(b.format);
    });
    return {
        thumbnail_name: sorted.find((format) => !format.animated)?.name ?? "",
        animated_thumbnail_name: sorted.find((format) => format.animated)?.name ?? "",
    };
}

export type State = {
    user_id: number;
    realm_name: string;
    // The organization's uploaded icon, if it has one.
    realm_icon_url: string | undefined;
    video_calls: VideoCalls;
    max_topic_length: number;
    max_reminder_note_length: number;
    // The user's display settings; see `apply_display_settings`.
    display: DisplaySettings;
    notification_settings: NotificationSettings;
    can_invite_others_to_realm: boolean;
    create_multiuse_invite_group: GroupSettingValue;
    max_message_length: number;
    max_file_upload_size_mib: number;
    language: string;
    emojiset: string;
    starred_message_counts: boolean;
    demote_inactive_streams: number;
    web_stream_unreads_count_display_policy: number;
    web_left_sidebar_show_channel_folders: boolean;
    web_escape_navigates_to_home_view: boolean;
    enter_sends: boolean;
    web_mark_read_on_scroll_policy: number;
    web_home_view: "inbox" | "recent_topics" | "all_messages";
    users: Map<number, User>;
    user_groups: UserGroup[];
    realm_emoji: z.infer<typeof realm_emoji_schema>[];
    subscriptions: Subscription[];
    channel_folders: Map<number, ChannelFolder>;
    // Unread message ids, by message id, with the conversation they belong to.
    unread: Map<number, Conversation>;
    // Unread messages that mention the current user, as counted by the
    // "Mentions" view of the old web app.
    unread_mentions: Set<number>;
    starred: Set<number>;
    muted_users: Set<number>;
    alert_words: string[];
    // Topic visibility policies, by "<stream id>:<topic>".
    user_topics: Map<string, number>;
    presence_enabled: boolean;
    presences: Map<number, z.infer<typeof presence_schema>>;
    presence_last_update_id: number;
    // Seconds to add to the local clock to get the server's clock.
    server_time_offset: number;
    presence_ping_interval_seconds: number;
    presence_offline_threshold_seconds: number;
    // The newest message id of each direct message conversation, by
    // conversation key.
    recent_dms: Map<string, {user_ids: number[]; max_message_id: number}>;
    // Whether the sidebar lists channels by their newest message, the
    // server's NOSA_SIDEBAR_RECENT_FIRST setting.
    sidebar_recent_first: boolean;
    // The newest message id known for each channel.
    channel_latest_message_ids: Map<number, number>;
    scheduled_messages: Map<number, ScheduledMessage>;
    reminders: Map<number, Reminder>;
    // What users have set as their status; users without one are absent.
    user_statuses: Map<number, UserStatus>;
    saved_snippets: Map<number, SavedSnippet>;
    typing: TypingSettings;
    message_permissions: MessagePermissions;
    enable_read_receipts: boolean;
    media: MediaSettings;
    // -1 when the organization has no moderation requests channel.
    moderation_request_channel_id: number;
    report_message_types: {key: string; name: string}[];
};

type MessageListener = (message: Message) => void;
export type MessageMove = {
    from: {stream_id: number; topic: string};
    to: {stream_id: number; topic: string};
    propagate_mode: string;
};
export type MessageUpdate =
    | {type: "update"; message_ids: number[]; changes: Partial<Message>; move?: MessageMove}
    | {type: "delete"; message_ids: number[]}
    | {type: "flag"; message_ids: number[]; op: "add" | "remove"; flag: string}
    | {type: "reaction"; message_ids: number[]; op: "add" | "remove"; reaction: Reaction};
type MessageUpdateListener = (update: MessageUpdate) => void;
type SubmessageListener = (submessage: Submessage) => void;

let state: State | undefined;
// The server's Jitsi server, used when the organization sets none.
let server_jitsi_server_url: string | null = null;
let version = 0;
const listeners = new Set<() => void>();
const message_listeners = new Set<MessageListener>();
const message_update_listeners = new Set<MessageUpdateListener>();
const submessage_listeners = new Set<SubmessageListener>();

function notify(): void {
    version += 1;
    for (const listener of listeners) {
        listener();
    }
}

export function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function get_version(): number {
    return version;
}

function note_channel_message(state: State, stream_id: number, message_id: number): void {
    if (message_id > (state.channel_latest_message_ids.get(stream_id) ?? 0)) {
        state.channel_latest_message_ids.set(stream_id, message_id);
    }
}

// Fills in each channel's newest message from its topics, as the old
// web app learns it from the messages it fetches, for the sidebar's
// order.
export async function load_channel_activity(): Promise<void> {
    if (state === undefined) {
        return;
    }
    const current = state;
    await Promise.all(
        current.subscriptions.map(async ({stream_id}) => {
            try {
                const topics = await fetch_topics(stream_id);
                for (const topic of topics) {
                    note_channel_message(current, stream_id, topic.max_id);
                }
            } catch {
                // The channel keeps its place by unread messages and name.
            }
        }),
    );
    notify();
}

export function get_state(): State | undefined {
    return state;
}

export function on_new_message(listener: MessageListener): () => void {
    message_listeners.add(listener);
    return () => message_listeners.delete(listener);
}

// For changes to messages that views may be showing.
export function on_message_update(listener: MessageUpdateListener): () => void {
    message_update_listeners.add(listener);
    return () => message_update_listeners.delete(listener);
}

function update_messages(update: MessageUpdate): void {
    for (const listener of message_update_listeners) {
        listener(update);
    }
}

// After the server rejects the user's account with a call provider.
export function forget_call_token(provider: OAuthCallProvider | undefined): void {
    if (state !== undefined && provider !== undefined) {
        state.video_calls.has_token[provider] = false;
        notify();
    }
}

export function on_submessage(listener: SubmessageListener): () => void {
    submessage_listeners.add(listener);
    return () => submessage_listeners.delete(listener);
}

export function dm_user_ids(user_ids: number[], my_user_id: number): number[] {
    const others = user_ids.filter((user_id) => user_id !== my_user_id);
    return (others.length > 0 ? others : [my_user_id]).toSorted((a, b) => a - b);
}

export function message_conversation(message: Message, my_user_id: number): Conversation {
    if (message.type === "stream" && message.stream_id !== undefined) {
        return {type: "channel", stream_id: message.stream_id, topic: message.subject};
    }
    const recipients = Array.isArray(message.display_recipient) ? message.display_recipient : [];
    return {
        type: "dm",
        user_ids: dm_user_ids(
            recipients.map((user) => user.id),
            my_user_id,
        ),
    };
}

// The channel permissions that the app reads, from the subscription
// object; changes come as stream events.
const channel_group_settings = [
    "can_add_subscribers_group",
    "can_administer_channel_group",
    "can_create_topic_group",
    "can_delete_any_message_group",
    "can_delete_own_message_group",
    "can_move_messages_out_of_channel_group",
    "can_move_messages_within_channel_group",
    "can_resolve_topics_group",
    "can_send_message_group",
    "can_subscribe_group",
] as const;

// Values of a topic's visibility_policy in the API.
export const TOPIC_MUTED = 1;
export const TOPIC_UNMUTED = 2;
export const TOPIC_FOLLOWED = 3;

function user_topic_key(stream_id: number, topic: string): string {
    return `${stream_id}:${topic}`;
}

export function topic_visibility_policy(state: State, stream_id: number, topic: string): number {
    return state.user_topics.get(user_topic_key(stream_id, topic)) ?? 0;
}

export function is_channel_muted(state: State, stream_id: number): boolean {
    return state.subscriptions.find((s) => s.stream_id === stream_id)?.is_muted ?? false;
}

// Whether the conversation's messages appear in the combined feed and
// count as unread there: direct messages, topics that are not muted in
// unmuted channels, and unmuted or followed topics in muted channels.
export function is_unmuted_conversation(state: State, conversation: Conversation): boolean {
    if (conversation.type === "dm") {
        return true;
    }
    const policy = topic_visibility_policy(state, conversation.stream_id, conversation.topic);
    if (is_channel_muted(state, conversation.stream_id)) {
        return policy === TOPIC_UNMUTED || policy === TOPIC_FOLLOWED;
    }
    return policy !== TOPIC_MUTED;
}

const MENTION_FLAGS = new Set([
    "mentioned",
    "stream_wildcard_mentioned",
    "topic_wildcard_mentioned",
]);

// Like the old web app, direct message conversations with only muted
// users are hidden from lists of conversations and from views of more
// than one conversation.
export function is_dm_with_only_muted_users(state: State, conversation: Conversation): boolean {
    return (
        conversation.type === "dm" &&
        conversation.user_ids.every((user_id) => state.muted_users.has(user_id))
    );
}

export function is_mention(flags: string[]): boolean {
    return flags.some((flag) => MENTION_FLAGS.has(flag));
}

// Whether the user is in the group or, recursively, in one of its
// subgroups.
export function is_user_in_group(state: State, group_id: number, user_id: number): boolean {
    const seen = new Set<number>();
    const pending = [group_id];
    while (pending.length > 0) {
        const id = pending.pop()!;
        const group = state.user_groups.find((user_group) => user_group.id === id);
        if (group === undefined || seen.has(id)) {
            continue;
        }
        seen.add(id);
        if (group.members.includes(user_id)) {
            return true;
        }
        pending.push(...group.direct_subgroup_ids);
    }
    return false;
}

function handle_event(event: z.infer<typeof event_schema>): void {
    if (state === undefined) {
        return;
    }
    switch (event.type) {
        case "message": {
            const message = {...event.message, flags: event.flags};
            const conversation = message_conversation(message, state.user_id);
            if (conversation.type === "dm") {
                state.recent_dms.set(conversation_key(conversation), {
                    user_ids: conversation.user_ids,
                    max_message_id: message.id,
                });
            } else {
                note_channel_message(state, conversation.stream_id, message.id);
            }
            if (!event.flags.includes("read")) {
                state.unread.set(message.id, conversation);
                // Wildcard mentions in muted conversations don't count.
                if (
                    event.flags.includes("mentioned") ||
                    (is_mention(event.flags) && is_unmuted_conversation(state, conversation))
                ) {
                    state.unread_mentions.add(message.id);
                }
            }
            for (const listener of message_listeners) {
                listener(message);
            }
            notify();
            break;
        }
        case "update_message_flags": {
            if (event.flag === "collapsed") {
                update_messages({
                    type: "flag",
                    message_ids: event.messages,
                    op: event.op,
                    flag: event.flag,
                });
                break;
            }
            if (event.flag === "read") {
                if (event.op === "add") {
                    if (event.all) {
                        state.unread.clear();
                        state.unread_mentions.clear();
                    }
                    for (const message_id of event.messages) {
                        state.unread.delete(message_id);
                        state.unread_mentions.delete(message_id);
                    }
                } else {
                    const message_details = Object.entries(event.message_details ?? {});
                    for (const [message_id, details] of message_details) {
                        state.unread.set(
                            Number(message_id),
                            details.type === "stream"
                                ? {
                                      type: "channel",
                                      stream_id: details.stream_id!,
                                      topic: details.topic!,
                                  }
                                : {
                                      type: "dm",
                                      user_ids: dm_user_ids(details.user_ids ?? [], state.user_id),
                                  },
                        );
                        if (details.mentioned) {
                            state.unread_mentions.add(Number(message_id));
                        }
                    }
                }
                notify();
            } else if (event.flag === "starred") {
                for (const message_id of event.messages) {
                    if (event.op === "add") {
                        state.starred.add(message_id);
                    } else {
                        state.starred.delete(message_id);
                    }
                }
                notify();
            }
            break;
        }
        case "muted_users": {
            state.muted_users = new Set(event.muted_users.map(({id}) => id));
            notify();
            break;
        }
        case "alert_words": {
            state.alert_words = event.alert_words;
            notify();
            break;
        }
        case "user_topic": {
            state.user_topics.set(
                user_topic_key(event.stream_id, event.topic_name),
                event.visibility_policy,
            );
            notify();
            break;
        }
        case "subscription": {
            handle_subscription_event(state, event);
            notify();
            break;
        }
        case "stream": {
            if (event.op === "update") {
                const {stream_id, property, value} = event;
                if (property === "name" && typeof value === "string") {
                    update_subscription(state, stream_id, {name: value});
                } else if (property === "description" && typeof value === "string") {
                    update_subscription(state, stream_id, {description: value});
                } else if (property === "is_archived" && typeof value === "boolean") {
                    update_subscription(state, stream_id, {is_archived: value});
                } else if (
                    property === "folder_id" &&
                    (typeof value === "number" || value === null)
                ) {
                    update_subscription(state, stream_id, {folder_id: value});
                } else if (
                    channel_group_settings.some((setting) => setting === property) &&
                    group_setting_schema.safeParse(value).success
                ) {
                    update_subscription(state, stream_id, {
                        [property!]: group_setting_schema.parse(value),
                    });
                }
                notify();
            }
            break;
        }
        case "presence": {
            merge_presences(state, event.presences);
            notify();
            break;
        }
        case "channel_folder": {
            handle_channel_folder_event(state, event);
            notify();
            break;
        }
        case "user_settings": {
            if (event.property === "default_language" && typeof event.value === "string") {
                state.language = event.value;
                notify();
                break;
            }
            if (
                event.property === "web_animate_image_previews" &&
                (event.value === "always" || event.value === "on_hover" || event.value === "never")
            ) {
                state.media = {...state.media, animate_image_previews: event.value};
                notify();
                break;
            }
            for (const name of NOTIFICATION_SETTING_NAMES) {
                if (event.property === name && typeof event.value === "boolean") {
                    state.notification_settings = {
                        ...state.notification_settings,
                        [name]: event.value,
                    };
                    notify();
                }
            }
            if (event.property === "notification_sound" && typeof event.value === "string") {
                state.notification_settings = {
                    ...state.notification_settings,
                    notification_sound: event.value,
                };
                notify();
            }
            if (
                event.property === "desktop_icon_count_display" &&
                typeof event.value === "number"
            ) {
                state.notification_settings = {
                    ...state.notification_settings,
                    desktop_icon_count_display: event.value,
                };
                notify();
            }
            if (typeof event.value === "number") {
                if (event.property === "web_font_size_px") {
                    state.display = {...state.display, font_size_px: event.value};
                    notify();
                } else if (event.property === "web_line_height_percent") {
                    state.display = {...state.display, line_height_percent: event.value};
                    notify();
                }
                break;
            }
            if (typeof event.value !== "boolean") {
                break;
            }
            switch (event.property) {
                case "fluid_layout_width":
                    state.display = {...state.display, fluid_layout_width: event.value};
                    notify();
                    break;
                case "enter_sends":
                    state.enter_sends = event.value;
                    notify();
                    break;
                case "send_private_typing_notifications":
                case "send_stream_typing_notifications":
                    state.typing[event.property] = event.value;
                    break;
                case "receives_typing_notifications":
                    if (!event.value) {
                        typing.clear();
                    }
                    break;
            }
            break;
        }
        case "typing": {
            const {op, sender, recipients, stream_id, topic} = event;
            if (event.message_type === "direct") {
                typing.handle_event(
                    {
                        op,
                        sender_id: sender.user_id,
                        message_type: "direct",
                        recipient_ids: (recipients ?? []).map((user) => user.user_id),
                    },
                    state.typing.started_expiry_period_ms,
                );
            } else if (stream_id !== undefined && topic !== undefined) {
                typing.handle_event(
                    {op, sender_id: sender.user_id, message_type: "stream", stream_id, topic},
                    state.typing.started_expiry_period_ms,
                );
            }
            break;
        }
        case "has_google_meet_token":
        case "has_webex_token":
        case "has_zoom_token": {
            const provider = (
                {
                    has_google_meet_token: "google_meet",
                    has_webex_token: "webex",
                    has_zoom_token: "zoom",
                } as const
            )[event.type];
            state.video_calls.has_token[provider] = event.value;
            notify();
            break;
        }
        case "realm": {
            // Changes to the message permissions come one at a time
            // ("update") or several together ("update_dict").
            const permission_changes = z
                .partial(message_permissions_schema)
                .safeParse(
                    event.op === "update_dict"
                        ? (event.data ?? {})
                        : event.property === undefined
                          ? {}
                          : {[event.property]: event.value},
                );
            if (permission_changes.success && Object.keys(permission_changes.data).length > 0) {
                Object.assign(state.message_permissions, permission_changes.data);
                notify();
            }
            if (event.op === "update_dict") {
                if (
                    event.property === "icon" &&
                    typeof event.data?.["icon_url"] === "string" &&
                    typeof event.data["icon_source"] === "string"
                ) {
                    state.realm_icon_url =
                        event.data["icon_source"] === "U" ? event.data["icon_url"] : undefined;
                    notify();
                }
                break;
            }
            if (event.op !== "update") {
                break;
            }
            if (event.property === "name" && typeof event.value === "string") {
                state.realm_name = event.value;
                notify();
                break;
            }
            if (event.property === "media_preview_size" && typeof event.value === "number") {
                state.media = {...state.media, media_preview_size: event.value};
                notify();
                break;
            }
            if (event.property === "enable_read_receipts" && typeof event.value === "boolean") {
                state.enable_read_receipts = event.value;
                notify();
                break;
            }
            if (
                event.property === "moderation_request_channel_id" &&
                typeof event.value === "number"
            ) {
                state.moderation_request_channel_id = event.value;
                notify();
                break;
            }
            if (event.property === "video_chat_provider" && typeof event.value === "number") {
                state.video_calls.provider = event.value;
                notify();
            } else if (event.property === "jitsi_server_url") {
                state.video_calls.jitsi_server_url =
                    typeof event.value === "string" ? event.value : server_jitsi_server_url;
                notify();
            }
            break;
        }
        case "realm_user": {
            const {user_id, full_name, role} = event.person;
            const user = state.users.get(user_id);
            if (event.op === "update" && user !== undefined) {
                state.users.set(user_id, {
                    ...user,
                    ...(full_name !== undefined && {full_name}),
                    ...(role !== undefined && {role}),
                });
                notify();
            }
            break;
        }
        case "update_message": {
            const {stream_id, orig_subject} = event;
            if (
                stream_id !== undefined &&
                (event.new_stream_id !== undefined || event.subject !== undefined)
            ) {
                const to = {
                    stream_id: event.new_stream_id ?? stream_id,
                    topic: event.subject ?? orig_subject ?? "",
                };
                for (const message_id of event.message_ids) {
                    if (state.unread.has(message_id)) {
                        state.unread.set(message_id, {type: "channel", ...to});
                    }
                }
                update_messages({
                    type: "update",
                    message_ids: event.message_ids,
                    changes: {
                        stream_id: to.stream_id,
                        subject: to.topic,
                        last_moved_timestamp: event.edit_timestamp,
                    },
                    move: {
                        from: {stream_id, topic: orig_subject ?? to.topic},
                        to,
                        propagate_mode: event.propagate_mode ?? "change_one",
                    },
                });
                notify();
            }
            if (event.rendered_content !== undefined) {
                update_messages({
                    type: "update",
                    message_ids: [event.message_id],
                    changes: {
                        content: event.rendered_content,
                        ...(!event.rendering_only && {last_edit_timestamp: event.edit_timestamp}),
                    },
                });
            }
            break;
        }
        case "reaction": {
            const {op, message_id, emoji_name, emoji_code, reaction_type, user_id} = event;
            update_messages({
                type: "reaction",
                message_ids: [message_id],
                op,
                reaction: {emoji_name, emoji_code, reaction_type, user_id},
            });
            break;
        }
        case "delete_message": {
            for (const message_id of event.message_ids) {
                state.unread.delete(message_id);
                state.unread_mentions.delete(message_id);
                state.starred.delete(message_id);
            }
            update_messages({type: "delete", message_ids: event.message_ids});
            notify();
            break;
        }
        case "saved_snippets": {
            if (event.saved_snippet !== undefined) {
                state.saved_snippets.set(event.saved_snippet.id, event.saved_snippet);
            }
            if (event.op === "remove" && event.saved_snippet_id !== undefined) {
                state.saved_snippets.delete(event.saved_snippet_id);
            }
            notify();
            break;
        }
        case "submessage": {
            const {submessage_id, message_id, sender_id, msg_type, content} = event;
            for (const listener of submessage_listeners) {
                listener({id: submessage_id, message_id, sender_id, msg_type, content});
            }
            break;
        }
        case "user_group": {
            handle_user_group_event(state, event);
            notify();
            break;
        }
        case "user_status": {
            const status = {...state.user_statuses.get(event.user_id)};
            if (event.status_text !== undefined) {
                status.status_text = event.status_text;
            }
            if (event.emoji_name !== undefined) {
                status.emoji_name = event.emoji_name;
                status.emoji_code = event.emoji_code ?? "";
                status.reaction_type = event.reaction_type ?? "unicode_emoji";
            }
            state.user_statuses.set(event.user_id, status);
            notify();
            break;
        }
        case "reminders": {
            const added_reminders = event.reminders ?? [];
            for (const reminder of added_reminders) {
                state.reminders.set(reminder.reminder_id, reminder);
            }
            if (event.op === "remove" && event.reminder_id !== undefined) {
                state.reminders.delete(event.reminder_id);
            }
            notify();
            break;
        }
        case "scheduled_messages": {
            for (const scheduled_message of [
                ...(event.scheduled_messages ?? []),
                ...(event.scheduled_message === undefined ? [] : [event.scheduled_message]),
            ]) {
                state.scheduled_messages.set(
                    scheduled_message.scheduled_message_id,
                    scheduled_message,
                );
            }
            if (event.op === "remove" && event.scheduled_message_id !== undefined) {
                state.scheduled_messages.delete(event.scheduled_message_id);
            }
            notify();
            break;
        }
    }
}

function merge_presences(state: State, presences: z.infer<typeof presences_schema>): void {
    for (const [user_id, presence] of Object.entries(presences)) {
        state.presences.set(Number(user_id), presence);
    }
}

export type PresenceStatus = "active" | "idle" | "offline";

// As in the old web app: users are active or idle if they reported
// so recently enough, and the current user always sees their own
// status from their presence_enabled setting.
export function presence_status(state: State, user_id: number): PresenceStatus {
    if (user_id === state.user_id) {
        return state.presence_enabled ? "active" : "offline";
    }
    const presence = state.presences.get(user_id);
    const now = Date.now() / 1000 + state.server_time_offset;
    const is_recent = (timestamp = 0): boolean =>
        now - timestamp < state.presence_offline_threshold_seconds;
    if (is_recent(presence?.active_timestamp)) {
        return "active";
    }
    if (is_recent(presence?.idle_timestamp)) {
        return "idle";
    }
    return "offline";
}

const presence_response_schema = z.object({
    presences: z.optional(presences_schema),
    server_timestamp: z.optional(z.number()),
    presence_last_update_id: z.optional(z.number()),
});

export async function send_presence(
    status: "active" | "idle",
    ping_only: boolean,
    new_user_input: boolean,
): Promise<void> {
    if (state === undefined) {
        return;
    }
    const data = presence_response_schema.parse(
        await api_post("users/me/presence", {
            status,
            ping_only,
            new_user_input,
            last_update_id: state.presence_last_update_id,
        }),
    );
    if (data.presences !== undefined) {
        merge_presences(state, data.presences);
    }
    if (data.server_timestamp !== undefined) {
        state.server_time_offset = data.server_timestamp - Date.now() / 1000;
    }
    if (data.presence_last_update_id !== undefined) {
        state.presence_last_update_id = data.presence_last_update_id;
    }
    // Statuses also change as time passes, so redraw after every ping.
    notify();
}

// Groups are replaced rather than changed in place, like subscriptions.
function handle_user_group_event(
    state: State,
    event: Extract<z.infer<typeof event_schema>, {type: "user_group"}>,
): void {
    if (event.op === "add" && event.group !== undefined) {
        state.user_groups = [...state.user_groups, event.group];
        return;
    }
    if (event.op === "remove") {
        state.user_groups = state.user_groups.filter((group) => group.id !== event.group_id);
        return;
    }
    const user_ids = event.user_ids ?? [];
    const subgroup_ids = event.direct_subgroup_ids ?? [];
    state.user_groups = state.user_groups.map((group) => {
        if (group.id !== event.group_id) {
            return group;
        }
        switch (event.op) {
            case "update":
                return {
                    ...group,
                    ...(event.data?.name !== undefined && {name: event.data.name}),
                    ...(event.data?.deactivated !== undefined && {
                        deactivated: event.data.deactivated,
                    }),
                    ...(event.data?.can_mention_group !== undefined && {
                        can_mention_group: event.data.can_mention_group,
                    }),
                };
            case "add_members":
                return {...group, members: [...group.members, ...user_ids]};
            case "remove_members":
                return {
                    ...group,
                    members: group.members.filter((user_id) => !user_ids.includes(user_id)),
                };
            case "add_subgroups":
                return {
                    ...group,
                    direct_subgroup_ids: [...group.direct_subgroup_ids, ...subgroup_ids],
                };
            case "remove_subgroups":
                return {
                    ...group,
                    direct_subgroup_ids: group.direct_subgroup_ids.filter(
                        (id) => !subgroup_ids.includes(id),
                    ),
                };
        }
        return group;
    });
}

// Folders are replaced rather than changed in place, like subscriptions.
function handle_channel_folder_event(
    state: State,
    event: Extract<z.infer<typeof event_schema>, {type: "channel_folder"}>,
): void {
    const folders = new Map(state.channel_folders);
    switch (event.op) {
        case "add":
            if (event.channel_folder !== undefined) {
                folders.set(event.channel_folder.id, event.channel_folder);
            }
            break;
        case "update": {
            const folder = folders.get(event.channel_folder_id ?? 0);
            if (folder !== undefined) {
                folders.set(folder.id, {
                    ...folder,
                    ...(event.data?.name !== undefined && {name: event.data.name}),
                    ...(event.data?.is_archived !== undefined && {
                        is_archived: event.data.is_archived,
                    }),
                });
            }
            break;
        }
        case "reorder": {
            const folder_ids = event.order ?? [];
            for (const [order, folder_id] of folder_ids.entries()) {
                const folder = folders.get(folder_id);
                if (folder !== undefined) {
                    folders.set(folder_id, {...folder, order});
                }
            }
            break;
        }
    }
    state.channel_folders = folders;
}

// Subscriptions are replaced rather than changed in place, so that
// components can memoize on the list.
function update_subscription(
    state: State,
    stream_id: number | undefined,
    changes: Partial<Subscription>,
): void {
    state.subscriptions = state.subscriptions.map((subscription) =>
        subscription.stream_id === stream_id ? {...subscription, ...changes} : subscription,
    );
}

function handle_subscription_event(
    state: State,
    event: Extract<z.infer<typeof event_schema>, {type: "subscription"}>,
): void {
    switch (event.op) {
        case "add": {
            const added = z.array(subscription_schema).parse(event.subscriptions ?? []);
            const added_ids = new Set(added.map((subscription) => subscription.stream_id));
            state.subscriptions = [
                ...state.subscriptions.filter(
                    (subscription) => !added_ids.has(subscription.stream_id),
                ),
                ...added,
            ];
            break;
        }
        case "remove": {
            const removed_ids = new Set(
                z
                    .array(z.object({stream_id: z.number()}))
                    .parse(event.subscriptions ?? [])
                    .map((subscription) => subscription.stream_id),
            );
            state.subscriptions = state.subscriptions.filter(
                (subscription) => !removed_ids.has(subscription.stream_id),
            );
            break;
        }
        case "peer_add":
        case "peer_remove": {
            const change = (event.user_ids ?? []).length * (event.op === "peer_add" ? 1 : -1);
            const stream_ids = event.stream_ids ?? [];
            for (const stream_id of stream_ids) {
                const subscription = state.subscriptions.find(
                    (subscription) => subscription.stream_id === stream_id,
                );
                if (subscription !== undefined) {
                    update_subscription(state, stream_id, {
                        subscriber_count: subscription.subscriber_count + change,
                    });
                }
            }
            break;
        }
        case "update": {
            const {stream_id, property, value} = event;
            if (
                (property === "is_muted" || property === "pin_to_top") &&
                typeof value === "boolean"
            ) {
                update_subscription(state, stream_id, {[property]: value});
            } else if (property === "color" && typeof value === "string") {
                update_subscription(state, stream_id, {color: value});
            } else if (
                notification_properties.some((name) => name === property) &&
                (typeof value === "boolean" || value === null)
            ) {
                update_subscription(state, stream_id, {[property!]: value});
            }
            break;
        }
    }
}

async function poll_events(queue_id: string, last_event_id: number): Promise<void> {
    for (;;) {
        try {
            const data = events_response_schema.parse(
                await api_get("events", {queue_id, last_event_id}),
            );
            for (const event of data.events) {
                last_event_id = Math.max(last_event_id, event.id);
                const parsed = event_schema.safeParse(event);
                if (parsed.success) {
                    handle_event(parsed.data);
                }
            }
        } catch {
            await new Promise((resolve) => setTimeout(resolve, 5000));
        }
    }
}

export async function load(): Promise<State> {
    const data = register_schema.parse(
        await api_post("register", {
            apply_markdown: true,
            client_gravatar: false,
            include_subscribers: false,
            client_capabilities: {
                notification_settings_null: false,
                simplified_presence_events: true,
                bulk_message_deletion: true,
                // The empty topic comes as "", which topic_name() shows
                // in the user's language, rather than as the
                // organization's English display name for it.
                empty_topic_name: true,
            },
            fetch_event_types: [
                "realm",
                "video_calls",
                "realm_user",
                "realm_user_groups",
                "realm_emoji",
                "subscription",
                "message",
                "update_message_flags",
                "user_settings",
                "starred_messages",
                "muted_users",
                "alert_words",
                "user_topic",
                "recent_private_conversations",
                "channel_folders",
                "presence",
                "scheduled_messages",
                "reminders",
                "user_status",
                "saved_snippets",
            ],
            event_types: [
                "message",
                "update_message_flags",
                "user_topic",
                "muted_users",
                "subscription",
                "stream",
                "channel_folder",
                "presence",
                "scheduled_messages",
                "reminders",
                "user_status",
                "user_settings",
                "submessage",
                "saved_snippets",
                "realm",
                "user_group",
                "typing",
                "realm_user",
                "update_message",
                "delete_message",
                "reaction",
                "has_google_meet_token",
                "has_webex_token",
                "has_zoom_token",
            ],
        }),
    );

    const unread = new Map<number, Conversation>();
    for (const {stream_id, topic, unread_message_ids} of data.unread_msgs.streams) {
        for (const message_id of unread_message_ids) {
            unread.set(message_id, {type: "channel", stream_id, topic});
        }
    }
    for (const {other_user_id, unread_message_ids} of data.unread_msgs.pms) {
        for (const message_id of unread_message_ids) {
            unread.set(message_id, {type: "dm", user_ids: [other_user_id]});
        }
    }
    for (const {user_ids_string, unread_message_ids} of data.unread_msgs.huddles) {
        const user_ids = dm_user_ids(user_ids_string.split(",").map(Number), data.user_id);
        for (const message_id of unread_message_ids) {
            unread.set(message_id, {type: "dm", user_ids});
        }
    }

    const channel_latest_message_ids = new Map<number, number>();
    for (const [message_id, conversation] of unread) {
        if (
            conversation.type === "channel" &&
            message_id > (channel_latest_message_ids.get(conversation.stream_id) ?? 0)
        ) {
            channel_latest_message_ids.set(conversation.stream_id, message_id);
        }
    }

    server_jitsi_server_url = data.server_jitsi_server_url;
    state = {
        sidebar_recent_first:
            document.querySelector<HTMLElement>("#moi-root")?.dataset["sidebarRecentFirst"] ===
            "true",
        channel_latest_message_ids,
        user_id: data.user_id,
        realm_name: data.realm_name,
        realm_icon_url: data.realm_icon_source === "U" ? data.realm_icon_url : undefined,
        video_calls: {
            provider: data.realm_video_chat_provider,
            provider_ids: new Map(
                Object.entries(data.realm_available_video_chat_providers).map(([name, {id}]) => [
                    name,
                    id,
                ]),
            ),
            jitsi_server_url: data.realm_jitsi_server_url ?? data.server_jitsi_server_url,
            google_meet_app_internal: data.server_google_meet_app_internal,
            has_token: {
                google_meet: data.has_google_meet_token,
                webex: data.has_webex_token,
                zoom: data.has_zoom_token,
            },
        },
        max_topic_length: data.max_topic_length,
        max_reminder_note_length: data.max_reminder_note_length,
        notification_settings: {
            enable_desktop_notifications: data.user_settings.enable_desktop_notifications,
            enable_sounds: data.user_settings.enable_sounds,
            enable_stream_desktop_notifications:
                data.user_settings.enable_stream_desktop_notifications,
            enable_stream_audible_notifications:
                data.user_settings.enable_stream_audible_notifications,
            wildcard_mentions_notify: data.user_settings.wildcard_mentions_notify,
            enable_followed_topic_desktop_notifications:
                data.user_settings.enable_followed_topic_desktop_notifications,
            enable_followed_topic_audible_notifications:
                data.user_settings.enable_followed_topic_audible_notifications,
            enable_followed_topic_wildcard_mentions_notify:
                data.user_settings.enable_followed_topic_wildcard_mentions_notify,
            pm_content_in_desktop_notifications:
                data.user_settings.pm_content_in_desktop_notifications,
            notification_sound: data.user_settings.notification_sound,
            desktop_icon_count_display: data.user_settings.desktop_icon_count_display,
        },
        display: {
            font_size_px: data.user_settings.web_font_size_px,
            line_height_percent: data.user_settings.web_line_height_percent,
            fluid_layout_width: data.user_settings.fluid_layout_width,
        },
        can_invite_others_to_realm: data.can_invite_others_to_realm,
        create_multiuse_invite_group: data.realm_create_multiuse_invite_group,
        max_message_length: data.max_message_length,
        max_file_upload_size_mib: data.max_file_upload_size_mib,
        language: data.user_settings.default_language,
        emojiset: data.user_settings.emojiset,
        starred_message_counts: data.user_settings.starred_message_counts,
        demote_inactive_streams: data.user_settings.demote_inactive_streams,
        web_stream_unreads_count_display_policy:
            data.user_settings.web_stream_unreads_count_display_policy,
        web_left_sidebar_show_channel_folders:
            data.user_settings.web_left_sidebar_show_channel_folders,
        presence_enabled: data.user_settings.presence_enabled,
        web_escape_navigates_to_home_view: data.user_settings.web_escape_navigates_to_home_view,
        enter_sends: data.user_settings.enter_sends,
        web_mark_read_on_scroll_policy: data.user_settings.web_mark_read_on_scroll_policy,
        web_home_view: data.user_settings.web_home_view,
        presences: new Map(
            Object.entries(data.presences).map(([user_id, presence]) => [
                Number(user_id),
                presence,
            ]),
        ),
        presence_last_update_id: data.presence_last_update_id,
        server_time_offset: data.server_timestamp - Date.now() / 1000,
        presence_ping_interval_seconds: data.server_presence_ping_interval_seconds,
        presence_offline_threshold_seconds: data.server_presence_offline_threshold_seconds,
        // System bots like Notification Bot send messages but are not
        // in the organization's user list.
        users: new Map(
            [...data.realm_users, ...data.cross_realm_bots].map((user) => [user.user_id, user]),
        ),
        user_groups: data.realm_user_groups,
        realm_emoji: Object.values(data.realm_emoji),
        subscriptions: data.subscriptions,
        channel_folders: new Map(data.channel_folders.map((folder) => [folder.id, folder])),
        unread,
        unread_mentions: new Set(data.unread_msgs.mentions),
        starred: new Set(data.starred_messages),
        muted_users: new Set(data.muted_users.map(({id}) => id)),
        alert_words: data.alert_words,
        user_topics: new Map(
            data.user_topics.map((user_topic) => [
                user_topic_key(user_topic.stream_id, user_topic.topic_name),
                user_topic.visibility_policy,
            ]),
        ),
        recent_dms: new Map(
            data.recent_private_conversations.map(({user_ids, max_message_id}) => {
                const conversation = {
                    type: "dm" as const,
                    user_ids: dm_user_ids(user_ids, data.user_id),
                };
                return [
                    conversation_key(conversation),
                    {user_ids: conversation.user_ids, max_message_id},
                ];
            }),
        ),
        saved_snippets: new Map(data.saved_snippets.map((snippet) => [snippet.id, snippet])),
        enable_read_receipts: data.realm_enable_read_receipts,
        media: {
            media_preview_size: data.realm_media_preview_size,
            animate_image_previews: data.user_settings.web_animate_image_previews,
            ...thumbnail_names(data.server_thumbnail_formats),
        },
        moderation_request_channel_id: data.realm_moderation_request_channel_id,
        report_message_types: data.server_report_message_types,
        message_permissions: {
            allow_message_editing: data.realm_allow_message_editing,
            message_content_edit_limit_seconds: data.realm_message_content_edit_limit_seconds,
            message_content_delete_limit_seconds: data.realm_message_content_delete_limit_seconds,
            move_messages_within_stream_limit_seconds:
                data.realm_move_messages_within_stream_limit_seconds,
            move_messages_between_streams_limit_seconds:
                data.realm_move_messages_between_streams_limit_seconds,
            can_delete_any_message_group: data.realm_can_delete_any_message_group,
            can_delete_own_message_group: data.realm_can_delete_own_message_group,
            can_move_messages_between_topics_group:
                data.realm_can_move_messages_between_topics_group,
            can_move_messages_between_channels_group:
                data.realm_can_move_messages_between_channels_group,
            can_resolve_topics_group: data.realm_can_resolve_topics_group,
            can_mention_many_users_group: data.realm_can_mention_many_users_group,
            direct_message_permission_group: data.realm_direct_message_permission_group,
            topics_policy: data.realm_topics_policy,
            message_edit_history_visibility_policy:
                data.realm_message_edit_history_visibility_policy,
            can_add_subscribers_group: data.realm_can_add_subscribers_group,
            can_create_public_channel_group: data.realm_can_create_public_channel_group,
            can_create_private_channel_group: data.realm_can_create_private_channel_group,
            can_set_topics_policy_group: data.realm_can_set_topics_policy_group,
        },
        typing: {
            send_private_typing_notifications: data.user_settings.send_private_typing_notifications,
            send_stream_typing_notifications: data.user_settings.send_stream_typing_notifications,
            started_wait_period_ms: data.server_typing_started_wait_period_milliseconds,
            stopped_wait_period_ms: data.server_typing_stopped_wait_period_milliseconds,
            started_expiry_period_ms: data.server_typing_started_expiry_period_milliseconds,
        },
        scheduled_messages: new Map(
            data.scheduled_messages.map((scheduled_message) => [
                scheduled_message.scheduled_message_id,
                scheduled_message,
            ]),
        ),
        reminders: new Map(data.reminders.map((reminder) => [reminder.reminder_id, reminder])),
        user_statuses: new Map(
            Object.entries(data.user_status).map(([user_id, status]) => [Number(user_id), status]),
        ),
    };
    void poll_events(data.queue_id, data.last_event_id);
    notify();
    return state;
}

// Stars, unstars, collapses or expands messages; the store and views
// follow the server's events.
export async function update_message_flag(
    message_ids: number[],
    flag: "starred" | "collapsed",
    op: "add" | "remove",
): Promise<void> {
    await api_post("messages/flags", {messages: message_ids, op, flag});
}

export async function fetch_messages(narrow: object[], num_before: number): Promise<Message[]> {
    const data = z.object({messages: z.array(message_schema)}).parse(
        await api_get("messages", {
            anchor: "newest",
            num_before,
            num_after: 0,
            narrow,
            apply_markdown: true,
            client_gravatar: false,
            allow_empty_topic_name: true,
        }),
    );
    return data.messages;
}

// The messages from the first one sent on or after `date`, as the old
// web app's "Scroll to date" loads them.
export async function fetch_messages_from_date(
    narrow: object[],
    date: string,
    num_after: number,
): Promise<Message[]> {
    const data = z.object({messages: z.array(message_schema)}).parse(
        await api_get("messages", {
            anchor: "date",
            anchor_date: date,
            num_before: 0,
            num_after,
            narrow,
            apply_markdown: true,
            client_gravatar: false,
            allow_empty_topic_name: true,
        }),
    );
    return data.messages;
}

// Follows, mutes or unmutes a topic, or sets it back to the channel's
// default with `policy` 0; the store follows the server's event.
export async function set_topic_visibility_policy(
    stream_id: number,
    topic: string,
    policy: number,
): Promise<void> {
    await api_post("user_topics", {stream_id, topic, visibility_policy: policy});
}

// Pins a channel to the top of the sidebar or mutes it; the store
// follows the server's subscription event.
export const notification_properties = [
    "desktop_notifications",
    "audible_notifications",
    "push_notifications",
    "email_notifications",
    "wildcard_mentions_notify",
] as const;

export async function set_subscription_property(
    stream_id: number,
    property: "pin_to_top" | "is_muted" | "color" | (typeof notification_properties)[number],
    value: boolean | string | null,
): Promise<void> {
    await api_post("users/me/subscriptions/properties", {
        subscription_data: [{stream_id, property, value}],
    });
}

export type ChannelInfo = {
    stream_id: number;
    name: string;
    description: string;
    invite_only: boolean;
    can_subscribe_group: GroupSettingValue;
    can_add_subscribers_group: GroupSettingValue;
};

// Every channel the user can see, subscribed or not.
export async function fetch_all_channels(): Promise<ChannelInfo[]> {
    const data = z
        .object({
            streams: z.array(
                z.object({
                    stream_id: z.number(),
                    name: z.string(),
                    description: z.string(),
                    invite_only: z.boolean(),
                    can_subscribe_group: group_setting_schema,
                    can_add_subscribers_group: group_setting_schema,
                }),
            ),
        })
        .parse(await api_get("streams"));
    return data.streams;
}

// The store follows the server's subscription events.
export async function join_channel(name: string): Promise<void> {
    await api_post("users/me/subscriptions", {subscriptions: [{name}]});
}

// Creates the channel with the user and `user_ids` subscribed, as
// the old web app's channel creation form does with its defaults;
// private channels share their history with new subscribers.
export async function create_channel({
    name,
    description,
    invite_only,
    user_ids,
    topics_policy,
}: {
    name: string;
    description: string;
    invite_only: boolean;
    user_ids: number[];
    topics_policy: "empty_topic_only" | "inherit";
}): Promise<void> {
    await api_post("users/me/subscriptions", {
        subscriptions: [{name, description}],
        invite_only,
        history_public_to_subscribers: true,
        announce: !invite_only,
        topics_policy: JSON.stringify(topics_policy),
        principals: user_ids,
    });
}

export async function add_subscribers(name: string, user_ids: number[]): Promise<void> {
    await api_post("users/me/subscriptions", {subscriptions: [{name}], principals: user_ids});
}

export async function fetch_subscribers(stream_id: number): Promise<number[]> {
    const data = z
        .object({subscribers: z.array(z.number())})
        .parse(await api_get(`streams/${stream_id}/members`));
    return data.subscribers;
}

export async function leave_channel(name: string): Promise<void> {
    await api_delete("users/me/subscriptions", {subscriptions: [name]});
}

export type Topic = {name: string; max_id: number};

export async function fetch_topics(stream_id: number): Promise<Topic[]> {
    const data = z
        .object({topics: z.array(z.object({name: z.string(), max_id: z.number()}))})
        .parse(await api_get(`users/me/${stream_id}/topics`, {allow_empty_topic_name: true}));
    return data.topics;
}
