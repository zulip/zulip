"use strict";

const assert = require("node:assert/strict");

const {make_stream} = require("./lib/example_stream.cjs");
const {make_user} = require("./lib/example_user.cjs");
const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");
const blueslip = require("./lib/zblueslip.cjs");
const {$} = require("./lib/zjquery.cjs");

mock_esm("../src/electron_bridge");
mock_esm("../src/spoilers", {hide_spoilers_in_notification() {}});
const channel = mock_esm("../src/channel");
const settings_data = mock_esm("../src/settings_data", {
    user_can_access_all_other_users: () => true,
});
const message_viewport = mock_esm("../src/message_viewport", {
    // By default, the user isn't watching the message feed and can't see the message.
    viewport_is_visible_and_focused: () => false,
    is_message_visible: () => false,
    is_message_on_screen: (message) =>
        message_viewport.viewport_is_visible_and_focused() &&
        message_viewport.is_message_visible(message.id, false),
});
const message_lists = mock_esm("../src/message_lists", {current: undefined});
const left_sidebar_navigation_area = mock_esm("../src/left_sidebar_navigation_area", {
    update_my_reactions_row() {},
});
const emoji_frequency = mock_esm("../src/emoji_frequency", {
    update_emoji_frequency_on_add_reaction_event() {},
    update_emoji_frequency_on_remove_reaction_event() {},
});
const message_events = mock_esm("../src/message_events", {
    update_views_filtered_on_message_property() {},
});

const message_view = mock_esm("../src/message_view", {
    narrow_to_message_near() {},
});

const desktop_notifications = zrequire("desktop_notifications");
const {Filter} = zrequire("filter");
const message_helper = zrequire("message_helper");
const message_store = zrequire("message_store");
const muted_users = zrequire("muted_users");
const people = zrequire("people");
const reaction_events = zrequire("reaction_events");
const reaction_notifications = zrequire("reaction_notifications");
const new_reactions = zrequire("new_reactions");
const reactions = zrequire("reactions");
const stream_data = zrequire("stream_data");
const user_topics = zrequire("user_topics");
const {set_current_user, set_realm} = zrequire("state_data");
const {initialize_user_settings} = zrequire("user_settings");

set_realm({});
const current_user = {user_id: 1};
set_current_user(current_user);
people.initialize_current_user(current_user.user_id);
const user_settings = {};
initialize_user_settings({user_settings});

const me = make_user({user_id: current_user.user_id, full_name: "Me Myself"});
const alice = make_user({user_id: 2, full_name: "Alice"});
const bob = make_user({user_id: 3, full_name: "Bob"});
const cindy = make_user({user_id: 4, full_name: "Cindy"});
const muted_reactor = make_user({user_id: 5, full_name: "Muted"});
for (const user of [me, alice, bob, cindy, muted_reactor]) {
    people.add_active_user(user);
}

const inaccessible_user_id = 99;

const general = make_stream({name: "general", stream_id: 10, is_muted: false});
const muted = make_stream({name: "muted", stream_id: 20, is_muted: true});
stream_data.add_sub_for_tests(general);
stream_data.add_sub_for_tests(muted);

for (const [stream, topic, visibility_policy] of [
    [general, "muted topic", user_topics.all_visibility_policies.MUTED],
    [muted, "unmuted topic", user_topics.all_visibility_policies.UNMUTED],
    [muted, "followed topic", user_topics.all_visibility_policies.FOLLOWED],
]) {
    user_topics.update_user_topics(stream.stream_id, stream.name, topic, visibility_policy);
}

let notices;

function test(label, f) {
    run_test(label, (helpers) => {
        notices = stub_notification_api();
        stub_message_content_parsing();
        message_store.clear_for_testing();
        reaction_events.clear_for_testing();
        desktop_notifications.notice_memory.clear();
        muted_users.set_muted_users([]);
        new_reactions.mark_all_new_reactions_as_seen();
        helpers.override_rewire(reactions, "add_reaction", noop, {unused: false});
        helpers.override_rewire(reactions, "remove_reaction", noop, {unused: false});
        helpers.override(user_settings, "enable_reaction_desktop_notifications", true);
        helpers.override(user_settings, "enable_reaction_audible_notifications", false);
        helpers.override(user_settings, "notification_sound", "ding");
        f(helpers);
    });
}

const tada = {reaction_type: "unicode_emoji", emoji_name: "tada", emoji_code: "1f389"};
const thumbs_up = {reaction_type: "unicode_emoji", emoji_name: "thumbs_up", emoji_code: "1f44d"};
const realm_tada = {reaction_type: "realm_emoji", emoji_name: "tada", emoji_code: "5"};
// A newer realm emoji that reused the name of the one above.
const newer_realm_tada = {reaction_type: "realm_emoji", emoji_name: "tada", emoji_code: "9"};
// Absent from `emoji.emojis_by_name`, but can still receive new votes.
const deactivated_realm_emoji = {
    reaction_type: "realm_emoji",
    emoji_name: "deactivated_custom",
    emoji_code: "1234",
};
const invalid_unicode_emoji = {
    reaction_type: "unicode_emoji",
    emoji_name: "bogus",
    emoji_code: "not-a-codepoint",
};

function reaction_event(message_id, user_id, emoji = tada) {
    // Only reactions to the current user's own messages can notify.
    return {message_id, message_sender_id: current_user.user_id, user_id, ...emoji};
}

function added(event) {
    return {...event, op: "add"};
}

function retracted(event) {
    return {...event, op: "remove"};
}

function received_reaction(event) {
    reaction_events.received_reactions([added(event)]);
}

function removed_reaction(event) {
    reaction_events.received_reactions([retracted(event)]);
}

function stub_notification_api(permission = "granted") {
    // `permission` may be a function, called on each read.
    const notices = {
        last_title: undefined,
        last_body: undefined,
        last_icon: undefined,
        last_tag: undefined,
        title_by_tag: new Map(),
        closed_tags: [],
        shown_count: 0,
        close_handlers: new Map(),
        click_handlers_by_tag: new Map(),
    };

    class StubNotification {
        constructor(title, {icon, body, tag}) {
            this.tag = tag;
            notices.last_title = title;
            notices.last_body = body;
            notices.last_icon = icon;
            notices.last_tag = tag;
            notices.title_by_tag.set(tag, title);
            notices.shown_count += 1;
        }

        static get permission() {
            return typeof permission === "function" ? permission() : permission;
        }

        addEventListener(type, handler) {
            if (type === "close") {
                notices.close_handlers.set(this, handler);
            } else if (type === "click") {
                notices.click_handlers_by_tag.set(this.tag, handler);
            }
        }

        close() {
            notices.closed_tags.push(this.tag);
            // Some implementations dispatch the close event synchronously.
            notices.close_handlers.get(this)();
        }
    }

    desktop_notifications.set_notification_api(StubNotification);
    return notices;
}

function viewport_showing(...visible_message_ids) {
    const visible = new Set(visible_message_ids);
    return (message_id) => visible.has(message_id);
}

function stub_message_content_parsing() {
    // Notification bodies are built by parsing HTML with jQuery, which is stubbed here.
    const $emoji_stub = $.create("emoji-stub");
    $emoji_stub.set_matches("img", false);
    $emoji_stub.set_contents([]);
    const $katex_stub = $.set_results("katex-stub", []);
    $("<div>").set_find_results(".emoji", $emoji_stub);
    $("<div>").set_find_results("span.katex", $katex_stub);
    $("<div>").set_children([]);
}

function my_channel_message(id) {
    return {
        id,
        type: "stream",
        content: "<p>my channel message</p>",
        stream_id: general.stream_id,
        topic: "whatever",
    };
}

function raw_message(id, topic = "whatever") {
    return {
        avatar_url: "https://example.com/avatar.png",
        client: "website",
        content: "<p>a message</p>",
        content_type: "text/html",
        display_recipient: general.name,
        id,
        is_me_message: false,
        reactions: [],
        sender_email: me.email,
        sender_full_name: me.full_name,
        sender_id: current_user.user_id,
        submessages: [],
        timestamp: 1000,
        flags: ["read"],
        type: "stream",
        stream_id: general.stream_id,
        topic,
        topic_links: [],
    };
}

function cache_message(id, {topic, dm_recipient} = {}) {
    const message = raw_message(id, topic);
    if (dm_recipient !== undefined) {
        message.type = "private";
        message.display_recipient = [me, dm_recipient].map((user) => ({...user, id: user.user_id}));
    }
    message_helper.process_new_server_message(message);
}

function serve_fetched_messages(override) {
    override(channel, "get", (opts) => {
        const message_ids = JSON.parse(opts.data.message_ids);
        opts.success({messages: message_ids.map((id) => raw_message(id))});
    });
}

function capture_fetches(override) {
    const fetches = [];
    override(channel, "get", (opts) => {
        fetches.push(opts);
    });
    return fetches;
}

function record_applied_reactions(override_rewire) {
    // Only a cached message has anything to apply a reaction to.
    const applied = [];
    for (const [op, func_name] of [
        ["add", "add_reaction"],
        ["remove", "remove_reaction"],
    ]) {
        override_rewire(reactions, func_name, (event) => {
            if (message_store.get(event.message_id) !== undefined) {
                applied.push([op, event.user_id]);
            }
        });
    }
    return applied;
}

function count_sounds(override) {
    override(user_settings, "enable_reaction_audible_notifications", true);
    const sounds = {played: 0};
    $("#user-notification-sound-audio")[0].play = async () => {
        sounds.played += 1;
    };
    return sounds;
}

function react(message, user_id, emoji = tada) {
    reaction_notifications.process_notification(message, [
        reaction_event(message.id, user_id, emoji),
    ]);
}

test("reaction_is_notifiable honors muted channels and topics", () => {
    const cases = [
        // A topic's own visibility overrides a muted channel.
        {stream: muted, topic: "a topic that inherits visibility", notifiable: false},
        {stream: muted, topic: "unmuted topic", notifiable: true},
        {stream: muted, topic: "followed topic", notifiable: true},
        // A muted topic does not notify, even in an unmuted channel.
        {stream: general, topic: "muted topic", notifiable: false},
        {stream: general, topic: "whatever", notifiable: true},
    ];

    for (const [i, {stream, topic, notifiable}] of cases.entries()) {
        const message = {id: i, type: "stream", stream_id: stream.stream_id, topic};
        assert.equal(
            reaction_notifications.reaction_is_notifiable(message),
            notifiable,
            `${stream.name} > ${topic}`,
        );
    }

    // A direct message has no channel or topic to mute.
    assert.ok(reaction_notifications.reaction_is_notifiable({id: 100, type: "private"}));
});

test("reactions that cannot notify are dropped", () => {
    const message_id = 3000;
    cache_message(message_id);

    function notifies(event) {
        notices.shown_count = 0;
        received_reaction(event);
        desktop_notifications.close_notification(message_id);
        return notices.shown_count === 1;
    }

    // Baseline: another user's reaction to the current user's message.
    const event = reaction_event(message_id, alice.user_id);
    assert.ok(notifies(event));

    assert.ok(!notifies({...event, user_id: current_user.user_id}));

    assert.ok(!notifies({...event, message_sender_id: alice.user_id}));

    muted_users.add_muted_user(muted_reactor.user_id);
    assert.ok(!notifies({...event, user_id: muted_reactor.user_id}));

    // Only the baseline reaction counts for the left sidebar, too.
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 1);
});

test("reactions that cannot notify are dropped without a fetch", ({override}) => {
    // Checks that need only the event run before an uncached message is fetched.
    let fetched;
    override(channel, "get", (opts) => {
        fetched = true;
        // Settle the request, so that the next reaction does not wait for it.
        opts.error();
    });
    const event = reaction_event(987654, alice.user_id);
    function fetches(event) {
        fetched = false;
        received_reaction(event);
        assert.equal(notices.shown_count, 0);
        return fetched;
    }

    assert.ok(fetches(event));
    // Most reactions in a busy organization are to other people's messages.
    assert.ok(!fetches({...event, message_sender_id: alice.user_id}));

    // Permission doesn't matter, since the left sidebar count doesn't need it.
    for (const [desktop, audible, notification_sound, permission, expected] of [
        [false, false, "ding", "granted", false],
        [false, true, "ding", "denied", true],
        [false, true, "none", "denied", false],
        [true, false, "ding", "denied", true],
        [true, false, "ding", "granted", true],
    ]) {
        override(user_settings, "enable_reaction_desktop_notifications", desktop);
        override(user_settings, "enable_reaction_audible_notifications", audible);
        override(user_settings, "notification_sound", notification_sound);
        notices = stub_notification_api(permission);
        const label = `desktop ${desktop}, audible ${audible}, ${notification_sound}, ${permission}`;
        assert.equal(fetches(event), expected, label);
    }
});

test("reactions notify only while reaction notifications are enabled", ({override}) => {
    // If neither kind is active, the reaction isn't counted in the left sidebar either.
    const sounds = count_sounds(override);
    const cases = [
        {desktop: false, audible: false, notification_sound: "ding", shown: 0, played: 0},
        {desktop: false, audible: false, notification_sound: "none", shown: 0, played: 0},
        {desktop: false, audible: true, notification_sound: "ding", shown: 0, played: 1},
        {desktop: false, audible: true, notification_sound: "none", shown: 0, played: 0},
        {desktop: true, audible: false, notification_sound: "ding", shown: 1, played: 0},
        {desktop: true, audible: false, notification_sound: "none", shown: 1, played: 0},
        {desktop: true, audible: true, notification_sound: "ding", shown: 1, played: 1},
        {desktop: true, audible: true, notification_sound: "none", shown: 1, played: 0},
    ];

    for (const [i, {desktop, audible, notification_sound, shown, played}] of cases.entries()) {
        override(user_settings, "enable_reaction_desktop_notifications", desktop);
        override(user_settings, "enable_reaction_audible_notifications", audible);
        override(user_settings, "notification_sound", notification_sound);
        const message_id = 3050 + i;
        cache_message(message_id);
        notices.shown_count = 0;
        sounds.played = 0;
        new_reactions.mark_all_new_reactions_as_seen();

        received_reaction(reaction_event(message_id, alice.user_id));
        const label = `desktop ${desktop}, audible ${audible}, ${notification_sound}`;
        assert.equal(notices.shown_count, shown, label);
        assert.equal(sounds.played, played, label);
        assert.equal(
            new_reactions.get_new_reaction_count_for_left_sidebar(),
            shown || played,
            label,
        );
    }
});

test("reaction notification titles", ({override}) => {
    // The title credits the newest reactor first, and counts the rest.
    const message = my_channel_message(3300);
    react(message, alice.user_id);
    assert.equal(notices.last_title, "translated: Alice reacted with 🎉");
    react(message, bob.user_id);
    assert.equal(notices.last_title, "translated: Bob and Alice reacted with 🎉");
    react(message, cindy.user_id);
    assert.equal(notices.last_title, "translated: Cindy and 2 others reacted with 🎉");

    // A realm emoji is listed separately from a Unicode emoji of the same name.
    const other_message = my_channel_message(3310);
    react(other_message, alice.user_id);
    react(other_message, bob.user_id, realm_tada);
    assert.equal(notices.last_title, "translated: Bob and Alice reacted with :tada:, 🎉");

    // Realm emoji that share a name render the same, so they are listed once.
    react(other_message, alice.user_id, newer_realm_tada);
    assert.equal(notices.last_title, "translated: Alice and Bob reacted with :tada:, 🎉");

    // A deactivated realm emoji still renders by name.
    react(other_message, bob.user_id, deactivated_realm_emoji);
    assert.equal(
        notices.last_title,
        "translated: Bob and Alice reacted with :deactivated_custom:, :tada:, 🎉",
    );

    // An invalid codepoint is logged each time a title is built, and falls back to the name.
    blueslip.expect("error", "Invalid unicode codepoint for emoji", 2);
    react(other_message, bob.user_id, invalid_unicode_emoji);
    assert.equal(
        notices.last_title,
        "translated: Bob and Alice reacted with :bogus:, :deactivated_custom:, :tada: +1",
    );

    // Only the three newest emoji are listed, and the rest are counted.
    react(other_message, alice.user_id, thumbs_up);
    assert.equal(
        notices.last_title,
        "translated: Alice and Bob reacted with 👍, :bogus:, :deactivated_custom: +2",
    );

    // Unicode emoji show as the glyph even with the text emojiset.
    override(user_settings, "emojiset", "text");
    const text_emojiset_message = my_channel_message(3320);
    react(text_emojiset_message, alice.user_id);
    assert.equal(notices.last_title, "translated: Alice reacted with 🎉");
});

test("reactions to one message share a notification", () => {
    const message = my_channel_message(3300);
    const other_message = my_channel_message(3400);

    react(message, alice.user_id);
    const notifications = desktop_notifications.get_notifications();
    assert.equal(notifications.size, 1);
    assert.ok(notifications.has(message.id.toString()));
    assert.equal(notices.last_tag, message.id.toString());

    // Further reactions to the same message update its notification.
    const superseded_notification = notifications.get(message.id.toString()).obj;
    react(message, bob.user_id);
    react(message, bob.user_id, thumbs_up);
    assert.equal(desktop_notifications.get_notifications().size, 1);

    // Another message gets its own notification.
    react(other_message, alice.user_id);
    assert.equal(desktop_notifications.get_notifications().size, 2);

    // A late close event for the superseded notification leaves its replacement intact.
    notices.close_handlers.get(superseded_notification)();
    assert.equal(desktop_notifications.get_notifications().size, 2);
    react(message, cindy.user_id);
    assert.equal(notices.last_title, "translated: Cindy and 2 others reacted with 🎉, 👍");

    // Closing the notification discards its reactions.
    desktop_notifications.close_notification(message.id);
    assert.equal(desktop_notifications.get_notifications().size, 1);
    react(message, bob.user_id);
    assert.equal(notices.last_title, "translated: Bob reacted with 🎉");
});

test("removing a reaction updates or dismisses its notification", () => {
    const message = my_channel_message(3300);
    react(message, alice.user_id);
    react(message, bob.user_id);
    react(message, bob.user_id, thumbs_up);

    // Removing one reaction keeps the notification, without popping it up again.
    notices.shown_count = 0;
    removed_reaction(reaction_event(message.id, bob.user_id, thumbs_up));
    assert.ok(desktop_notifications.get_notifications().has(message.id.toString()));
    assert.equal(notices.shown_count, 0);

    // The title still credits the removed reaction, since updating it would pop it up again.
    assert.equal(notices.last_title, "translated: Bob and Alice reacted with \u{1F44D}, \u{1F389}");

    // Removing a reaction that was never notified about has no effect.
    removed_reaction(reaction_event(message.id, cindy.user_id));
    assert.equal(desktop_notifications.get_notifications().size, 1);

    // Removing a reaction for a message with no notification is a no-op.
    removed_reaction(reaction_event(424_242, alice.user_id));
    assert.equal(desktop_notifications.get_notifications().size, 1);

    // Once Bob's last reaction is removed, the next title leaves Bob out.
    removed_reaction(reaction_event(message.id, bob.user_id));
    assert.ok(desktop_notifications.get_notifications().has(message.id.toString()));
    assert.equal(notices.shown_count, 0);
    react(message, cindy.user_id);
    assert.equal(notices.shown_count, 1);
    assert.equal(notices.last_title, "translated: Cindy and Alice reacted with \u{1F389}");

    // The notification is dismissed once no reactions remain.
    notices.shown_count = 0;
    notices.closed_tags.length = 0;
    removed_reaction(reaction_event(message.id, alice.user_id));
    assert.ok(desktop_notifications.get_notifications().has(message.id.toString()));
    assert.deepEqual(notices.closed_tags, []);
    removed_reaction(reaction_event(message.id, cindy.user_id));
    assert.equal(desktop_notifications.get_notifications().size, 0);
    assert.deepEqual(notices.closed_tags, [message.id.toString()]);
    assert.equal(notices.shown_count, 0);
});

test("a removal dismisses its notification even when notifications are off", ({override}) => {
    // Otherwise, a notification shown before they were turned off would never be dismissed.
    const message = my_channel_message(3500);
    react(message, alice.user_id);
    assert.ok(desktop_notifications.get_notifications().has(message.id.toString()));

    override(user_settings, "enable_reaction_desktop_notifications", false);
    override(user_settings, "enable_reaction_audible_notifications", false);

    notices.closed_tags.length = 0;
    removed_reaction(reaction_event(message.id, alice.user_id));
    assert.equal(desktop_notifications.get_notifications().size, 0);
    assert.deepEqual(notices.closed_tags, [message.id.toString()]);
});

test("reactions notify unless the message is on screen", ({override, override_rewire}) => {
    const animated = [];
    override_rewire(new_reactions, "animate_reaction_arrival", (event) => {
        animated.push(event);
    });
    const message_id = 3700;
    cache_message(message_id);

    function reactions_shown() {
        notices.shown_count = 0;
        received_reaction(reaction_event(message_id, alice.user_id));
        desktop_notifications.close_notification(message_id);
        return notices.shown_count;
    }

    // Not watching the feed, the default here.
    assert.equal(reactions_shown(), 1);

    // Watching the feed, but the message is out of sight.
    override(message_viewport, "viewport_is_visible_and_focused", () => true);
    assert.equal(reactions_shown(), 1);
    assert.deepEqual(animated, []);

    // The message is on screen, so the reaction animates instead of notifying.
    override(message_viewport, "is_message_visible", viewport_showing(message_id));
    assert.equal(reactions_shown(), 0);
    assert.deepEqual(animated, [added(reaction_event(message_id, alice.user_id))]);

    // Only reactions by others to the user's own messages are animated.
    received_reaction(reaction_event(message_id, current_user.user_id, thumbs_up));
    received_reaction({
        ...reaction_event(message_id, alice.user_id),
        message_sender_id: bob.user_id,
    });
    assert.deepEqual(animated, [added(reaction_event(message_id, alice.user_id))]);

    // Every reaction in a batch animates.
    animated.length = 0;
    const batch = [
        added(reaction_event(message_id, alice.user_id)),
        added(reaction_event(message_id, bob.user_id)),
    ];
    reaction_events.received_reactions(batch);
    assert.deepEqual(animated, batch);

    // A reaction on screen in a muted topic still animates.
    const muted_topic_message_id = 3710;
    cache_message(muted_topic_message_id, {topic: "muted topic"});
    override(message_viewport, "is_message_visible", viewport_showing(muted_topic_message_id));
    animated.length = 0;
    notices.shown_count = 0;
    received_reaction(reaction_event(muted_topic_message_id, alice.user_id));
    assert.equal(notices.shown_count, 0);
    assert.deepEqual(animated, [added(reaction_event(muted_topic_message_id, alice.user_id))]);
});

test("animate_reaction_arrival", ({override}) => {
    const message_id = 99;
    const local_id = "unicode_emoji,1f44b";
    const event = {
        message_id,
        reaction_type: "unicode_emoji",
        emoji_code: "1f44b",
    };

    function rendered_reaction(row_selector, {rendered = true} = {}) {
        const $reaction = rendered
            ? $.create(`${row_selector} reaction`)
            : $.create(`${row_selector} reaction`, {elements: []});
        const $message_reactions = $.create(`${row_selector} reactions`);
        $message_reactions.set_find_results(
            `[data-reaction-id='${CSS.escape(local_id)}']`,
            $reaction,
        );
        const $row = $.create(row_selector);
        $row.set_find_results(".message_reactions", $message_reactions);
        return {$row, $reaction};
    }

    // The message is also rendered in a hidden list; only the current list's copy animates.
    const hidden = rendered_reaction("hidden-row");
    const current = rendered_reaction("current-row");
    const unrendered = rendered_reaction("unrendered-row", {rendered: false});
    override(
        message_lists,
        "all_rendered_row_for_message_id",
        // istanbul ignore next
        () => hidden.$row,
        {unused: false},
    );
    override(message_lists, "current", {
        get_row: (id) => (id === message_id ? current.$row : unrendered.$row),
    });

    let prefers_reduced_motion = false;
    override(window, "matchMedia", (query) => {
        assert.equal(query, "(prefers-reduced-motion: reduce)");
        return {matches: prefers_reduced_motion};
    });
    const animation_events = "animationend.reaction_received animationcancel.reaction_received";

    new_reactions.animate_reaction_arrival(event);
    assert.ok(current.$reaction.hasClass("reaction-received"));
    assert.ok(!hidden.$reaction.hasClass("reaction-received"));

    // The class comes off when the animation ends, so that the next reaction can replay it.
    current.$reaction.get_on_handler(animation_events)();
    assert.ok(!current.$reaction.hasClass("reaction-received"));
    new_reactions.animate_reaction_arrival(event);
    assert.ok(current.$reaction.hasClass("reaction-received"));
    current.$reaction.get_on_handler(animation_events)();

    prefers_reduced_motion = true;
    new_reactions.animate_reaction_arrival(event);
    assert.ok(!current.$reaction.hasClass("reaction-received"));

    // A message the current list does not show has nothing to animate.
    prefers_reduced_motion = false;
    new_reactions.animate_reaction_arrival({...event, message_id: 100});
    assert.ok(!current.$reaction.hasClass("reaction-received"));
});

test("reaction notification body", ({override}) => {
    const my_direct_message = {id: 3100, type: "private", content: "<p>my secret plans</p>"};
    const my_stream_message = my_channel_message(3200);

    function notify_about(message, plain_text_content) {
        // The body is read from the parsed-HTML container, which zjquery stubs.
        $("<div>").text(plain_text_content);
        notices.last_body = undefined;
        react(message, alice.user_id);
        return notices.last_body;
    }

    override(user_settings, "pm_content_in_desktop_notifications", true);
    assert.equal(notify_about(my_direct_message, "my secret plans"), "my secret plans");

    override(user_settings, "pm_content_in_desktop_notifications", false);
    assert.equal(
        notify_about(my_direct_message, "my secret plans"),
        "translated: New reaction to your direct message.",
    );

    // The setting does not affect channel messages.
    assert.equal(notify_about(my_stream_message, "my channel message"), "my channel message");
});

test("reaction notification from an inaccessible user", ({override}) => {
    override(settings_data, "user_can_access_all_other_users", () => false);

    // Cache the message, since fetching it would add the reacting user.
    const message_id = 1900;
    cache_message(message_id);
    received_reaction(reaction_event(message_id, inaccessible_user_id));

    assert.ok(desktop_notifications.get_notifications().has(message_id.toString()));
    assert.equal(notices.last_title, "translated: translated: Unknown user reacted with 🎉");
    assert.equal(notices.last_icon, `/avatar/${inaccessible_user_id}`);
});

test("received_reactions fetches the messages it needs in one request", ({override}) => {
    // A client returning from idle gets many reactions in one batch.
    const fetches = capture_fetches(override);

    const cached_message_id = 1830;
    cache_message(cached_message_id);
    reaction_events.received_reactions([
        added(reaction_event(1810, alice.user_id)),
        added(reaction_event(1820, bob.user_id)),
        added(reaction_event(1810, bob.user_id)),
        // Someone else's message is not fetched.
        added({...reaction_event(1840, alice.user_id), message_sender_id: alice.user_id}),
        added(reaction_event(cached_message_id, alice.user_id)),
    ]);
    assert.equal(fetches.length, 1);
    const fetch_1810_and_1820 = fetches.at(-1);
    assert.deepEqual(JSON.parse(fetch_1810_and_1820.data.message_ids), [1810, 1820]);

    // The cached message notified without waiting for the request.
    assert.ok(desktop_notifications.get_notifications().has(cached_message_id.toString()));

    fetch_1810_and_1820.success({messages: [raw_message(1810), raw_message(1820)]});
    const notifications = desktop_notifications.get_notifications();
    assert.ok(notifications.has("1810"));
    assert.ok(notifications.has("1820"));
    assert.ok(!notifications.has("1840"));
    assert.equal(notices.title_by_tag.get("1810"), "translated: Bob and Alice reacted with 🎉");

    // The fetched messages are now cached, so a later reaction needs no request.
    received_reaction(reaction_event(1810, cindy.user_id));
    assert.equal(fetches.length, 1);
    assert.equal(notices.last_title, "translated: Cindy and 2 others reacted with 🎉");

    // A message missing from the response, such as a deleted one, is fetched again next time.
    received_reaction(reaction_event(1850, alice.user_id));
    assert.equal(fetches.length, 2);
    const first_fetch_1850 = fetches.at(-1);
    first_fetch_1850.success({messages: []});
    assert.ok(!desktop_notifications.get_notifications().has("1850"));

    received_reaction(reaction_event(1850, alice.user_id));
    assert.equal(fetches.length, 3);
    const second_fetch_1850 = fetches.at(-1);
    second_fetch_1850.success({messages: [raw_message(1850)]});
    assert.ok(desktop_notifications.get_notifications().has("1850"));
});

test("a reaction retracted in the same batch does not notify", ({disallow}) => {
    disallow(channel, "get");
    const message_id = 3600;
    cache_message(message_id);

    reaction_events.received_reactions([
        added(reaction_event(message_id, alice.user_id)),
        retracted(reaction_event(message_id, alice.user_id)),
    ]);
    assert.equal(notices.shown_count, 0);
    assert.equal(desktop_notifications.get_notifications().size, 0);

    // Reacting again after a retraction is new activity, so it notifies.
    reaction_events.received_reactions([
        retracted(reaction_event(message_id, alice.user_id)),
        added(reaction_event(message_id, alice.user_id)),
    ]);
    assert.equal(notices.shown_count, 1);
    assert.equal(notices.last_title, "translated: Alice reacted with 🎉");

    // Retracting a different reaction does not cancel the added one.
    notices.shown_count = 0;
    reaction_events.received_reactions([
        added(reaction_event(message_id, alice.user_id, thumbs_up)),
        retracted(reaction_event(message_id, alice.user_id)),
    ]);
    assert.equal(notices.shown_count, 1);
    assert.equal(notices.last_title, "translated: Alice reacted with 👍");
});

test("a reaction re-added within one batch is credited as the newest", ({disallow, override}) => {
    // Setting an existing Map key keeps its position, so it has to be deleted first.
    disallow(channel, "get");
    let message_id = 3800;
    cache_message(message_id);

    reaction_events.received_reactions([
        added(reaction_event(message_id, alice.user_id)),
        added(reaction_event(message_id, bob.user_id)),
        retracted(reaction_event(message_id, alice.user_id)),
        added(reaction_event(message_id, alice.user_id)),
    ]);

    assert.equal(notices.last_title, "translated: Alice and Bob reacted with 🎉");
    assert.equal(notices.last_icon, `/avatar/${alice.user_id}`);
    assert.equal(notices.shown_count, 1);

    reaction_events.received_reactions([
        retracted(reaction_event(message_id, bob.user_id)),
        added(reaction_event(message_id, bob.user_id)),
    ]);

    assert.equal(notices.last_title, "translated: Bob and Alice reacted with 🎉");
    assert.equal(notices.last_icon, `/avatar/${bob.user_id}`);

    // An uncached message must give the same result.
    const fetches = capture_fetches(override);
    message_id = 3900;
    notices.shown_count = 0;

    reaction_events.received_reactions([
        added(reaction_event(message_id, alice.user_id)),
        added(reaction_event(message_id, bob.user_id)),
        retracted(reaction_event(message_id, alice.user_id)),
        added(reaction_event(message_id, alice.user_id)),
    ]);
    assert.equal(fetches.length, 1);
    const message_fetch = fetches.at(-1);

    message_fetch.success({messages: [raw_message(message_id)]});
    assert.equal(notices.shown_count, 1);
    assert.equal(notices.last_title, "translated: Alice and Bob reacted with 🎉");
    assert.equal(notices.last_icon, `/avatar/${alice.user_id}`);
});

test("a message being fetched is requested once for all its reactions", ({override}) => {
    const sounds = count_sounds(override);
    const fetches = capture_fetches(override);

    // A reaction retracted in the same batch needs no fetch.
    reaction_events.received_reactions([
        added(reaction_event(1860, alice.user_id)),
        retracted(reaction_event(1860, alice.user_id)),
    ]);
    assert.equal(fetches.length, 0);

    // Only the surviving reaction notifies.
    reaction_events.received_reactions([
        added(reaction_event(1870, alice.user_id)),
        added(reaction_event(1870, bob.user_id)),
        retracted(reaction_event(1870, bob.user_id)),
    ]);
    assert.equal(fetches.length, 1);
    const fetch_1870 = fetches.at(-1);
    assert.deepEqual(JSON.parse(fetch_1870.data.message_ids), [1870]);
    fetch_1870.success({messages: [raw_message(1870)]});
    assert.equal(notices.last_title, "translated: Alice reacted with 🎉");

    // A reaction retracted during the fetch does not notify.
    received_reaction(reaction_event(1880, alice.user_id));
    removed_reaction(reaction_event(1880, alice.user_id));
    assert.equal(fetches.length, 2);
    const fetch_1880 = fetches.at(-1);
    notices.last_title = undefined;
    fetch_1880.success({messages: [raw_message(1880)]});
    assert.ok(!desktop_notifications.get_notifications().has("1880"));
    assert.equal(notices.last_title, undefined);

    // The message is now cached, so a new reaction needs no fetch.
    received_reaction(reaction_event(1880, alice.user_id));
    assert.equal(fetches.length, 2);
    assert.equal(notices.last_title, "translated: Alice reacted with 🎉");

    // Separate batches share one request, notification, and sound.
    notices.shown_count = 0;
    sounds.played = 0;
    received_reaction(reaction_event(1890, alice.user_id));
    received_reaction(reaction_event(1890, bob.user_id));
    assert.equal(fetches.length, 3);
    const fetch_1890 = fetches.at(-1);
    fetch_1890.success({messages: [raw_message(1890)]});
    assert.equal(notices.shown_count, 1);
    assert.equal(sounds.played, 1);
    assert.equal(notices.last_title, "translated: Bob and Alice reacted with 🎉");

    // A reaction retracted during the fetch cancels only itself.
    received_reaction(reaction_event(1900, alice.user_id));
    received_reaction(reaction_event(1900, bob.user_id));
    removed_reaction(reaction_event(1900, alice.user_id));
    assert.equal(fetches.length, 4);
    const fetch_1900 = fetches.at(-1);
    fetch_1900.success({messages: [raw_message(1900)]});
    assert.equal(notices.last_title, "translated: Bob reacted with 🎉");

    // A reaction re-added during the fetch notifies.
    received_reaction(reaction_event(1910, alice.user_id));
    removed_reaction(reaction_event(1910, alice.user_id));
    received_reaction(reaction_event(1910, alice.user_id));
    assert.equal(fetches.length, 5);
    const fetch_1910 = fetches.at(-1);
    notices.last_title = undefined;
    fetch_1910.success({messages: [raw_message(1910)]});
    assert.equal(notices.last_title, "translated: Alice reacted with 🎉");

    // A failed request drops its reactions, and the next reaction fetches again.
    const count_before_failure = new_reactions.get_new_reaction_count_for_left_sidebar();
    received_reaction(reaction_event(1930, alice.user_id));
    received_reaction(reaction_event(1930, bob.user_id));
    assert.equal(fetches.length, 6);
    const first_fetch_1930 = fetches.at(-1);
    notices.last_title = undefined;
    first_fetch_1930.error();
    assert.equal(notices.last_title, undefined);
    received_reaction(reaction_event(1930, cindy.user_id));
    assert.equal(fetches.length, 7);
    const second_fetch_1930 = fetches.at(-1);
    second_fetch_1930.success({messages: [raw_message(1930)]});
    assert.equal(notices.last_title, "translated: Cindy reacted with 🎉");
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), count_before_failure + 1);
});

test("reactions to a message in one batch share one notification and sound", ({override}) => {
    const sounds = count_sounds(override);
    const message_id = 4100;
    cache_message(message_id);

    reaction_events.received_reactions([
        added(reaction_event(message_id, alice.user_id)),
        added(reaction_event(message_id, bob.user_id)),
        added(reaction_event(message_id, cindy.user_id, thumbs_up)),
    ]);
    assert.equal(notices.shown_count, 1);
    assert.equal(sounds.played, 1);
    assert.equal(notices.last_title, "translated: Cindy and 2 others reacted with 👍, 🎉");

    // The sound plays even with desktop notifications off.
    override(user_settings, "enable_reaction_desktop_notifications", false);
    reaction_events.received_reactions([
        added(reaction_event(message_id, alice.user_id, thumbs_up)),
    ]);
    assert.equal(notices.shown_count, 1);
    assert.equal(sounds.played, 2);
});

test("clicking a reaction notification opens the message", ({override}) => {
    const message_id = 4200;
    cache_message(message_id);
    const message = message_store.get(message_id);
    let narrowed_to;
    override(message_view, "narrow_to_message_near", (narrowed_message, trigger) => {
        narrowed_to = narrowed_message;
        assert.equal(trigger, "notification");
    });
    override(window, "focus", noop);

    received_reaction(reaction_event(message_id, alice.user_id));
    notices.click_handlers_by_tag.get(message_id.toString())();
    assert.equal(narrowed_to, message);
});

test("one message's reactions failing does not stop the rest of the batch", () => {
    cache_message(4300);
    cache_message(4310);

    // An unknown reactor trips an assertion while the notification is built.
    const unknown_user_id = 9999;
    blueslip.expect("error", "Failed to process reactions to a message");
    reaction_events.received_reactions([
        added(reaction_event(4300, unknown_user_id)),
        added(reaction_event(4310, alice.user_id)),
    ]);
    assert.equal(notices.title_by_tag.get("4310"), "translated: Alice reacted with 🎉");
    // The reaction that failed to notify is still counted.
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 2);
});

test("reactions that arrive while their message is fetched are applied to it", ({
    override,
    override_rewire,
}) => {
    const fetches = capture_fetches(override);
    const applied = record_applied_reactions(override_rewire);
    const message_id = 4400;

    // The server may build its response before the later reactions exist.
    received_reaction(reaction_event(message_id, alice.user_id));
    received_reaction(reaction_event(message_id, bob.user_id));
    removed_reaction(reaction_event(message_id, alice.user_id));
    assert.equal(fetches.length, 1);
    const message_fetch = fetches.at(-1);
    assert.deepEqual(applied, []);

    // Events are replayed in order, including the first, which the response already has.
    message_fetch.success({messages: [raw_message(message_id)]});
    assert.deepEqual(applied, [
        ["add", alice.user_id],
        ["add", bob.user_id],
        ["remove", alice.user_id],
    ]);
});

test("whether a held reaction is acted on is decided when its fetch settles", ({override}) => {
    const fetches = capture_fetches(override);

    // Muting a reactor during the fetch drops their reaction.
    received_reaction(reaction_event(4430, alice.user_id));
    received_reaction(reaction_event(4430, bob.user_id));
    assert.equal(fetches.length, 1);
    const fetch_4430 = fetches.at(-1);
    muted_users.add_muted_user(alice.user_id);
    fetch_4430.success({messages: [raw_message(4430)]});
    assert.equal(notices.last_title, "translated: Bob reacted with 🎉");

    // Turning reaction notifications off during the fetch drops held reactions too.
    received_reaction(reaction_event(4440, bob.user_id));
    assert.equal(fetches.length, 2);
    const fetch_4440 = fetches.at(-1);
    override(user_settings, "enable_reaction_desktop_notifications", false);
    notices.last_title = undefined;
    fetch_4440.success({messages: [raw_message(4440)]});
    assert.equal(notices.last_title, undefined);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 1);
});

test("a fetch settles as soon as something else caches its message", ({override}) => {
    const fetches = capture_fetches(override);

    // Once something else caches the message, the next event settles the fetch.
    received_reaction(reaction_event(4450, alice.user_id));
    received_reaction(reaction_event(4450, bob.user_id));
    assert.equal(fetches.length, 1);
    const fetch_4450 = fetches.at(-1);
    message_helper.process_new_server_message(raw_message(4450));
    notices.shown_count = 0;
    removed_reaction(reaction_event(4450, bob.user_id));
    assert.equal(notices.shown_count, 1);
    assert.equal(notices.last_title, "translated: Alice reacted with 🎉");

    // Our response then has nothing left to notify about.
    fetch_4450.success({messages: [raw_message(4450)]});
    assert.equal(notices.shown_count, 1);

    // A reaction that settles the fetch shares one notification with the held ones.
    received_reaction(reaction_event(4460, alice.user_id));
    assert.equal(fetches.length, 2);
    const fetch_4460 = fetches.at(-1);
    message_helper.process_new_server_message(raw_message(4460));
    notices.shown_count = 0;
    received_reaction(reaction_event(4460, cindy.user_id));
    assert.equal(notices.shown_count, 1);
    assert.equal(notices.last_title, "translated: Cindy and Alice reacted with 🎉");
    fetch_4460.success({messages: [raw_message(4460)]});
    assert.equal(notices.shown_count, 1);

    // Without another event, the request settles the fetch, even if it fails.
    received_reaction(reaction_event(4470, alice.user_id));
    assert.equal(fetches.length, 3);
    const fetch_4470 = fetches.at(-1);
    message_helper.process_new_server_message(raw_message(4470));
    notices.last_title = undefined;
    fetch_4470.error();
    assert.equal(notices.last_title, "translated: Alice reacted with 🎉");
});

test("a held reaction updates emoji frequency and views once it is applied", ({
    override,
    override_rewire,
}) => {
    // Both read the message's reactions, so they are updated after the reaction is applied.
    const fetches = capture_fetches(override);
    const calls = [];
    override_rewire(reactions, "add_reaction", (event) => {
        calls.push(["add_reaction", event.user_id]);
    });
    override_rewire(reactions, "remove_reaction", (event) => {
        calls.push(["remove_reaction", event.user_id]);
    });
    override(emoji_frequency, "update_emoji_frequency_on_add_reaction_event", (event) => {
        calls.push(["add_frequency", event.user_id]);
    });
    override(emoji_frequency, "update_emoji_frequency_on_remove_reaction_event", (event) => {
        calls.push(["remove_frequency", event.user_id]);
    });
    override(message_events, "update_views_filtered_on_message_property", (ids, prop, value) => {
        calls.push(["views", ids, prop, value]);
    });

    const message_id = 4480;
    received_reaction(reaction_event(message_id, alice.user_id));
    assert.equal(fetches.length, 1);
    const message_fetch = fetches.at(-1);
    calls.length = 0;

    // Something else caches the message, without the held reactions.
    message_helper.process_new_server_message(raw_message(message_id));
    reaction_events.received_reactions([
        added(reaction_event(message_id, bob.user_id)),
        retracted(reaction_event(message_id, bob.user_id)),
    ]);
    assert.deepEqual(calls, [
        ["add_reaction", alice.user_id],
        ["add_frequency", alice.user_id],
        ["views", [message_id], "has-reaction", true],
        ["add_reaction", bob.user_id],
        ["add_frequency", bob.user_id],
        ["views", [message_id], "has-reaction", true],
        ["remove_reaction", bob.user_id],
        ["remove_frequency", bob.user_id],
        ["views", [message_id], "has-reaction", false],
    ]);

    // Our response then has nothing left to apply.
    calls.length = 0;
    message_fetch.success({messages: [raw_message(message_id)]});
    assert.deepEqual(calls, []);
});

test("a reaction or message failing during a fetch does not stop the rest", ({
    override,
    override_rewire,
}) => {
    const fetches = capture_fetches(override);

    reaction_events.received_reactions([
        added(reaction_event(4500, alice.user_id)),
        added(reaction_event(4510, alice.user_id)),
    ]);
    assert.equal(fetches.length, 1);
    const fetch_4500_and_4510 = fetches.at(-1);

    // Bob's reaction arrives during the fetch, and fails to apply once the message is cached.
    override_rewire(reactions, "add_reaction", (event) => {
        if (event.user_id === bob.user_id && message_store.get(event.message_id) !== undefined) {
            throw new Error("Cannot find realm emoji");
        }
    });
    received_reaction(reaction_event(4510, bob.user_id));
    assert.equal(fetches.length, 1);

    // 4500 comes back malformed, and cannot be processed.
    blueslip.expect("error", "Failed to process a message fetched for reactions");
    blueslip.expect("error", "Failed to apply a reaction event");
    fetch_4500_and_4510.success({
        messages: [{...raw_message(4500), topic: undefined}, raw_message(4510)],
    });
    assert.ok(!notices.title_by_tag.has("4500"));
    assert.equal(notices.title_by_tag.get("4510"), "translated: Bob and Alice reacted with 🎉");
});

test("a fetch settles even when its response cannot be parsed", ({override}) => {
    const fetches = capture_fetches(override);
    const message_id = 4520;

    received_reaction(reaction_event(message_id, alice.user_id));
    assert.equal(fetches.length, 1);
    assert.throws(() => fetches.at(-1).success({messages: "not a list of messages"}), {
        name: "$ZodError",
    });

    // The next reaction fetches again, rather than waiting for the finished request.
    received_reaction(reaction_event(message_id, bob.user_id));
    assert.equal(fetches.length, 2);
    fetches.at(-1).success({messages: [raw_message(message_id)]});
    assert.equal(notices.last_title, "translated: Bob reacted with 🎉");
});

test("new reactions to your messages are counted for the left sidebar", ({override}) => {
    serve_fetched_messages(override);
    const message_id = 4100;

    // Each distinct pair of user and emoji counts.
    reaction_events.received_reactions([
        added(reaction_event(message_id, alice.user_id)),
        added(reaction_event(message_id, alice.user_id, thumbs_up)),
        added(reaction_event(message_id, bob.user_id)),
    ]);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 3);

    // A duplicate event does not count again.
    received_reaction(reaction_event(message_id, bob.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 3);

    received_reaction(reaction_event(4200, alice.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 4);

    // A retracted reaction stops counting, even within one batch.
    removed_reaction(reaction_event(message_id, alice.user_id, thumbs_up));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 3);
    reaction_events.received_reactions([
        added(reaction_event(message_id, cindy.user_id)),
        retracted(reaction_event(message_id, cindy.user_id)),
    ]);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 3);

    // Retracting an uncounted reaction changes nothing.
    removed_reaction(reaction_event(4300, alice.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 3);
});

test("reactions are counted only while reaction notifications are enabled", ({override}) => {
    serve_fetched_messages(override);

    override(user_settings, "enable_reaction_desktop_notifications", false);
    override(user_settings, "enable_reaction_audible_notifications", false);
    received_reaction(reaction_event(4500, alice.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
    assert.equal(notices.shown_count, 0);

    // Either setting is enough for a reaction to count.
    count_sounds(override);
    received_reaction(reaction_event(4500, bob.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 1);

    // The count does not need the browser's notification permission.
    override(user_settings, "enable_reaction_audible_notifications", false);
    override(user_settings, "enable_reaction_desktop_notifications", true);
    notices = stub_notification_api("denied");
    received_reaction(reaction_event(4500, cindy.user_id));
    assert.equal(notices.shown_count, 0);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 2);
});

test("a reaction that fails to be counted still notifies", ({override}) => {
    cache_message(4570);

    override(message_viewport, "viewport_is_visible_and_focused", () => true);
    override(message_lists, "current", {
        get data() {
            throw new Error("Cannot read the current message list");
        },
    });
    blueslip.expect("error", "Failed to animate or count new reactions to a message");
    received_reaction(reaction_event(4570, alice.user_id));
    assert.equal(notices.title_by_tag.get("4570"), "translated: Alice reacted with 🎉");
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
});

test("reactions in muted conversations are not counted", ({override}) => {
    const muted_topic_message_id = 4600;
    cache_message(muted_topic_message_id, {topic: "muted topic"});
    received_reaction(reaction_event(muted_topic_message_id, alice.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
    assert.equal(notices.shown_count, 0);

    // The same holds for a message that has to be fetched.
    const fetches = capture_fetches(override);
    const uncached_muted_topic_message_id = 4610;
    received_reaction(reaction_event(uncached_muted_topic_message_id, alice.user_id));
    assert.equal(fetches.length, 1);
    const muted_topic_fetch = fetches.at(-1);
    muted_topic_fetch.success({
        messages: [raw_message(uncached_muted_topic_message_id, "muted topic")],
    });
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
    assert.equal(notices.shown_count, 0);

    // In an unmuted conversation, it counts once the message arrives.
    received_reaction(reaction_event(4620, alice.user_id));
    assert.equal(fetches.length, 2);
    const fetch_4620 = fetches.at(-1);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
    fetch_4620.success({messages: [raw_message(4620)]});
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 1);
});

test("muting or deleting takes a counted reaction out of the count", ({override}) => {
    // Restores is_muted after the test.
    override(general, "is_muted", false);

    // Muting is checked when the count is read, so unmuting restores the count.
    cache_message(4700, {topic: "later muted"});
    received_reaction(reaction_event(4700, alice.user_id));
    received_reaction(reaction_event(4700, bob.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 2);

    const {MUTED, INHERIT} = user_topics.all_visibility_policies;
    user_topics.update_user_topics(general.stream_id, general.name, "later muted", MUTED);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
    user_topics.update_user_topics(general.stream_id, general.name, "later muted", INHERIT);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 2);

    general.is_muted = true;
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
    general.is_muted = false;
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 2);

    // Muting a user only takes out their own reactions.
    muted_users.add_muted_user(alice.user_id);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 1);
    muted_users.remove_muted_user(alice.user_id);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 2);

    new_reactions.discard_new_reactions_to_messages([4700]);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);

    // A message no longer cached does not count either.
    cache_message(4710);
    received_reaction(reaction_event(4710, alice.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 1);
    message_store.remove([4710]);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
});

test("only a reaction the user has no other way to find is counted", ({
    override,
    override_rewire,
}) => {
    override_rewire(new_reactions, "animate_reaction_arrival", noop);
    const message_id = 4700;
    cache_message(message_id);

    const channel_term = {operator: "channel", operand: general.stream_id.toString()};
    const topic_term = {operator: "topic", operand: "whatever"};
    const conversation = [channel_term, topic_term];
    const combined_feed = [{operator: "in", operand: "home"}];

    function assert_count(terms, expected_count, reacted_message_id = message_id) {
        new_reactions.mark_all_new_reactions_as_seen();
        const current = terms && {data: {filter: new Filter(terms)}};
        override(message_lists, "current", current);
        received_reaction(reaction_event(reacted_message_id, alice.user_id));
        assert.equal(
            new_reactions.get_new_reaction_count_for_left_sidebar(),
            expected_count,
            JSON.stringify(terms),
        );
    }

    // On screen: the user watches the reaction land, whatever the view.
    override(message_viewport, "viewport_is_visible_and_focused", () => true);
    override(message_viewport, "is_message_visible", viewport_showing(message_id));
    assert_count(combined_feed, 0);

    // Out of sight in the conversation the user is reading.
    override(message_viewport, "is_message_visible", viewport_showing());
    assert_count(conversation, 0);
    assert_count([...conversation, {operator: "near", operand: message_id.toString()}], 0);

    // The same holds with desktop notifications off.
    override(user_settings, "enable_reaction_desktop_notifications", false);
    count_sounds(override);
    assert_count(conversation, 0);

    // Out of sight anywhere else, even in a view that includes the message.
    assert_count([channel_term, {operator: "topic", operand: "another topic"}], 1);
    assert_count([channel_term], 1);
    assert_count(combined_feed, 1);
    // No message list is open, as in the inbox.
    assert_count(undefined, 1);

    // Direct messages follow the same rule.
    const direct_message_id = 4710;
    cache_message(direct_message_id, {dm_recipient: alice});
    assert_count([{operator: "dm", operand: [alice.user_id]}], 0, direct_message_id);
    assert_count([{operator: "dm", operand: [bob.user_id]}], 1, direct_message_id);
    assert_count([{operator: "is", operand: "dm"}], 1, direct_message_id);
    assert_count(combined_feed, 1, direct_message_id);

    // The conversation is open, but not in front of the user.
    override(message_viewport, "viewport_is_visible_and_focused", () => false);
    assert_count(conversation, 1);
});

test("the left sidebar row is updated once per batch of reactions", ({override}) => {
    override(channel, "get", () => {});
    let row_updates = 0;
    override(left_sidebar_navigation_area, "update_my_reactions_row", () => {
        row_updates += 1;
    });

    reaction_events.received_reactions([
        added(reaction_event(4800, alice.user_id)),
        added(reaction_event(4800, bob.user_id)),
        added(reaction_event(4900, cindy.user_id)),
    ]);
    assert.equal(row_updates, 1);
});

test("the left sidebar row is updated once a fetch settles", ({override}) => {
    const fetches = capture_fetches(override);
    const counts_shown = [];
    override(left_sidebar_navigation_area, "update_my_reactions_row", () => {
        counts_shown.push(new_reactions.get_new_reaction_count_for_left_sidebar());
    });

    // The row updates on arrival, and again once the fetched reactions are counted.
    reaction_events.received_reactions([
        added(reaction_event(5000, alice.user_id)),
        added(reaction_event(5010, bob.user_id)),
    ]);
    assert.deepEqual(counts_shown, [0]);
    fetches.at(-1).success({messages: [raw_message(5000), raw_message(5010)]});
    assert.deepEqual(counts_shown, [0, 2]);

    // A failed fetch updates it too, as something else may have cached the message.
    received_reaction(reaction_event(5020, alice.user_id));
    assert.deepEqual(counts_shown, [0, 2, 2]);
    cache_message(5020);
    fetches.at(-1).error();
    assert.deepEqual(counts_shown, [0, 2, 2, 3]);
});
