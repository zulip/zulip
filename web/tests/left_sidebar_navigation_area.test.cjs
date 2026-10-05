"use strict";

const assert = require("node:assert/strict");

const {mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const message_viewport = mock_esm("../src/message_viewport");
mock_esm("../src/resize", {
    resize_stream_filters_container() {},
});

const {Filter} = zrequire("../src/filter");
const left_sidebar_navigation_area = zrequire("left_sidebar_navigation_area");
const message_store = zrequire("message_store");
const new_reactions = zrequire("new_reactions");
const people = zrequire("people");
const scheduled_messages = zrequire("scheduled_messages");
const message_reminder = zrequire("message_reminder");
const ui_util = zrequire("ui_util");
const unread_ops = zrequire("unread_ops");

const me = {user_id: 1, email: "me@example.com", full_name: "Me Myself"};
const alice = {user_id: 2, email: "alice@example.com", full_name: "Alice"};
const bob = {user_id: 3, email: "bob@example.com", full_name: "Bob"};
people.add_active_user(me);
people.add_active_user(alice);
people.add_active_user(bob);
people.initialize_current_user(me.user_id);

function cache_my_message(message_id) {
    // A new reaction counts only while its message is cached.
    message_store.update_message_cache({
        message: {id: message_id, type: "private", sender_id: me.user_id, topic_links: []},
    });
}

function my_reaction_event(message_id, user_id) {
    return {
        message_id,
        message_sender_id: me.user_id,
        user_id,
        reaction_type: "unicode_emoji",
        emoji_name: "tada",
        emoji_code: "1f389",
    };
}

run_test("narrowing", ({override_rewire}) => {
    override_rewire(
        left_sidebar_navigation_area,
        "select_top_left_corner_item",
        (narrow_to_activate) => {
            const targets = [
                ".top_left_mentions",
                ".top_left_my_reactions",
                ".top_left_starred_messages",
                ".top_left_all_messages",
                ".top_left_recent_view",
                ".top_left_inbox",
            ];
            for (const target of targets) {
                $(target).removeClass("top-left-active-filter");
            }
            if (narrow_to_activate !== "") {
                $(narrow_to_activate).addClass("top-left-active-filter");
            }
        },
    );

    let filter = new Filter([{operator: "is", operand: "mentioned"}]);

    // activating narrow

    left_sidebar_navigation_area.handle_narrow_activated(filter);
    assert.ok($(".top_left_mentions").hasClass("top-left-active-filter"));

    filter = new Filter([{operator: "is", operand: "starred"}]);
    left_sidebar_navigation_area.handle_narrow_activated(filter);
    assert.ok($(".top_left_starred_messages").hasClass("top-left-active-filter"));

    filter = new Filter([{operator: "in", operand: "home"}]);
    left_sidebar_navigation_area.handle_narrow_activated(filter);
    assert.ok($(".top_left_all_messages").hasClass("top-left-active-filter"));

    // Opening the reactions view is how the client learns that the user has
    // looked at the new reactions it was counting, so it clears the count.
    $(".top_left_my_reactions").set_find_results(".unread_count", $("<my-reactions-narrow-count>"));
    cache_my_message(1);
    new_reactions.increment_new_reaction_count(my_reaction_event(1, 2));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 1);
    filter = new Filter([
        {operator: "sender", operand: me.user_id},
        {operator: "has", operand: "reaction"},
    ]);
    left_sidebar_navigation_area.handle_narrow_activated(filter);
    assert.ok($(".top_left_my_reactions").hasClass("top-left-active-filter"));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
    assert.equal($("<my-reactions-narrow-count>").text(), "");

    // A reaction that arrives while the reactions view is open counts until
    // the user leaves the view, which clears it too. A reactions view for
    // someone else's messages is a different narrow, so going there leaves
    // the view.
    const my_reactions_filter = filter;
    new_reactions.increment_new_reaction_count(my_reaction_event(1, 2));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 1);
    filter = new Filter([
        {operator: "sender", operand: 2},
        {operator: "has", operand: "reaction"},
    ]);
    left_sidebar_navigation_area.handle_narrow_activated(filter);
    assert.ok(!$(".top_left_my_reactions").hasClass("top-left-active-filter"));
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);

    // Moving between other views leaves the count alone.
    new_reactions.increment_new_reaction_count(my_reaction_event(1, 2));
    left_sidebar_navigation_area.handle_narrow_activated(filter);
    left_sidebar_navigation_area.handle_narrow_activated(
        new Filter([{operator: "is", operand: "starred"}]),
    );
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 1);

    // Leaving the reactions view for a view that is not a narrow, such as
    // Inbox, clears the count as well.
    set_global("setTimeout", (f) => {
        f();
    });
    left_sidebar_navigation_area.handle_narrow_activated(my_reactions_filter);
    new_reactions.increment_new_reaction_count(my_reaction_event(1, 2));
    left_sidebar_navigation_area.highlight_inbox_view();
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);

    // deactivating narrow

    left_sidebar_navigation_area.handle_narrow_activated(new Filter([]));

    assert.ok(!$(".top_left_all_messages").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_mentions").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_starred_messages").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_recent_view").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_inbox").hasClass("top-left-active-filter"));

    left_sidebar_navigation_area.highlight_recent_view();
    assert.ok(!$(".top_left_all_messages").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_mentions").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_starred_messages").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_inbox").hasClass("top-left-active-filter"));
    assert.ok($(".top_left_recent_view").hasClass("top-left-active-filter"));

    left_sidebar_navigation_area.handle_narrow_activated(new Filter([]));
    left_sidebar_navigation_area.highlight_inbox_view();
    assert.ok(!$(".top_left_all_messages").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_mentions").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_starred_messages").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_recent_view").hasClass("top-left-active-filter"));
    assert.ok($(".top_left_inbox").hasClass("top-left-active-filter"));

    left_sidebar_navigation_area.highlight_all_messages_view();
    assert.ok(!$(".top_left_mentions").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_starred_messages").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_recent_view").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_inbox").hasClass("top-left-active-filter"));
    assert.ok($(".top_left_all_messages").hasClass("top-left-active-filter"));
});

run_test("reactions on screen", ({override}) => {
    $(".top_left_my_reactions").set_find_results(".unread_count", $("<my-reactions-narrow-count>"));
    new_reactions.mark_all_new_reactions_as_seen();
    cache_my_message(41);
    cache_my_message(42);
    new_reactions.increment_new_reaction_count(my_reaction_event(41, alice.user_id));
    new_reactions.increment_new_reaction_count(my_reaction_event(41, bob.user_id));
    new_reactions.increment_new_reaction_count(my_reaction_event(42, alice.user_id));

    let viewport_is_visible_and_focused = true;
    let on_screen_message_ids = new Set();
    override(
        message_viewport,
        "viewport_is_visible_and_focused",
        () => viewport_is_visible_and_focused,
    );
    const measured_message_ids = [];
    override(message_viewport, "is_message_visible", (message_id) => {
        measured_message_ids.push(message_id);
        return on_screen_message_ids.has(message_id);
    });

    unread_ops.process_visible();
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 3);
    // Each message is measured once, however many of its reactions count.
    assert.deepEqual(measured_message_ids, [41, 42]);

    // A message the user is not looking at, because the window is
    // unfocused or covered, keeps counting.
    viewport_is_visible_and_focused = false;
    on_screen_message_ids = new Set([41]);
    unread_ops.process_visible();
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 3);
    viewport_is_visible_and_focused = true;

    // A message coming into view stops counting the reactions on it,
    // wherever the user is viewing it from.
    unread_ops.process_visible();
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 1);
    assert.equal($("<my-reactions-narrow-count>").text(), "1");

    on_screen_message_ids = new Set([42]);
    unread_ops.process_visible();
    assert.equal(new_reactions.get_new_reaction_count_for_left_sidebar(), 0);
    assert.equal($("<my-reactions-narrow-count>").text(), "");
});

run_test("update_count_in_dom", () => {
    function make_elem($elem, count_selector) {
        const $count = $(count_selector);
        $elem.set_find_results(".unread_count", $count);
        $count.set_parent($elem);

        return $elem;
    }

    const counts = {
        mentioned_message_count: 222,
        home_unread_messages: 333,
        stream_unread_messages: 666,
        stream_count: new Map(),
    };
    message_reminder.set_reminders_by_id_for_testing(new Map([[1, {id: 1}]]));
    scheduled_messages.set_scheduled_messages_by_id_for_testing(
        new Map([
            [1, {id: 1}],
            [2, {id: 2}],
        ]),
    );

    $(".selected-home-view").set_find_results(".sidebar-menu-icon", $("<menu-icon>"));

    make_elem($(".top_left_mentions"), "<mentioned-count>");

    make_elem($(".top_left_inbox"), "<home-count>");

    make_elem($(".selected-home-view"), "<home-count>");

    make_elem($(".top_left_condensed_unread_marker"), "<condensed-unread-count>");

    make_elem($(".top_left_starred_messages"), "<starred-count>");

    make_elem($(".top_left_scheduled_messages"), "<scheduled-count>");

    make_elem($(".top_left_reminders"), "<reminders-count>");

    make_elem($(".top_left_my_reactions"), "<my-reactions-count>");

    cache_my_message(10);
    new_reactions.increment_new_reaction_count(my_reaction_event(10, 2));
    new_reactions.increment_new_reaction_count(my_reaction_event(10, 3));

    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, false);
    left_sidebar_navigation_area.update_starred_count(444, false);
    left_sidebar_navigation_area.update_scheduled_messages_row();
    left_sidebar_navigation_area.update_reminders_row();

    assert.equal($("<mentioned-count>").text(), "222");
    assert.equal($("<home-count>").text(), "333");
    assert.equal($("<condensed-unread-count>").text(), "333");
    assert.equal($("<starred-count>").text(), "444");
    assert.equal($("<scheduled-count>").text(), "2");
    assert.equal($("<reminders-count>").text(), "1");
    assert.equal($("<my-reactions-count>").text(), "2");
    assert.ok(!$(".top_left_scheduled_messages").hasClass("hidden-by-filters"));
    assert.ok(!$(".top_left_reminders").hasClass("hidden-by-filters"));
    assert.ok($(".top_left_my_reactions").hasClass("new-unread"));

    counts.mentioned_message_count = 0;
    new_reactions.mark_all_new_reactions_as_seen();
    message_reminder.set_reminders_by_id_for_testing(new Map());
    scheduled_messages.set_scheduled_messages_by_id_for_testing(new Map());

    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, false);
    // Starred count is hidden.
    left_sidebar_navigation_area.update_starred_count(444, true);
    left_sidebar_navigation_area.update_scheduled_messages_row();
    left_sidebar_navigation_area.update_reminders_row();

    assert.ok(!$("<mentioned-count>").visible());
    assert.equal($("<mentioned-count>").text(), "");
    assert.equal($("<starred-count>").text(), "444");
    assert.ok($(".top_left_starred_messages").hasClass("hide_starred_message_count"));
    assert.ok($(".top_left_scheduled_messages").hasClass("hidden-by-filters"));
    assert.ok($(".top_left_reminders").hasClass("hidden-by-filters"));
    assert.ok(!$("<my-reactions-count>").visible());
    assert.equal($("<my-reactions-count>").text(), "");
});

function capture_timeouts() {
    // Each callback doubles as its own timer ID, so that
    // clearTimeout can remove it from the pending list.
    const timeouts = [];
    set_global("setTimeout", (f, delay) => {
        assert.equal(delay, 2000);
        timeouts.push(f);
        return f;
    });
    set_global("clearTimeout", (f) => {
        const index = timeouts.indexOf(f);
        if (index !== -1) {
            timeouts.splice(index, 1);
        }
    });
    return timeouts;
}

function start_new_mention_highlight() {
    for (const selector of [
        ".top_left_mentions",
        ".selected-home-view",
        ".top_left_condensed_unread_marker",
        ".top_left_my_reactions",
    ]) {
        $(selector).set_find_results(".unread_count", $.create(`${selector} .unread_count`));
    }
    const counts = {
        mentioned_message_count: 0,
        home_unread_messages: 0,
    };
    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, true);

    counts.mentioned_message_count = 1;
    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, false);
    assert.ok($(".top_left_mentions").hasClass("new-unread"));
    assert.ok($(".top_left_mentions").hasClass("new-unread-highlight"));
    return counts;
}

run_test("new mention highlight ends after pulse", () => {
    const timeouts = capture_timeouts();
    start_new_mention_highlight();
    const $mentions_li = $(".top_left_mentions");

    $mentions_li.get_on_handler("animationend.new_unread animationcancel.new_unread")();
    assert.ok(!$mentions_li.hasClass("new-unread"));
    assert.ok($mentions_li.hasClass("new-unread-highlight"));
    assert.equal(timeouts.length, 1);
    timeouts[0]();
    assert.ok(!$mentions_li.hasClass("new-unread-highlight"));
});

run_test("new mention highlight ends when mention is read", () => {
    const timeouts = capture_timeouts();
    const counts = start_new_mention_highlight();
    const $mentions_li = $(".top_left_mentions");

    // Other unread count changes leave the highlight alone.
    counts.home_unread_messages = 5;
    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, false);
    assert.ok($mentions_li.hasClass("new-unread"));
    assert.equal(timeouts.length, 0);

    // Reading the mention hides the count. That cancels a running
    // pulse animation, but if the count wasn't rendered (e.g., the
    // left sidebar was hidden), the pulse never ran, and no
    // animation event will arrive.
    counts.mentioned_message_count = 0;
    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, false);
    assert.ok(!$mentions_li.hasClass("new-unread"));
    assert.ok($mentions_li.hasClass("new-unread-highlight"));
    assert.equal(timeouts.length, 1);

    // The animationcancel from a running pulse changes nothing more.
    $mentions_li.get_on_handler("animationend.new_unread animationcancel.new_unread")();
    assert.equal(timeouts.length, 1);
    timeouts[0]();
    assert.ok(!$mentions_li.hasClass("new-unread-highlight"));
});

run_test("second mention during pulse", () => {
    const timeouts = capture_timeouts();
    const counts = start_new_mention_highlight();
    const $mentions_li = $(".top_left_mentions");

    // zjquery fails on a second handler for the same events, so this
    // checks that the new mention replaces the animation handler
    // rather than adding another one.
    counts.mentioned_message_count = 2;
    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, false);

    $mentions_li.get_on_handler("animationend.new_unread animationcancel.new_unread")();
    assert.ok(!$mentions_li.hasClass("new-unread"));
    assert.equal(timeouts.length, 1);
});

run_test("second mention soon after pulse", () => {
    const timeouts = capture_timeouts();
    const counts = start_new_mention_highlight();
    const $mentions_li = $(".top_left_mentions");
    $mentions_li.get_on_handler("animationend.new_unread animationcancel.new_unread")();
    assert.equal(timeouts.length, 1);

    // Another row's new highlight leaves this row's removal pending.
    ui_util.do_new_unread_animation($("#direct-messages-section-header"));
    assert.equal(timeouts.length, 1);

    // The new mention's highlight needs .new-unread-highlight for its
    // own fade-out, so the earlier highlight's removal of it is
    // cancelled.
    counts.mentioned_message_count = 2;
    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, false);
    assert.equal(timeouts.length, 0);
    assert.ok($mentions_li.hasClass("new-unread-highlight"));

    $mentions_li.get_on_handler("animationend.new_unread animationcancel.new_unread")();
    assert.equal(timeouts.length, 1);
    timeouts[0]();
    assert.ok(!$mentions_li.hasClass("new-unread-highlight"));
});
