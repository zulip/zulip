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
    // The default for these tests is a user who is not watching the message
    // feed, and so has not already seen the reaction arrive.
    viewport_is_visible_and_focused: () => false,
    // Nor is the message one they can see, whether or not it is in the
    // current message list.
    is_message_visible: () => false,
    // Composed from the two above, as the real one is, so that tests can
    // set focus and scroll position separately.
    is_message_on_screen: (message) =>
        message_viewport.viewport_is_visible_and_focused() &&
        message_viewport.is_message_visible(message.id, false),
});
const message_lists = mock_esm("../src/message_lists", {current: undefined});
// The count's row in the DOM belongs to the left sidebar's own tests.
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

// A user this client has no record of, as happens in a realm where users
// cannot access all other users.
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
        // The cached messages, fetches, and live notifications a test
        // makes are its own; the next test starts with none of them.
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
// A realm emoji that took over the name of the one above, as happens when a
// custom emoji is deactivated and a new one is uploaded with the same name.
const newer_realm_tada = {reaction_type: "realm_emoji", emoji_name: "tada", emoji_code: "9"};
// A deactivated custom emoji, whose name is absent from `emoji.emojis_by_name`
// but which can still receive new votes.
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
    // Every reaction here is to one of the current user's own messages, which
    // is what makes it a candidate for a notification at all.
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
    // `permission` may be a function, called each time the permission is
    // read.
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
            // Dispatch the close event before returning, as an implementation
            // whose close() is not asynchronous does.
            notices.close_handlers.get(this)();
        }
    }

    desktop_notifications.set_notification_api(StubNotification);
    return notices;
}

function viewport_showing(...visible_message_ids) {
    // Stands in for the feed being scrolled so that exactly these messages
    // are on screen.
    const visible = new Set(visible_message_ids);
    return (message_id) => visible.has(message_id);
}

function stub_message_content_parsing() {
    // The notification body is built by parsing message HTML through jQuery,
    // which the node test environment stubs.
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

function cache_message(id, topic) {
    message_helper.process_new_server_message(raw_message(id, topic));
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
        // A reaction to a message in a muted channel does not notify, unless
        // the topic overrides the channel's visibility.
        {stream: muted, topic: "a topic that inherits visibility", notifiable: false},
        {stream: muted, topic: "unmuted topic", notifiable: true},
        {stream: muted, topic: "followed topic", notifiable: true},
        // Nor does one to a muted topic in a channel that is not muted.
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

    // A reaction by the current user does not notify.
    assert.ok(!notifies({...event, user_id: current_user.user_id}));

    // Nor does a reaction to someone else's message, which the event
    // identifies by its sender.
    assert.ok(!notifies({...event, message_sender_id: alice.user_id}));

    // Nor does a reaction from a muted user.
    muted_users.add_muted_user(muted_reactor.user_id);
    assert.ok(!notifies({...event, user_id: muted_reactor.user_id}));

    // Only the baseline reaction counts for the left sidebar, too.
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 1);
});

test("reactions that cannot notify are dropped without a fetch", ({override}) => {
    // Reaction events reach everyone who can see the message, so the checks
    // that need only the event run before an uncached message is fetched.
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
    // A reaction to someone else's message, which is most reactions in a busy
    // organization, costs no request.
    assert.ok(!fetches({...event, message_sender_id: alice.user_id}));

    // Nor is anything fetched unless reaction notifications are enabled.
    // The browser's permission does not matter, since a reaction counts on
    // the left sidebar without it.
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
    // Each kind of notification follows its own setting, and audible ones
    // also need a sound to play. With neither on, a reaction is not counted
    // on the left sidebar either.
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

    // Unicode emoji render as the glyph; realm emoji as `:emoji_name:`, so a
    // realm emoji named after a Unicode one is listed separately.
    const other_message = my_channel_message(3310);
    react(other_message, alice.user_id);
    react(other_message, bob.user_id, realm_tada);
    assert.equal(notices.last_title, "translated: Bob and Alice reacted with :tada:, 🎉");

    // A newer realm emoji that reused the name renders the same way, so it
    // does not add a second `:tada:` to the title.
    react(other_message, alice.user_id, newer_realm_tada);
    assert.equal(notices.last_title, "translated: Alice and Bob reacted with :tada:, 🎉");

    // A reaction with a realm emoji that is no longer active is still
    // rendered from the event's own fields.
    react(other_message, bob.user_id, deactivated_realm_emoji);
    assert.equal(
        notices.last_title,
        "translated: Bob and Alice reacted with :deactivated_custom:, :tada:, 🎉",
    );

    // An emoji_code that is not a valid codepoint is logged, and falls back
    // to `:emoji_name:`.
    blueslip.expect("error", "Invalid unicode codepoint for emoji");
    react(other_message, bob.user_id, invalid_unicode_emoji);
    assert.equal(
        notices.last_title,
        "translated: Bob and Alice reacted with :bogus:, :deactivated_custom:, :tada:, 🎉",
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

    // Further reactions to the same message update that one notification,
    // rather than stacking up.
    const superseded_notification = notifications.get(message.id.toString()).obj;
    react(message, bob.user_id);
    react(message, bob.user_id, thumbs_up);
    assert.equal(desktop_notifications.get_notifications().size, 1);

    // A reaction to another message gets a notification of its own.
    react(other_message, alice.user_id);
    assert.equal(desktop_notifications.get_notifications().size, 2);

    // The superseded notification's close event, arriving late, must not
    // discard the reactions stored with its replacement.
    notices.close_handlers.get(superseded_notification)();
    assert.equal(desktop_notifications.get_notifications().size, 2);
    react(message, cindy.user_id);
    assert.equal(notices.last_title, "translated: Cindy and 2 others reacted with 🎉, 👍");

    // Closing the notification discards its reactions, so a later reaction
    // starts afresh.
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

    // Removing one reaction keeps the notification, without popping it up
    // again, since a removal is not new activity.
    notices.shown_count = 0;
    removed_reaction(reaction_event(message.id, bob.user_id, thumbs_up));
    assert.ok(desktop_notifications.get_notifications().has(message.id.toString()));
    assert.equal(notices.shown_count, 0);

    // Its title still credits the removed reaction, since changing the title
    // would pop the notification up again.
    assert.equal(notices.last_title, "translated: Bob and Alice reacted with \u{1F44D}, \u{1F389}");

    // Removing a reaction that was never notified about leaves the
    // notification untouched.
    removed_reaction(reaction_event(message.id, cindy.user_id));
    assert.equal(desktop_notifications.get_notifications().size, 1);

    // Removing a reaction for a message with no notification is a no-op.
    removed_reaction(reaction_event(424_242, alice.user_id));
    assert.equal(desktop_notifications.get_notifications().size, 1);

    // Once Bob's last reaction is removed, the next reaction rebuilds the
    // notification without crediting him or his emoji.
    removed_reaction(reaction_event(message.id, bob.user_id));
    assert.ok(desktop_notifications.get_notifications().has(message.id.toString()));
    assert.equal(notices.shown_count, 0);
    react(message, cindy.user_id);
    assert.equal(notices.shown_count, 1);
    assert.equal(notices.last_title, "translated: Cindy and Alice reacted with \u{1F389}");

    // The notification is dismissed only once no notified reaction remains.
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
    // Otherwise a notification shown before the user turned notifications
    // off could never be dismissed.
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

    // Not watching the feed, the default here: the reaction notifies.
    assert.equal(reactions_shown(), 1);

    // Watching the feed with the message out of sight: it still notifies.
    override(message_viewport, "viewport_is_visible_and_focused", () => true);
    assert.equal(reactions_shown(), 1);
    assert.deepEqual(animated, []);

    // The message is on screen: the reaction appears in front of the user,
    // so it animates in place of notifying.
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

    // The same message is also rendered in a list that is not on screen,
    // which comes first in the document; only the current list's copy is
    // animated.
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

    // The class comes off once the animation ends, so that the next
    // reaction can run it again.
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
        // The body is read out of the parsed-HTML container, which zjquery
        // stubs; seed the text that container will report.
        $("<div>").text(plain_text_content);
        notices.last_body = undefined;
        react(message, alice.user_id);
        return notices.last_body;
    }

    // With DM content allowed in notifications, the body is the content of the
    // user's own message, so they can tell which one was reacted to.
    override(user_settings, "pm_content_in_desktop_notifications", true);
    assert.equal(notify_about(my_direct_message, "my secret plans"), "my secret plans");

    // With DM content suppressed, the body says only that there was a
    // reaction.
    override(user_settings, "pm_content_in_desktop_notifications", false);
    assert.equal(
        notify_about(my_direct_message, "my secret plans"),
        "translated: New reaction to your direct message.",
    );

    // The setting covers direct messages only, so a reaction to the user's own
    // channel message still shows its content.
    assert.equal(notify_about(my_stream_message, "my channel message"), "my channel message");
});

test("reaction notification from an inaccessible user", ({override}) => {
    // A reactor this client cannot access is credited as "Unknown user", as
    // in the message feed.
    override(settings_data, "user_can_access_all_other_users", () => false);

    // Cache the message, so that we take the path that has no message fetch to
    // add the reacting user for us.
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
        // A reaction to someone else's message needs no message at all.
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

    // The response cached those messages, so a later reaction to one of them
    // takes the cached path and notifies without another request.
    received_reaction(reaction_event(1810, cindy.user_id));
    assert.equal(fetches.length, 1);
    assert.equal(notices.last_title, "translated: Cindy and 2 others reacted with 🎉");

    // A message absent from the response, deleted say, is not notified
    // about, and a later reaction to it is fetched afresh.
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
    // Reacting and then unreacting while the user is away is not worth a
    // notification.
    disallow(channel, "get");
    const message_id = 3600;
    cache_message(message_id);

    reaction_events.received_reactions([
        added(reaction_event(message_id, alice.user_id)),
        retracted(reaction_event(message_id, alice.user_id)),
    ]);
    assert.equal(notices.shown_count, 0);
    assert.equal(desktop_notifications.get_notifications().size, 0);

    // A retraction *before* the add is the opposite sequence: the user reacted
    // again, which is new activity and does notify.
    reaction_events.received_reactions([
        retracted(reaction_event(message_id, alice.user_id)),
        added(reaction_event(message_id, alice.user_id)),
    ]);
    assert.equal(notices.shown_count, 1);
    assert.equal(notices.last_title, "translated: Alice reacted with 🎉");

    // Retracting a different reaction leaves the added one to notify, and the
    // title credits only the reaction that survived the batch.
    notices.shown_count = 0;
    reaction_events.received_reactions([
        added(reaction_event(message_id, alice.user_id, thumbs_up)),
        retracted(reaction_event(message_id, alice.user_id)),
    ]);
    assert.equal(notices.shown_count, 1);
    assert.equal(notices.last_title, "translated: Alice reacted with 👍");
});

test("a reaction re-added within one batch is credited as the newest", ({disallow, override}) => {
    // Setting a key a Map already has leaves it in its original position, so
    // a re-added reaction has to be deleted first to sort as the newest.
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
    // The batch is notified about once, crediting the add of Alice's that
    // survived it, rather than once for each reaction in it.
    assert.equal(notices.shown_count, 1);

    reaction_events.received_reactions([
        retracted(reaction_event(message_id, bob.user_id)),
        added(reaction_event(message_id, bob.user_id)),
    ]);

    assert.equal(notices.last_title, "translated: Bob and Alice reacted with 🎉");
    assert.equal(notices.last_icon, `/avatar/${bob.user_id}`);

    // A batch against a message we have to fetch must reach the same result
    // as one against a message we have cached.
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
    // Reactions to a message being fetched wait for that request, and are
    // acted on together with the reactions already waiting for it.
    const sounds = count_sounds(override);
    const fetches = capture_fetches(override);

    // A reaction retracted by a later event in the same batch leaves nothing
    // to notify about, so its message is not requested at all.
    reaction_events.received_reactions([
        added(reaction_event(1860, alice.user_id)),
        retracted(reaction_event(1860, alice.user_id)),
    ]);
    assert.equal(fetches.length, 0);

    // The rest of such a batch is still fetched, and only the surviving
    // reaction notifies.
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

    // A reaction retracted while its message is being fetched does not
    // notify once the fetch lands.
    received_reaction(reaction_event(1880, alice.user_id));
    removed_reaction(reaction_event(1880, alice.user_id));
    assert.equal(fetches.length, 2);
    const fetch_1880 = fetches.at(-1);
    notices.last_title = undefined;
    fetch_1880.success({messages: [raw_message(1880)]});
    assert.ok(!desktop_notifications.get_notifications().has("1880"));
    assert.equal(notices.last_title, undefined);

    // That fetch still cached the message, so a fresh reaction to it notifies
    // without another fetch.
    received_reaction(reaction_event(1880, alice.user_id));
    assert.equal(fetches.length, 2);
    assert.equal(notices.last_title, "translated: Alice reacted with 🎉");

    // Reactions from separate batches share the one request, and the
    // message gets one notification and one sound for all of them.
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

    // A reaction retracted mid-fetch only cancels itself; a different
    // reactor's reaction to the same message still notifies.
    received_reaction(reaction_event(1900, alice.user_id));
    received_reaction(reaction_event(1900, bob.user_id));
    removed_reaction(reaction_event(1900, alice.user_id));
    assert.equal(fetches.length, 4);
    const fetch_1900 = fetches.at(-1);
    fetch_1900.success({messages: [raw_message(1900)]});
    assert.equal(notices.last_title, "translated: Bob reacted with 🎉");

    // The same reaction added, retracted, and added again while its
    // message is being fetched waits for that request too.
    received_reaction(reaction_event(1910, alice.user_id));
    removed_reaction(reaction_event(1910, alice.user_id));
    received_reaction(reaction_event(1910, alice.user_id));
    assert.equal(fetches.length, 5);
    const fetch_1910 = fetches.at(-1);
    notices.last_title = undefined;
    fetch_1910.success({messages: [raw_message(1910)]});
    assert.equal(notices.last_title, "translated: Alice reacted with 🎉");

    // A failed request drops every reaction waiting for it, and a later
    // reaction requests the message again.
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

    // A notification that is not wanted does not stop the sound.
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

    // A reactor this client does not know trips an assertion while the
    // notification is built.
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

    // The first reaction starts a fetch. The server may build its response
    // before the reactions that follow exist.
    received_reaction(reaction_event(message_id, alice.user_id));
    received_reaction(reaction_event(message_id, bob.user_id));
    removed_reaction(reaction_event(message_id, alice.user_id));
    assert.equal(fetches.length, 1);
    const message_fetch = fetches.at(-1);
    assert.deepEqual(applied, []);

    // Every event since the request went out is replayed in order, starting
    // with the reaction that prompted it, which the response already has.
    message_fetch.success({messages: [raw_message(message_id)]});
    assert.deepEqual(applied, [
        ["add", alice.user_id],
        ["add", bob.user_id],
        ["remove", alice.user_id],
    ]);
});

test("whether a held reaction is acted on is decided when its fetch settles", ({override}) => {
    const fetches = capture_fetches(override);

    // Muting a reactor while their reaction's message is being fetched keeps
    // their reaction out.
    received_reaction(reaction_event(4430, alice.user_id));
    received_reaction(reaction_event(4430, bob.user_id));
    assert.equal(fetches.length, 1);
    const fetch_4430 = fetches.at(-1);
    muted_users.add_muted_user(alice.user_id);
    fetch_4430.success({messages: [raw_message(4430)]});
    assert.equal(notices.last_title, "translated: Bob reacted with 🎉");

    // So does turning reaction notifications off.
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

    // Something else caches the message before our request returns. The
    // next event settles the fetch, replaying everything held for it.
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

    // A reaction that settles the fetch is notified about once, together
    // with the reactions held for it.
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

    // If no event settles it first, the request does, even when it fails:
    // the message is cached, so its reactions can still be acted on.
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
    // Emoji frequency and the views filtered on has:reaction read the
    // message's reactions, so updating them before a held reaction is
    // applied would find it missing.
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

    // Something else caches the message before our request returns, so
    // that it is in message_store without the reactions held for it.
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

    // Bob's reaction arrives while 4510 is being fetched, and fails to
    // apply once the message is cached.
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

    // The next reaction to the message fetches it again, rather than waiting
    // for a request that has already finished.
    received_reaction(reaction_event(message_id, bob.user_id));
    assert.equal(fetches.length, 2);
    fetches.at(-1).success({messages: [raw_message(message_id)]});
    assert.equal(notices.last_title, "translated: Bob reacted with 🎉");
});

test("new reactions to your messages are counted for the left sidebar", ({override}) => {
    serve_fetched_messages(override);
    const message_id = 4100;

    // Each distinct reaction counts, whether it is another emoji from the
    // same user or the same emoji from another user.
    reaction_events.received_reactions([
        added(reaction_event(message_id, alice.user_id)),
        added(reaction_event(message_id, alice.user_id, thumbs_up)),
        added(reaction_event(message_id, bob.user_id)),
    ]);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 3);

    // A duplicate event for a reaction already counted is not new activity.
    received_reaction(reaction_event(message_id, bob.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 3);

    received_reaction(reaction_event(4200, alice.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 4);

    // Retracting a reaction stops it counting, and a reaction added and
    // retracted within one batch nets out to nothing.
    removed_reaction(reaction_event(message_id, alice.user_id, thumbs_up));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 3);
    reaction_events.received_reactions([
        added(reaction_event(message_id, cindy.user_id)),
        retracted(reaction_event(message_id, cindy.user_id)),
    ]);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 3);

    // Retracting a reaction that was never counted leaves the count alone.
    removed_reaction(reaction_event(4300, alice.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 3);
});

test("reactions are counted only while reaction notifications are enabled", ({override}) => {
    serve_fetched_messages(override);

    // With both reaction notification settings off, reactions are dropped
    // before anything is done with them, so they are not counted either.
    override(user_settings, "enable_reaction_desktop_notifications", false);
    override(user_settings, "enable_reaction_audible_notifications", false);
    received_reaction(reaction_event(4500, alice.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
    assert.equal(notices.shown_count, 0);

    // Either setting being on is enough for a reaction to count.
    count_sounds(override);
    received_reaction(reaction_event(4500, bob.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 1);

    // A desktop notification needs the browser's permission, but the count
    // does not.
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
        get() {
            throw new Error("Cannot read the current message list");
        },
    });
    blueslip.expect("error", "Failed to animate or count new reactions to a message");
    received_reaction(reaction_event(4570, alice.user_id));
    assert.equal(notices.title_by_tag.get("4570"), "translated: Alice reacted with 🎉");
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
});

test("reactions in muted conversations are not counted", ({override}) => {
    // Muted channels and topics leave out a reaction from the count, as they
    // do from notifications.
    const muted_topic_message_id = 4600;
    cache_message(muted_topic_message_id, "muted topic");
    received_reaction(reaction_event(muted_topic_message_id, alice.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
    assert.equal(notices.shown_count, 0);

    // This holds for a message we have to fetch to find out where it is.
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

    // A reaction to an uncached message in a conversation that is not muted
    // counts once its message arrives.
    received_reaction(reaction_event(4620, alice.user_id));
    assert.equal(fetches.length, 2);
    const fetch_4620 = fetches.at(-1);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
    fetch_4620.success({messages: [raw_message(4620)]});
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 1);
});

test("muting or deleting takes a counted reaction out of the count", ({override}) => {
    // Restored after the test, so that it can mute and unmute the channel.
    override(general, "is_muted", false);

    // Which reactions count is decided when the count is read, so unmuting
    // puts a reaction back.
    cache_message(4700, "later muted");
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

    // Deleting a message discards its reactions from the count.
    new_reactions.discard_new_reactions_to_messages([4700]);
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);

    // A message no longer cached is gone from the reactions view too.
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
    const message = message_store.get(message_id);

    function list_showing(shown_message) {
        return {get: (id) => (shown_message?.id === id ? shown_message : undefined)};
    }

    // On screen: the user watches the reaction land, so pointing them at the
    // reactions view would be noise.
    override(message_viewport, "viewport_is_visible_and_focused", () => true);
    override(message_lists, "current", list_showing(message));
    override(message_viewport, "is_message_visible", viewport_showing(message_id));
    received_reaction(reaction_event(message_id, alice.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);

    // Scrolled out of sight in the conversation the user is reading.
    override(message_viewport, "is_message_visible", viewport_showing());
    received_reaction(reaction_event(message_id, bob.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);

    // That holds without a desktop notification to take them there, too.
    override(user_settings, "enable_reaction_desktop_notifications", false);
    count_sounds(override);
    received_reaction(reaction_event(message_id, bob.user_id, thumbs_up));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
    override(user_settings, "enable_reaction_desktop_notifications", true);
    override(user_settings, "enable_reaction_audible_notifications", false);

    // Narrowed to a conversation that does not contain the message, the
    // reaction has nowhere else to show up, and counts.
    override(message_lists, "current", list_showing(undefined));
    received_reaction(reaction_event(message_id, cindy.user_id));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 1);

    // A reaction that arrives while the feed is not in front of the user
    // counts too, even with the message in the current list.
    override(message_lists, "current", list_showing(message));
    override(message_viewport, "viewport_is_visible_and_focused", () => false);
    received_reaction(reaction_event(message_id, alice.user_id, thumbs_up));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 2);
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

    // The batch updates the row before its messages arrive, and the fetch
    // updates it again once their reactions are counted.
    reaction_events.received_reactions([
        added(reaction_event(5000, alice.user_id)),
        added(reaction_event(5010, bob.user_id)),
    ]);
    assert.deepEqual(counts_shown, [0]);
    fetches.at(-1).success({messages: [raw_message(5000), raw_message(5010)]});
    assert.deepEqual(counts_shown, [0, 2]);

    // A failed fetch updates the row too, as a message something else cached
    // meanwhile still has its reactions counted.
    received_reaction(reaction_event(5020, alice.user_id));
    assert.deepEqual(counts_shown, [0, 2, 2]);
    cache_message(5020);
    fetches.at(-1).error();
    assert.deepEqual(counts_shown, [0, 2, 2, 3]);
});
