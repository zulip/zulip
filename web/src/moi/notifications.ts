// Browser notifications, notification sounds and the unread count in
// the tab's title, following the old web app's message_notifications.ts
// and unread.ts.

import {conversation_route} from "./conversation.ts";
import {t} from "./i18n.ts";
import {parse_hash, route_hash} from "./route.ts";
import type {Message, NotificationSettings, State, Subscription} from "./store.ts";
import * as store from "./store.ts";

// Values of the "unread count badge" setting.
const COUNT_ALL_UNREAD = 1;
const COUNT_DMS_MENTIONS_FOLLOWED = 2;
const COUNT_DMS_MENTIONS = 3;

type StreamSetting = "desktop_notifications" | "audible_notifications" | "wildcard_mentions_notify";

// The user's setting for all channels that a channel's own setting
// overrides.
const general_setting = {
    desktop_notifications: "enable_stream_desktop_notifications",
    audible_notifications: "enable_stream_audible_notifications",
    wildcard_mentions_notify: "wildcard_mentions_notify",
} as const satisfies Record<StreamSetting, keyof NotificationSettings>;

function subscription_of(state: State, message: Message): Subscription | undefined {
    return state.subscriptions.find(({stream_id}) => stream_id === message.stream_id);
}

function receives_notifications(state: State, message: Message, setting: StreamSetting): boolean {
    const subscription = subscription_of(state, message);
    if (subscription === undefined) {
        return false;
    }
    const own_setting = subscription[setting];
    return own_setting ?? state.notification_settings[general_setting[setting]];
}

function is_mentioned(message: Message): boolean {
    return store.is_mention(message.flags ?? []);
}

function mentioned_me_directly(message: Message): boolean {
    return message.flags?.includes("mentioned") ?? false;
}

function has_alert_word(message: Message): boolean {
    return message.flags?.includes("has_alert_word") ?? false;
}

// Whether a message may notify at all, whatever the settings.
function is_notifiable(state: State, message: Message): boolean {
    if (message.sender_id === state.user_id || message.flags?.includes("read")) {
        return false;
    }
    if (state.muted_users.has(message.sender_id)) {
        return false;
    }
    if (mentioned_me_directly(message)) {
        return true;
    }
    if (message.type !== "stream" || message.stream_id === undefined) {
        return true;
    }
    const policy = store.topic_visibility_policy(state, message.stream_id, message.subject);
    if (policy === store.TOPIC_FOLLOWED) {
        return true;
    }
    if (policy === store.TOPIC_MUTED) {
        return false;
    }
    // In a muted channel, only an @all mention that the channel's own
    // setting asks for.
    if (store.is_channel_muted(state, message.stream_id) && policy !== store.TOPIC_UNMUTED) {
        return (
            is_mentioned(message) &&
            subscription_of(state, message)?.wildcard_mentions_notify === true
        );
    }
    return true;
}

// Whether to show a desktop notification (`kind` "desktop") or play
// the sound ("audible"), by the same rules for both.
function should_notify(state: State, message: Message, kind: "desktop" | "audible"): boolean {
    const settings = state.notification_settings;
    const stream_setting = kind === "desktop" ? "desktop_notifications" : "audible_notifications";
    const enabled =
        kind === "desktop" ? settings.enable_desktop_notifications : settings.enable_sounds;
    const followed_enabled =
        kind === "desktop"
            ? settings.enable_followed_topic_desktop_notifications
            : settings.enable_followed_topic_audible_notifications;
    if (kind === "audible" && settings.notification_sound === "none") {
        return false;
    }
    const is_stream = message.type === "stream" && message.stream_id !== undefined;
    if (is_stream && receives_notifications(state, message, stream_setting)) {
        return true;
    }
    const followed =
        is_stream &&
        message.stream_id !== undefined &&
        store.topic_visibility_policy(state, message.stream_id, message.subject) ===
            store.TOPIC_FOLLOWED;
    if (followed && followed_enabled) {
        return true;
    }
    if (!enabled) {
        return false;
    }
    if (!is_stream || has_alert_word(message) || mentioned_me_directly(message)) {
        return true;
    }
    if (
        is_mentioned(message) &&
        receives_notifications(state, message, "wildcard_mentions_notify")
    ) {
        return true;
    }
    return (
        is_mentioned(message) && followed && settings.enable_followed_topic_wildcard_mentions_notify
    );
}

// Whether the user is already looking at the message's conversation.
function is_in_view(state: State, message: Message): boolean {
    if (!document.hasFocus()) {
        return false;
    }
    const open = parse_hash(window.location.hash);
    const conversation = store.message_conversation(message, state.user_id);
    if (conversation.type === "channel") {
        return (
            open.view === "channel" &&
            open.stream_id === conversation.stream_id &&
            (open.topic === undefined || open.topic === conversation.topic)
        );
    }
    return (
        open.view === "dm" &&
        open.user_ids.toSorted((a, b) => a - b).join(",") ===
            conversation.user_ids.toSorted((a, b) => a - b).join(",")
    );
}

function plain_text(html: string): string {
    const text = new DOMParser().parseFromString(html, "text/html").body.textContent.trim();
    return text === "" ? t("notification_attachment") : text;
}

// The notifications on screen by their tag, with the message each one
// is about, so that they can be closed like in the old web app.
const open_notifications = new Map<string, {notification: Notification; message_id: number}>();

function close_notification(tag: string): void {
    open_notifications.get(tag)?.notification.close();
    open_notifications.delete(tag);
}

// Like the old web app, coming back to the window closes every
// notification, and a notification closes once its message is read,
// here or on another device.
export function close_notifications_on_focus(): void {
    window.addEventListener("focus", () => {
        for (const tag of open_notifications.keys()) {
            close_notification(tag);
        }
    });
}

export function close_read_notifications(state: State): void {
    for (const [tag, {message_id}] of open_notifications) {
        if (!state.unread.has(message_id)) {
            close_notification(tag);
        }
    }
}

function show_desktop_notification(state: State, message: Message): void {
    const conversation = store.message_conversation(message, state.user_id);
    const channel = message.type === "stream" ? subscription_of(state, message)?.name : undefined;
    const title =
        channel === undefined
            ? message.sender_full_name
            : `${message.sender_full_name} · #${channel} › ${message.subject || t("no_topic")}`;
    const body =
        message.type === "private" &&
        !state.notification_settings.pm_content_in_desktop_notifications
            ? t("notification_new_dm", {name: message.sender_full_name})
            : plain_text(message.content);
    // Notifications about one conversation replace each other.
    const tag = route_hash(conversation_route(conversation));
    const notification = new Notification(title, {
        body,
        tag,
        ...(message.avatar_url !== null && {icon: message.avatar_url}),
    });
    open_notifications.set(tag, {notification, message_id: message.id});
    notification.addEventListener("click", () => {
        window.focus();
        window.location.hash = tag;
        close_notification(tag);
    });
    notification.addEventListener("close", () => {
        if (open_notifications.get(tag)?.notification === notification) {
            open_notifications.delete(tag);
        }
    });
}

async function play_sound(name: string): Promise<void> {
    const audio = new Audio();
    const extension = audio.canPlayType("audio/ogg") === "" ? "mp3" : "ogg";
    audio.src = `/static/audio/notification_sounds/${name}.${extension}`;
    // Browsers refuse to play before the user has interacted with the page.
    try {
        await audio.play();
    } catch {
        // Nothing to do; the notification itself still shows.
    }
}

// Notifies about a message as the user's settings ask for.
export function notify_about_message(state: State, message: Message): void {
    if (!is_notifiable(state, message) || is_in_view(state, message)) {
        return;
    }
    if (
        should_notify(state, message, "desktop") &&
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
    ) {
        show_desktop_notification(state, message);
    }
    if (should_notify(state, message, "audible")) {
        void play_sound(state.notification_settings.notification_sound);
    }
}

// Whether any setting may show a desktop notification: besides the
// general one, followed topics and channels have their own.
function wants_desktop_notifications(state: State): boolean {
    const settings = state.notification_settings;
    return (
        settings.enable_desktop_notifications ||
        settings.enable_followed_topic_desktop_notifications ||
        settings.enable_stream_desktop_notifications ||
        state.subscriptions.some(({desktop_notifications}) => desktop_notifications === true)
    );
}

// Browsers only allow asking for permission after a user's action, so
// it is asked at the first click if the user wants notifications.
export function request_permission_on_first_click(get_state: () => State | undefined): void {
    function ask(): void {
        const state = get_state();
        if (
            state !== undefined &&
            wants_desktop_notifications(state) &&
            typeof Notification !== "undefined" &&
            Notification.permission === "default"
        ) {
            void Notification.requestPermission();
        }
    }
    document.addEventListener("click", ask, {once: true});
}

// The number of unread messages that `display`, by default the
// user's "unread count badge" setting, says to count.
export function unread_count(
    state: State,
    display = state.notification_settings.desktop_icon_count_display,
): number {
    let count = 0;
    for (const [message_id, conversation] of state.unread) {
        // Unread mentions include direct mentions in muted conversations.
        const mentioned = state.unread_mentions.has(message_id);
        if (!mentioned && !store.is_unmuted_conversation(state, conversation)) {
            continue;
        }
        const followed =
            conversation.type === "channel" &&
            store.topic_visibility_policy(state, conversation.stream_id, conversation.topic) ===
                store.TOPIC_FOLLOWED;
        if (
            display === COUNT_ALL_UNREAD ||
            conversation.type === "dm" ||
            mentioned ||
            (display === COUNT_DMS_MENTIONS_FOLLOWED && followed)
        ) {
            count += 1;
        }
    }
    return display === COUNT_ALL_UNREAD ||
        display === COUNT_DMS_MENTIONS_FOLLOWED ||
        display === COUNT_DMS_MENTIONS
        ? count
        : 0;
}

// The phone's tab bar counts every unread message the user would see,
// like the "Unread" filter, whatever the badge setting.
export function all_unread_count(state: State): number {
    return unread_count(state, COUNT_ALL_UNREAD);
}

export function tab_title(state: State): string {
    const count = unread_count(state);
    const title = `${state.realm_name} - Uway Chat`;
    return count > 0 ? `(${count}) ${title}` : title;
}
