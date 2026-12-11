"use strict";

const assert = require("node:assert/strict");

const {make_stream} = require("./lib/example_stream.cjs");
const {make_user} = require("./lib/example_user.cjs");
const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");
const {page_params} = require("./lib/zpage_params.cjs");

mock_esm("../src/electron_bridge");
const message_view = mock_esm("../src/message_view", {
    narrow_to_message_near() {},
});
mock_esm("../src/spoilers", {hide_spoilers_in_notification() {}});

const message_helper = zrequire("message_helper");
const message_store = zrequire("message_store");
const user_topics = zrequire("user_topics");
const stream_data = zrequire("stream_data");
const people = zrequire("people");

const desktop_notifications = zrequire("desktop_notifications");
const message_notifications = zrequire("message_notifications");
const {set_current_user} = zrequire("state_data");
const {initialize_user_settings} = zrequire("user_settings");

const current_user = {};
set_current_user(current_user);
const user_settings = {};
initialize_user_settings({user_settings});

// Not muted streams
const general = make_stream({
    subscribed: true,
    name: "general",
    stream_id: 10,
    is_muted: false,
    wildcard_mentions_notify: null,
});

// Muted streams
const muted = make_stream({
    subscribed: true,
    name: "muted",
    stream_id: 20,
    is_muted: true,
    wildcard_mentions_notify: null,
});

stream_data.add_sub_for_tests(general);
stream_data.add_sub_for_tests(muted);

user_topics.update_user_topics(
    general.stream_id,
    general.name,
    "muted topic",
    user_topics.all_visibility_policies.MUTED,
);

user_topics.update_user_topics(
    general.stream_id,
    general.name,
    "followed topic",
    user_topics.all_visibility_policies.FOLLOWED,
);

function test(label, f) {
    run_test(label, (helpers) => {
        helpers.override(current_user, "is_admin", false);
        page_params.realm_users = [];
        helpers.override(user_settings, "enable_followed_topic_desktop_notifications", true);
        helpers.override(user_settings, "enable_followed_topic_audible_notifications", true);
        helpers.override(user_settings, "enable_desktop_notifications", true);
        helpers.override(user_settings, "enable_sounds", true);
        helpers.override(user_settings, "enable_followed_topic_wildcard_mentions_notify", true);
        helpers.override(user_settings, "wildcard_mentions_notify", true);
        helpers.override(user_settings, "notification_sound", "ding");
        f(helpers);
    });
}

test("message_is_notifiable", ({override}) => {
    // A notification is sent if both message_is_notifiable(message)
    // and the appropriate should_send_*_notification function return
    // true.

    // Case 1: If the message was sent by this user,
    //  DO NOT notify the user
    // In this test, all other circumstances should trigger notification
    // EXCEPT sent_by_me, which should trump them
    let message = {
        id: muted.stream_id,
        content: "message number 1",
        sent_by_me: true,
        notification_sent: false,
        mentioned: true,
        mentioned_me_directly: true,
        type: "stream",
        stream_id: general.stream_id,
        topic: "whatever",
    };
    assert.equal(message_notifications.should_send_desktop_notification(message), true);
    assert.equal(message_notifications.should_send_audible_notification(message), true);
    // Not notifiable because it was sent by the current user
    assert.equal(message_notifications.message_is_notifiable(message), false);

    // Case 2: If the user has already been sent a notification about this message,
    //  DO NOT notify the user
    // In this test, all other circumstances should trigger notification
    // EXCEPT notification_sent, which should trump them
    // (ie: it mentions user, it's not muted, etc)
    message = {
        id: general.stream_id,
        content: "message number 2",
        sent_by_me: false,
        notification_sent: true,
        mentioned: true,
        mentioned_me_directly: true,
        type: "stream",
        stream_id: general.stream_id,
        topic: "whatever",
    };
    assert.equal(message_notifications.should_send_desktop_notification(message), true);
    assert.equal(message_notifications.should_send_audible_notification(message), true);
    assert.equal(message_notifications.message_is_notifiable(message), false);

    // Case 3: If a message mentions the user directly,
    //  DO notify the user
    // Mentioning trumps muting
    message = {
        id: 30,
        content: "message number 3",
        sent_by_me: false,
        notification_sent: false,
        mentioned: true,
        mentioned_me_directly: true,
        type: "stream",
        stream_id: muted.stream_id,
        topic: "topic_three",
    };
    assert.equal(message_notifications.should_send_desktop_notification(message), true);
    assert.equal(message_notifications.should_send_audible_notification(message), true);
    assert.equal(message_notifications.message_is_notifiable(message), true);

    // Case 4: If the message has been sent to a followed topic,
    // DO visually and audibly notify the user if 'enable_followed_topic_desktop_notifications'
    // and 'enable_followed_topic_audible_notifications' are enabled, respectively.
    // Messages to followed topics trumps muting
    message = {
        id: 30,
        content: "message number 3",
        sent_by_me: false,
        notification_sent: false,
        mentioned: false,
        mentioned_me_directly: false,
        type: "stream",
        stream_id: general.stream_id,
        topic: "followed topic",
    };
    assert.equal(message_notifications.should_send_desktop_notification(message), true);
    assert.equal(message_notifications.should_send_audible_notification(message), true);
    assert.equal(message_notifications.message_is_notifiable(message), true);

    // But not if 'enable_followed_topic_desktop_notifications'
    // and 'enable_followed_topic_audible_notifications' are disabled.
    override(user_settings, "enable_followed_topic_desktop_notifications", false);
    override(user_settings, "enable_followed_topic_audible_notifications", false);
    assert.equal(message_notifications.should_send_desktop_notification(message), false);
    assert.equal(message_notifications.should_send_audible_notification(message), false);
    assert.equal(message_notifications.message_is_notifiable(message), true);

    // Reset state
    override(user_settings, "enable_followed_topic_desktop_notifications", true);

    // Case 5:
    // Mentioning should trigger notification in unmuted topic
    message = {
        id: 40,
        content: "message number 4",
        sent_by_me: false,
        notification_sent: false,
        mentioned: true,
        mentioned_me_directly: true,
        type: "stream",
        stream_id: general.stream_id,
        topic: "vanilla",
    };
    assert.equal(message_notifications.should_send_desktop_notification(message), true);
    assert.equal(message_notifications.should_send_audible_notification(message), true);
    assert.equal(message_notifications.message_is_notifiable(message), true);

    // Case 6:
    // Wildcard mention should trigger notification in unmuted topic
    // if wildcard_mentions_notify
    message = {
        id: 40,
        content: "message number 4",
        sent_by_me: false,
        notification_sent: false,
        mentioned: true,
        mentioned_me_directly: false,
        type: "stream",
        stream_id: general.stream_id,
        topic: "vanilla",
    };
    assert.equal(message_notifications.should_send_desktop_notification(message), true);
    assert.equal(message_notifications.should_send_audible_notification(message), true);
    assert.equal(message_notifications.message_is_notifiable(message), true);

    // But not if it's disabled
    override(user_settings, "wildcard_mentions_notify", false);
    assert.equal(message_notifications.should_send_desktop_notification(message), false);
    assert.equal(message_notifications.should_send_audible_notification(message), false);
    assert.equal(message_notifications.message_is_notifiable(message), true);

    // And the stream-level setting overrides the global setting
    general.wildcard_mentions_notify = true;
    assert.equal(message_notifications.should_send_desktop_notification(message), true);
    assert.equal(message_notifications.should_send_audible_notification(message), true);
    assert.equal(message_notifications.message_is_notifiable(message), true);

    // Reset state
    override(user_settings, "wildcard_mentions_notify", true);
    general.wildcard_mentions_notify = null;

    // Case 7: If a message is in a muted stream
    //  and does not mention the user DIRECTLY (i.e. wildcard mention),
    //  DO NOT notify the user
    message = {
        id: 50,
        content: "message number 5",
        sent_by_me: false,
        notification_sent: false,
        mentioned: true,
        mentioned_me_directly: false,
        type: "stream",
        stream_id: muted.stream_id,
        topic: "whatever",
    };
    assert.equal(message_notifications.should_send_desktop_notification(message), true);
    assert.equal(message_notifications.should_send_audible_notification(message), true);
    assert.equal(message_notifications.message_is_notifiable(message), false);

    // Case 8: If a message is in a muted stream
    //  and has a wildcard mention with channel-specific wildcard_mentions_notify=true,
    //  DO notify the user (channel-specific setting overrides channel muting)
    muted.wildcard_mentions_notify = true;
    message = {
        id: 50,
        content: "message number 5a",
        sent_by_me: false,
        notification_sent: false,
        mentioned: true,
        mentioned_me_directly: false,
        type: "stream",
        stream_id: muted.stream_id,
        topic: "whatever",
    };
    assert.equal(message_notifications.message_is_notifiable(message), true);
    assert.equal(message_notifications.should_send_desktop_notification(message), true);
    assert.equal(message_notifications.should_send_audible_notification(message), true);

    // Reset state
    muted.wildcard_mentions_notify = null;

    // Case 9: If a message is in a muted stream
    //  and does mention the user DIRECTLY,
    //  DO notify the user
    message = {
        id: 50,
        content: "message number 5",
        sent_by_me: false,
        notification_sent: false,
        mentioned: true,
        mentioned_me_directly: true,
        type: "stream",
        stream_id: muted.stream_id,
        topic: "whatever",
    };
    assert.equal(message_notifications.should_send_desktop_notification(message), true);
    assert.equal(message_notifications.should_send_audible_notification(message), true);
    assert.equal(message_notifications.message_is_notifiable(message), true);

    // Case 10: If a message is in a muted topic
    //  and does not mention the user DIRECTLY (i.e. wildcard mention),
    //  DO NOT notify the user
    message = {
        id: 50,
        content: "message number 6",
        sent_by_me: false,
        notification_sent: false,
        mentioned: true,
        mentioned_me_directly: false,
        type: "stream",
        stream_id: general.stream_id,
        topic: "muted topic",
    };
    assert.equal(message_notifications.should_send_desktop_notification(message), true);
    assert.equal(message_notifications.should_send_audible_notification(message), true);
    assert.equal(message_notifications.message_is_notifiable(message), false);

    // Case 11:
    // For wildcard mentions, even with channel-specific
    // wildcard_mentions_notify=True, muted topics suppress notifications.
    message = {
        id: 50,
        content: "message number 6",
        sent_by_me: false,
        notification_sent: false,
        mentioned: true,
        mentioned_me_directly: false,
        type: "stream",
        stream_id: general.stream_id,
        topic: "muted topic",
    };
    assert.equal(message_notifications.message_is_notifiable(message), false);
    assert.equal(message_notifications.should_send_desktop_notification(message), true);
    assert.equal(message_notifications.should_send_audible_notification(message), true);

    // Case 12:
    // Wildcard mentions in a followed topic with 'wildcard_mentions_notify',
    // 'enable_followed_topic_desktop_notifications',
    // 'enable_followed_topic_audible_notifications' disabled and
    // 'enable_followed_topic_wildcard_mentions_notify' enabled;
    // DO visually and audibly notify the user
    override(user_settings, "wildcard_mentions_notify", false);
    override(user_settings, "enable_followed_topic_desktop_notifications", false);
    override(user_settings, "enable_followed_topic_audible_notifications", false);
    message = {
        id: 50,
        content: "message number 5",
        sent_by_me: false,
        notification_sent: false,
        mentioned: true,
        mentioned_me_directly: false,
        type: "stream",
        stream_id: general.stream_id,
        topic: "followed topic",
    };
    assert.equal(message_notifications.should_send_desktop_notification(message), true);
    assert.equal(message_notifications.should_send_audible_notification(message), true);
    assert.equal(message_notifications.message_is_notifiable(message), true);

    // But not if 'enable_followed_topic_wildcard_mentions_notify' is disabled
    override(user_settings, "enable_followed_topic_wildcard_mentions_notify", false);
    assert.equal(message_notifications.should_send_desktop_notification(message), false);
    assert.equal(message_notifications.should_send_audible_notification(message), false);
    assert.equal(message_notifications.message_is_notifiable(message), true);

    // Reset state
    override(user_settings, "wildcard_mentions_notify", true);
    override(user_settings, "enable_followed_topic_desktop_notifications", true);
    override(user_settings, "enable_followed_topic_audible_notifications", true);
    override(user_settings, "enable_followed_topic_wildcard_mentions_notify", true);

    // Case 13: If `None` is selected as the notification sound, send no
    // audible notification, no matter what other user configurations are.
    message = {
        id: 50,
        content: "message number 7",
        sent_by_me: false,
        notification_sent: false,
        mentioned: true,
        mentioned_me_directly: true,
        type: "stream",
        stream_id: general.stream_id,
        topic: "whatever",
    };
    override(user_settings, "notification_sound", "none");
    assert.equal(message_notifications.should_send_desktop_notification(message), true);
    assert.equal(message_notifications.should_send_audible_notification(message), false);
    assert.equal(message_notifications.message_is_notifiable(message), true);

    // Reset state
    override(user_settings, "notification_sound", "ding");

    // If none of the above cases apply
    // (ie: topic is not muted, message does not mention user,
    //  no notification sent before, message not sent by user),
    // return true to pass it to notifications settings, which will return false.
    message = {
        id: 60,
        content: "message number 8",
        sent_by_me: false,
        notification_sent: false,
        mentioned: false,
        mentioned_me_directly: false,
        type: "stream",
        stream_id: general.stream_id,
        topic: "whatever",
    };
    assert.equal(message_notifications.should_send_desktop_notification(message), false);
    assert.equal(message_notifications.should_send_audible_notification(message), false);
    assert.equal(message_notifications.message_is_notifiable(message), true);
});

test("basic_notifications", () => {
    const $emoji_stub = $.create("emoji-stub");
    $emoji_stub.set_matches("img", false);
    $emoji_stub.set_contents([]);
    const $katex_stub = $.set_results("katex-stub", []);
    $("<div>").set_find_results(".emoji", $emoji_stub);
    $("<div>").set_find_results("span.katex", $katex_stub);
    $("<div>").set_children([]);
    $("<div>").text("@Prem, please check your application.");
    $("#user-notification-sound-audio")[0].play = async () => {};

    let n; // Object for storing all notification data for assertions.
    let last_closed_message_id = null;
    let last_shown_message_id = null;

    // Notifications API stub
    class StubNotification {
        static permission = "granted";

        constructor(_title, {icon, body, tag}) {
            this.icon = icon;
            this.body = body;
            this.tag = tag;
            // properties for testing.
            this.tests = {
                shown: false,
            };
            last_shown_message_id = this.tag;
        }

        addEventListener() {}

        close() {
            last_closed_message_id = this.tag;
        }
    }

    desktop_notifications.set_notification_api(StubNotification);

    const jesse = make_user({
        email: "jesse@example.com",
        full_name: "Jesse Pinkman",
        user_id: 1,
    });
    const gus = make_user({
        email: "gus@example.com",
        full_name: "Gus Fring",
        user_id: 2,
    });
    const walter = make_user({
        email: "walter@example.com",
        full_name: "Walter White",
        user_id: 3,
    });
    people.add_active_user(jesse);
    people.add_active_user(gus);
    people.add_active_user(walter);

    const stream_message_1 = {
        id: 1000,
        content: "@-mentions the user",
        avatar_url: "url",
        sent_by_me: false,
        sender_id: jesse.user_id,
        sender_full_name: jesse.full_name,
        notification_sent: false,
        mentioned_me_directly: true,
        type: "stream",
        stream_id: general.stream_id,
        topic: "whatever",
    };

    const stream_message_2 = {
        id: 1500,
        avatar_url: "url",
        content: "@-mentions the user",
        sent_by_me: false,
        sender_id: gus.user_id,
        sender_full_name: gus.full_name,
        notification_sent: false,
        mentioned_me_directly: true,
        type: "stream",
        stream_id: general.stream_id,
        topic: "lunch",
    };

    const direct_message = {
        id: 2000,
        content: "direct message",
        avatar_url: "url",
        sent_by_me: false,
        sender_id: gus.user_id,
        sender_full_name: gus.full_name,
        notification_sent: false,
        type: "private",
        to_user_ids: `${gus.user_id},${walter.user_id}`,
        display_recipient: [
            {id: gus.user_id, full_name: gus.full_name, email: gus.email},
            {id: walter.user_id, full_name: walter.full_name, email: walter.email},
        ],
        display_reply_to: `${gus.full_name}, ${walter.full_name}`,
    };

    const test_notification_message = {
        id: 3000,
        type: "test-notification",
        sender_email: "notification-bot@zulip.com",
        sender_full_name: "Notification Bot",
        display_reply_to: "Notification Bot",
        content: "test notification",
        unread: true,
    };

    // Send notification.
    message_notifications.process_notification(stream_message_1);
    n = desktop_notifications.get_notifications();
    assert.equal(n.has("channel:1:10:whatever"), true);
    assert.equal(n.size, 1);
    assert.equal(last_shown_message_id, stream_message_1.id.toString());

    // Remove notification.
    desktop_notifications.close_notification(stream_message_1.id);
    n = desktop_notifications.get_notifications();
    assert.equal(n.has("channel:1:10:whatever"), false);
    assert.equal(n.size, 0);
    assert.equal(last_closed_message_id, stream_message_1.id.toString());

    // Send notification.
    stream_message_1.id = 1001;
    message_notifications.process_notification(stream_message_1);
    n = desktop_notifications.get_notifications();
    assert.equal(n.has("channel:1:10:whatever"), true);
    assert.equal(n.size, 1);
    assert.equal(last_shown_message_id, stream_message_1.id.toString());

    // Process same message again. Notification count shouldn't increase.
    stream_message_1.id = 1002;
    message_notifications.process_notification(stream_message_1);
    n = desktop_notifications.get_notifications();
    assert.equal(n.has("channel:1:10:whatever"), true);
    assert.equal(n.size, 1);
    assert.equal(last_shown_message_id, stream_message_1.id.toString());

    // Send another message. Notification count should increase.
    message_notifications.process_notification(stream_message_2);
    n = desktop_notifications.get_notifications();
    assert.equal(n.has("channel:2:10:lunch"), true);
    assert.equal(n.has("channel:1:10:whatever"), true);
    assert.equal(n.size, 2);
    assert.equal(last_shown_message_id, stream_message_2.id.toString());

    // Remove notifications.
    desktop_notifications.close_notification(stream_message_1.id);
    desktop_notifications.close_notification(stream_message_2.id);
    n = desktop_notifications.get_notifications();
    assert.equal(n.has("channel:1:10:whatever"), false);
    assert.equal(n.size, 0);
    assert.equal(last_closed_message_id, stream_message_2.id.toString());

    message_notifications.process_notification(direct_message);
    n = desktop_notifications.get_notifications();
    assert.equal(n.has("dm:2,3"), true);
    assert.equal(n.size, 1);
    desktop_notifications.close_notification(direct_message.id);

    message_notifications.process_notification(test_notification_message);
    n = desktop_notifications.get_notifications();
    assert.equal(n.has("test:Notification Bot"), true);
    assert.equal(n.size, 1);
    desktop_notifications.close_notification(test_notification_message.id);

    // Without the browser's permission, no notification is shown.
    StubNotification.permission = "denied";
    message_notifications.process_notification(stream_message_1);
    n = desktop_notifications.get_notifications();
    assert.equal(n.size, 0);
});

test("personal_mention_desktop_alerts_and_delivery", ({override}) => {
    const $emoji_stub = $.create("emoji-stub");
    $emoji_stub.set_matches("img", false);
    $emoji_stub.set_contents([]);
    const $katex_stub = $.set_results("katex-stub", []);
    $("<div>").set_find_results(".emoji", $emoji_stub);
    $("<div>").set_find_results("span.katex", $katex_stub);
    $("<div>").set_children([]);
    $("<div>").text("@Prem, please check your application.");
    $("#user-notification-sound-audio")[0].play = async () => {};

    message_store.clear_for_testing();
    desktop_notifications.get_notifications().clear();

    const prem = make_user({
        email: "prem@example.com",
        full_name: "Prem",
        user_id: 99,
    });
    const mentor = make_user({
        email: "mentor@example.com",
        full_name: "Mentor",
        user_id: 100,
    });
    const classmate = make_user({
        email: "classmate@example.com",
        full_name: "Classmate",
        user_id: 101,
    });
    people.add_active_user(prem);
    people.add_active_user(mentor);
    people.add_active_user(classmate);
    people.initialize_current_user(prem.user_id);
    override(current_user, "user_id", prem.user_id);
    override(current_user, "full_name", prem.full_name);

    const development = make_stream({
        subscribed: true,
        name: "development",
        stream_id: 30,
        is_muted: false,
        desktop_notifications: false,
        wildcard_mentions_notify: false,
    });
    const announcements = make_stream({
        subscribed: true,
        name: "announcements",
        stream_id: 31,
        is_muted: false,
        desktop_notifications: true,
        wildcard_mentions_notify: false,
    });
    const muted_channel = make_stream({
        subscribed: true,
        name: "muted-channel",
        stream_id: 32,
        is_muted: true,
        desktop_notifications: false,
        wildcard_mentions_notify: false,
    });
    const unsubscribed_channel = make_stream({
        subscribed: false,
        name: "public-other",
        stream_id: 33,
        is_muted: false,
        desktop_notifications: true,
        wildcard_mentions_notify: false,
    });
    stream_data.add_sub_for_tests(development);
    stream_data.add_sub_for_tests(announcements);
    stream_data.add_sub_for_tests(muted_channel);
    stream_data.add_sub_for_tests(unsubscribed_channel);

    user_topics.update_user_topics(
        development.stream_id,
        development.name,
        "GSoC applications",
        user_topics.all_visibility_policies.MUTED,
        1,
    );
    user_topics.update_user_topics(
        development.stream_id,
        development.name,
        "Mentors",
        user_topics.all_visibility_policies.FOLLOWED,
        1,
    );

    const constructed_notifications = [];
    class RecordingNotification {
        static permission = "granted";

        constructor(title, options) {
            this.title = title;
            this.options = options;
            this.tag = options.tag;
            this.closed = false;
            this.listeners = new Map();
            constructed_notifications.push(this);
        }

        addEventListener(type, listener) {
            const list = this.listeners.get(type) ?? [];
            list.push(listener);
            this.listeners.set(type, list);
        }

        dispatch(type) {
            const listeners = this.listeners.get(type) ?? [];
            for (const listener of listeners) {
                listener();
            }
        }

        close() {
            this.closed = true;
            this.dispatch("close");
        }
    }

    desktop_notifications.set_notification_api(RecordingNotification);

    let window_focused = false;
    override(window, "focus", () => {
        window_focused = true;
    });

    function make_server_stream_message({
        id,
        sender = mentor,
        stream = development,
        topic = "GSoC applications",
        content = "<p><span class='user-mention' data-user-id='99'>@Prem</span>, please check your application.</p>",
        flags = ["mentioned"],
    }) {
        return message_helper.process_new_server_message({
            id,
            sender_id: sender.user_id,
            sender_full_name: sender.full_name,
            sender_email: sender.email,
            display_recipient: stream.name,
            stream_id: stream.stream_id,
            topic,
            type: "stream",
            content,
            flags,
            reactions: [],
            submessages: [],
            avatar_url: `/avatar/${sender.user_id}`,
        });
    }

    // Isolate triggers: channel alerts off unless set on stream, mentions on, followed off.
    override(user_settings, "enable_stream_desktop_notifications", false);
    override(user_settings, "enable_followed_topic_desktop_notifications", false);
    override(user_settings, "enable_desktop_notifications", true);
    override(user_settings, "wildcard_mentions_notify", false);
    override(user_settings, "enable_followed_topic_wildcard_mentions_notify", false);

    // Case 2: Muted topic, channel alerts off, mentions on.
    let summary = message_notifications.get_personal_mention_desktop_alert_summary(
        development.stream_id,
        "GSoC applications",
    );
    assert.equal(summary.allowed_in_zulip, true);
    assert.equal(summary.status_text, "translated: On in Zulip");
    assert.equal(
        summary.reason_text,
        "translated: This topic is muted, but personal mentions can still alert you. You have desktop alerts enabled for mentions.",
    );
    assert.equal(summary.browser_warning_text, undefined);
    // Computing the summary must never construct a popup.
    assert.equal(constructed_notifications.length, 0);

    const case2_message = make_server_stream_message({id: 5001});
    message_notifications.received_messages([case2_message]);
    assert.equal(constructed_notifications.length, 1);
    assert.equal(constructed_notifications[0].title, "Mentor (#development > GSoC applications)");
    assert.equal(
        constructed_notifications[0].options.body,
        "@Prem, please check your application.",
    );

    // Case 8: Click the real popup and inspect navigation target.
    const narrowed_calls = [];
    override(message_view, "narrow_to_message_near", (msg, trigger) => {
        narrowed_calls.push({msg, trigger});
    });
    constructed_notifications[0].dispatch("click");
    assert.equal(constructed_notifications[0].closed, true);
    assert.equal(window_focused, true);
    assert.deepEqual(narrowed_calls, [{msg: case2_message, trigger: "notification"}]);
    assert.equal(desktop_notifications.get_notifications().size, 0);

    // Case 7: Already read or already notified produces no additional popup.
    const already_read_message = make_server_stream_message({
        id: 5002,
        flags: ["read", "mentioned"],
    });
    message_notifications.received_messages([already_read_message]);
    assert.equal(constructed_notifications.length, 1);

    // Re-processing the same message (now notification_sent === true) does not notify again.
    message_notifications.received_messages([case2_message]);
    assert.equal(constructed_notifications.length, 1);

    const already_notified_message = make_server_stream_message({id: 5003});
    already_notified_message.notification_sent = true;
    message_notifications.received_messages([already_notified_message]);
    assert.equal(constructed_notifications.length, 1);

    // Own-message guard: a direct mention sent by current user does not notify.
    const own_mention = make_server_stream_message({id: 5004, sender: prem});
    message_notifications.received_messages([own_mention]);
    assert.equal(constructed_notifications.length, 1);

    // Case 6: Wrong target, plain-text @, and wildcard mention do not qualify as personal mention.
    const mention_someone_else = make_server_stream_message({
        id: 5005,
        content: "<p><span class='user-mention' data-user-id='101'>@Classmate</span> hi</p>",
        flags: [],
    });
    const plain_text_at = make_server_stream_message({
        id: 5006,
        content: "<p>@Prem please check</p>",
        flags: [],
    });
    const wildcard_in_muted = make_server_stream_message({
        id: 5007,
        content: "<p><span class='user-mention' data-user-id='*'>@all</span> check</p>",
        flags: ["stream_wildcard_mentioned"],
    });
    const plain_text_unmuted = make_server_stream_message({
        id: 5008,
        topic: "general discussion",
        content: "<p>@Prem please check</p>",
        flags: [],
    });
    const wildcard_unmuted_off = make_server_stream_message({
        id: 5009,
        topic: "general discussion",
        content: "<p><span class='user-mention' data-user-id='*'>@all</span> check</p>",
        flags: ["stream_wildcard_mentioned"],
    });
    message_notifications.received_messages([
        mention_someone_else,
        plain_text_at,
        wildcard_in_muted,
        plain_text_unmuted,
        wildcard_unmuted_off,
    ]);
    assert.equal(constructed_notifications.length, 1);

    // Case 5: Browser blocks popups (permission denied).
    RecordingNotification.permission = "denied";
    summary = message_notifications.get_personal_mention_desktop_alert_summary(
        development.stream_id,
        "GSoC applications",
    );
    assert.equal(summary.allowed_in_zulip, true);
    assert.equal(summary.status_text, "translated: On in Zulip");
    assert.equal(
        summary.browser_warning_text,
        "translated: Your browser is blocking desktop notifications.",
    );
    const blocked_message = make_server_stream_message({id: 5010});
    message_notifications.received_messages([blocked_message]);
    assert.equal(constructed_notifications.length, 1);
    RecordingNotification.permission = "granted";

    // Case 3: Muted topic, mentions off.
    override(user_settings, "enable_desktop_notifications", false);
    summary = message_notifications.get_personal_mention_desktop_alert_summary(
        development.stream_id,
        "GSoC applications",
    );
    assert.equal(summary.allowed_in_zulip, false);
    assert.equal(summary.status_text, "translated: Off");
    assert.equal(
        summary.reason_text,
        "translated: This topic is muted, and desktop alerts for mentions and for this channel are off.",
    );
    assert.equal(summary.browser_warning_text, undefined);
    const muted_mentions_off_msg = make_server_stream_message({id: 5011});
    message_notifications.received_messages([muted_mentions_off_msg]);
    assert.equal(constructed_notifications.length, 1);

    // Case 4: Other trigger qualifies (unmuted channel with desktop alerts on, mentions off).
    summary = message_notifications.get_personal_mention_desktop_alert_summary(
        announcements.stream_id,
        "Release",
    );
    assert.equal(summary.allowed_in_zulip, true);
    assert.equal(summary.status_text, "translated: On in Zulip");
    assert.equal(
        summary.reason_text,
        "translated: Desktop alerts for mentions are off, but you have desktop alerts enabled for all messages in this channel.",
    );
    const channel_trigger_msg = make_server_stream_message({
        id: 5012,
        stream: announcements,
        topic: "Release",
    });
    message_notifications.received_messages([channel_trigger_msg]);
    assert.equal(constructed_notifications.length, 2);
    assert.equal(constructed_notifications[1].title, "Mentor (#announcements > Release)");
    desktop_notifications.close_notification(channel_trigger_msg.id);

    // Also test global stream desktop setting fallback & followed-topic trigger.
    override(user_settings, "enable_followed_topic_desktop_notifications", true);
    summary = message_notifications.get_personal_mention_desktop_alert_summary(
        development.stream_id,
        "Mentors",
    );
    assert.equal(summary.allowed_in_zulip, true);
    assert.equal(summary.status_text, "translated: On in Zulip");
    assert.equal(
        summary.reason_text,
        "translated: You follow this topic. Desktop alerts for mentions are off, but you have desktop alerts enabled for followed topics.",
    );
    const followed_trigger_msg = make_server_stream_message({
        id: 5013,
        stream: development,
        topic: "Mentors",
    });
    message_notifications.received_messages([followed_trigger_msg]);
    assert.equal(constructed_notifications.length, 3);
    desktop_notifications.close_notification(followed_trigger_msg.id);

    // Case 9: Switching across topics with different effective settings.
    override(user_settings, "enable_desktop_notifications", true);
    const muted_channel_summary = message_notifications.get_personal_mention_desktop_alert_summary(
        muted_channel.stream_id,
        "Any topic",
    );
    assert.equal(muted_channel_summary.allowed_in_zulip, true);
    assert.equal(
        muted_channel_summary.reason_text,
        "translated: This channel is muted, but personal mentions can still alert you. You have desktop alerts enabled for mentions.",
    );

    const unsubscribed_summary = message_notifications.get_personal_mention_desktop_alert_summary(
        unsubscribed_channel.stream_id,
        "Welcome",
    );
    assert.equal(unsubscribed_summary.allowed_in_zulip, false);
    assert.equal(unsubscribed_summary.status_text, "translated: Off");
});
