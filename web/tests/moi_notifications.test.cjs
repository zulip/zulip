"use strict";

const assert = require("node:assert/strict");

const {set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const shown = [];
class FakeNotification {
    static permission = "granted";
    listeners = {};
    closed = false;
    constructor(title, options) {
        this.title = title;
        this.tag = options.tag;
        shown.push(this);
    }
    addEventListener(name, listener) {
        this.listeners[name] = listener;
    }
    close() {
        this.closed = true;
        this.listeners.close?.();
    }
}
set_global("Notification", FakeNotification);
set_global("document", {hasFocus: () => false});
set_global(
    "DOMParser",
    class {
        parseFromString(html) {
            return {body: {textContent: html}};
        }
    },
);
const window_listeners = {};
window.addEventListener = (name, listener) => {
    window_listeners[name] = listener;
};
window.location = {hash: "#inbox"};

const {
    all_unread_count,
    close_notifications_on_focus,
    close_read_notifications,
    notify_about_message,
    unread_count,
} = zrequire("moi/notifications");

const TOPIC_MUTED = 1;

const COUNT_ALL_UNREAD = 1;
const COUNT_DMS_MENTIONS = 3;
const COUNT_NONE = 4;

const general = 10;
const muted_channel = 30;

function make_state({display, unread, unread_mentions = [], user_topics = []}) {
    return {
        user_id: 1,
        subscriptions: [
            {stream_id: general, is_muted: false},
            {stream_id: muted_channel, is_muted: true},
        ],
        notification_settings: {desktop_icon_count_display: display},
        unread: new Map(unread),
        unread_mentions: new Set(unread_mentions),
        user_topics: new Map(
            user_topics.map(([stream_id, topic, policy]) => [`${stream_id}:${topic}`, policy]),
        ),
    };
}

function channel(stream_id, topic) {
    return {type: "channel", stream_id, topic};
}

run_test("unread_count", () => {
    const unread = [
        [1, channel(general, "plain")],
        [2, channel(general, "muted topic")],
        [3, channel(muted_channel, "any")],
        [4, {type: "dm", user_ids: [2]}],
        [5, channel(muted_channel, "any")],
        [6, channel(general, "muted topic")],
    ];
    const options = {
        unread,
        unread_mentions: [5, 6],
        user_topics: [[general, "muted topic", TOPIC_MUTED]],
    };

    // Direct mentions count even in muted channels and topics.
    assert.equal(unread_count(make_state({...options, display: COUNT_ALL_UNREAD})), 4);
    assert.equal(unread_count(make_state({...options, display: COUNT_DMS_MENTIONS})), 3);
    assert.equal(unread_count(make_state({...options, display: COUNT_NONE})), 0);

    // The phone's tab bar ignores the badge setting.
    assert.equal(all_unread_count(make_state({...options, display: COUNT_NONE})), 4);
});

run_test("closing notifications", () => {
    function dm(id, sender_id) {
        return {
            id,
            type: "private",
            sender_id,
            sender_full_name: `User ${sender_id}`,
            display_recipient: [{id: 1}, {id: sender_id}],
            subject: "",
            content: "hi",
            avatar_url: null,
            flags: [],
        };
    }
    const state = {
        ...make_state({
            display: COUNT_ALL_UNREAD,
            unread: [
                [7, {type: "dm", user_ids: [2]}],
                [8, {type: "dm", user_ids: [3]}],
            ],
        }),
        muted_users: new Set(),
        notification_settings: {
            enable_desktop_notifications: true,
            enable_sounds: false,
            notification_sound: "none",
            pm_content_in_desktop_notifications: true,
        },
    };
    close_notifications_on_focus();
    notify_about_message(state, dm(7, 2));
    notify_about_message(state, dm(8, 3));
    assert.equal(shown.length, 2);
    const [from_2, from_3] = shown;

    // Reading a message, here or elsewhere, closes its notification.
    state.unread.delete(7);
    close_read_notifications(state);
    assert.ok(from_2.closed);
    assert.ok(!from_3.closed);

    // Coming back to the window closes the rest.
    window_listeners.focus();
    assert.ok(from_3.closed);
});
