"use strict";

const assert = require("node:assert/strict");

const {
    clear_buddy_list,
    override_user_matches_narrow_using_loaded_data,
    buddy_list_add_user_matching_view,
    buddy_list_add_other_user,
    stub_buddy_list_elements,
} = require("./lib/buddy_list.cjs");
const {make_realm} = require("./lib/example_realm.cjs");
const {make_stream} = require("./lib/example_stream.cjs");
const {make_user} = require("./lib/example_user.cjs");
const {make_message_list} = require("./lib/message_list.cjs");
const {mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");
const blueslip = require("./lib/zblueslip.cjs");
const {$} = require("./lib/zjquery.cjs");

const _document = {
    hasFocus() {
        return true;
    },
    to_$() {
        return $("document-stub");
    },
};

const browser_idle_detection = mock_esm("../src/browser_idle_detection");
const buddy_list_presence = mock_esm("../src/buddy_list_presence");
const {electron_bridge} = mock_esm("../src/electron_bridge", {electron_bridge: {}});
const keydown_util = mock_esm("../src/keydown_util", {handle() {}});
const padded_widget = mock_esm("../src/padded_widget");
const pm_list = mock_esm("../src/pm_list");
const popovers = mock_esm("../src/popovers");
const settings_data = mock_esm("../src/settings_data");
const sidebar_ui = mock_esm("../src/sidebar_ui");
const scroll_util = mock_esm("../src/scroll_util");
const background_task = mock_esm("../src/background_task");

set_global("document", _document);

const muted_users = zrequire("muted_users");
const presence = zrequire("presence");
const people = zrequire("people");
const buddy_data = zrequire("buddy_data");
const {buddy_list} = zrequire("buddy_list");
const activity = zrequire("activity");
const activity_ui = zrequire("activity_ui");
const stream_data = zrequire("stream_data");
const unread = zrequire("unread");
const peer_data = zrequire("peer_data");
const message_lists = zrequire("message_lists");
const util = zrequire("util");
const {set_current_user, set_realm} = zrequire("state_data");
const {initialize_user_settings} = zrequire("user_settings");

const current_user = {};
set_current_user(current_user);
const realm = make_realm();
set_realm(realm);
const user_settings = {};
initialize_user_settings({user_settings});

const me = make_user({
    email: "me@zulip.com",
    user_id: 999,
    full_name: "Me Myself",
});

const alice = make_user({
    email: "alice@zulip.com",
    user_id: 1,
    full_name: "Alice Smith",
});
const fred = make_user({
    email: "fred@zulip.com",
    user_id: 2,
    full_name: "Fred Flintstone",
});
const jill = make_user({
    email: "jill@zulip.com",
    user_id: 3,
    full_name: "Jill Hill",
});
const mark = make_user({
    email: "mark@zulip.com",
    user_id: 4,
    full_name: "Marky Mark",
});
const norbert = make_user({
    email: "norbert@zulip.com",
    user_id: 5,
    full_name: "Norbert Oswald",
});

const zoe = make_user({
    email: "zoe@example.com",
    user_id: 6,
    full_name: "Zoe Yang",
});

people.add_active_user(alice, "server_events");
people.add_active_user(fred, "server_events");
people.add_active_user(jill, "server_events");
people.add_active_user(mark, "server_events");
people.add_active_user(norbert, "server_events");
people.add_active_user(zoe, "server_events");
people.add_active_user(me, "server_events");
people.initialize_current_user(me.user_id);

const $alice_stub = $.create("alice stub");
const $fred_stub = $.create("fred stub");

const rome_sub = make_stream({
    name: "Rome",
    subscribed: true,
    stream_id: 1001,
});
function add_sub_and_set_as_current_narrow(sub) {
    stream_data.add_sub_for_tests(sub);
    const filter_terms = [{operator: "stream", operand: String(sub.stream_id)}];
    message_lists.set_current(make_message_list(filter_terms));
}

function test(label, f) {
    run_test(label, async (helpers) => {
        helpers.override(user_settings, "presence_enabled", true);
        // Simulate a small window by having the
        // fill_screen_with_content render the entire
        // list in one pass.  We will do more refined
        // testing in the buddy_list node tests.
        helpers.override(buddy_list, "fill_screen_with_content", () => {
            buddy_list.render_more({
                chunk_size: 100,
            });
        });

        stub_buddy_list_elements();

        presence.presence_info.set(alice.user_id, {status: "active"});
        presence.presence_info.set(fred.user_id, {status: "active"});
        presence.presence_info.set(jill.user_id, {status: "active"});
        presence.presence_info.set(mark.user_id, {status: "idle"});
        presence.presence_info.set(norbert.user_id, {status: "active"});
        presence.presence_info.set(zoe.user_id, {status: "active"});
        presence.presence_info.set(me.user_id, {status: "active"});

        helpers.override(background_task, "run_async_function_without_await", noop);
        clear_buddy_list(buddy_list);
        muted_users.set_muted_users([]);

        activity.clear_for_testing();
        activity_ui.clear_for_testing();
        activity_ui.set_cursor_and_filter();
        unread.declare_bankruptcy();

        await f(helpers);

        presence.clear_internal_data();
    });
}

run_test("reload_defaults", () => {
    activity.clear_for_testing();
    activity_ui.clear_for_testing();
    blueslip.expect("warn", "get_filter_text() is called before initialization");
    assert.equal(activity_ui.get_filter_text(), "");
});

test("presence_list_full_update", ({override}) => {
    override(padded_widget, "update_padding", noop);
    let args = [];
    override(buddy_list, "items_to_html", (opts) => {
        args = opts;
        return "<presence-rows>";
    });

    $("input.user-list-filter").trigger("focus");

    const user_ids = activity_ui.build_user_sidebar();

    assert.deepEqual(user_ids, [
        me.user_id,
        alice.user_id,
        fred.user_id,
        jill.user_id,
        norbert.user_id,
        zoe.user_id,
        mark.user_id,
    ]);

    assert.equal(args.items.length, 7);
    assert.equal(args.items[0].user_id, me.user_id);
});

test("direct_message_update_dom_counts", () => {
    const $count = $.create("alice-unread-count");
    const pm_key = alice.user_id.toString();
    const $li = $.create("alice stub");
    buddy_list_add_user_matching_view(pm_key, $li);
    $li.set_find_results(".unread_count", $count);
    $count.set_parents_result("li", $li);

    const counts = new Map([[pm_key, 5]]);
    $li.addClass("user_sidebar_entry");

    activity_ui.update_dom_with_unread_counts({pm_count: counts});
    assert.equal($count.text(), "5");

    counts.set(pm_key, 0);

    activity_ui.update_dom_with_unread_counts({pm_count: counts});
    assert.equal($count.text(), "");
});

test("move users when their unread direct messages change", ({override}) => {
    const moved_user_ids = [];
    override(buddy_list, "insert_or_move", (user_ids) => {
        moved_user_ids.push(user_ids);
    });
    let num_indicator_updates = 0;
    override(buddy_list_presence, "update_indicators", () => {
        num_indicator_updates += 1;
    });
    // Unread counts in the buddy list are tested above.
    override(buddy_list, "find_li", noop);

    function add_unread_dm(message_id, user_ids) {
        unread.process_unread_message({
            id: message_id,
            type: "private",
            user_ids_string: user_ids.join(","),
            unread: true,
            mentioned: false,
            mentioned_me_directly: false,
        });
    }
    function update_unread_counts() {
        activity_ui.update_dom_with_unread_counts(unread.get_counts());
    }

    // The first update happens before the buddy list is built, so
    // nobody is moved.
    add_unread_dm(1, [alice.user_id]);
    update_unread_counts();
    assert.deepEqual(moved_user_ids, []);

    // Users who send us direct messages at the same time are moved
    // together.
    add_unread_dm(2, [fred.user_id]);
    add_unread_dm(3, [jill.user_id]);
    update_unread_counts();
    assert.deepEqual(moved_user_ids, [[fred.user_id, jill.user_id]]);

    // Fred isn't moved again if he already had unread messages.
    add_unread_dm(4, [fred.user_id]);
    update_unread_counts();
    assert.deepEqual(moved_user_ids, [[fred.user_id, jill.user_id]]);

    // Reading all of Alice's and Fred's messages moves them.
    unread.mark_as_read(1);
    unread.mark_as_read(2);
    unread.mark_as_read(4);
    update_unread_counts();
    assert.deepEqual(moved_user_ids, [
        [fred.user_id, jill.user_id],
        [alice.user_id, fred.user_id],
    ]);

    // Group direct messages don't move anyone, and neither do messages
    // from bots and unknown users, since they're never in the buddy list.
    const bot = make_user({
        email: "unread-bot@zulip.com",
        user_id: 77,
        full_name: "Unread Bot",
        is_bot: true,
    });
    people.add_active_user(bot);
    const unknown_user_id = 12345;
    add_unread_dm(5, [alice.user_id, fred.user_id]);
    add_unread_dm(6, [bot.user_id]);
    add_unread_dm(7, [unknown_user_id]);
    update_unread_counts();
    assert.equal(moved_user_ids.length, 2);
    assert.equal(num_indicator_updates, 2);
});

test("handlers", ({override, override_rewire}) => {
    let filter_key_handlers;

    override(keydown_util, "handle", (opts) => {
        filter_key_handlers = opts.handlers;
    });
    override(scroll_util, "scroll_element_into_container", noop);
    override(padded_widget, "update_padding", noop);
    override(popovers, "hide_all", noop);
    override(sidebar_ui, "hide_all", noop);

    // This is kind of weak coverage; we are mostly making sure that
    // keys and clicks got mapped to functions that don't crash.
    const $me_li = $.create("me stub");
    const $alice_li = $.create("alice stub");
    const $fred_li = $.create("fred stub");

    // Simulate a small window by having the
    // fill_screen_with_content render the entire
    // list in one pass.  We will do more refined
    // testing in the buddy_list node tests.
    override(buddy_list, "fill_screen_with_content", () => {
        buddy_list.render_more({
            chunk_size: 100,
        });
        buddy_list_add_user_matching_view(me.user_id, $me_li);
        buddy_list_add_user_matching_view(alice.user_id, $alice_li);
        buddy_list_add_user_matching_view(fred.user_id, $fred_li);
    });

    let narrowed;

    function narrow_by_user_id(user_id) {
        assert.equal(user_id, alice.user_id);
        narrowed = true;
    }

    function init() {
        $.clear_all_elements();
        stub_buddy_list_elements();

        buddy_list.start_scroll_handler = noop;
        override_rewire(util, "call_function_periodically", noop);
        override_rewire(activity, "send_presence_to_server", noop);
        activity_ui.initialize({narrow_by_user_id});

        buddy_list.populate({
            all_user_ids: [me.user_id, alice.user_id, fred.user_id],
        });
    }

    (function test_filter_keys() {
        init();
        activity_ui.user_cursor.go_to(alice.user_id);
        filter_key_handlers.ArrowDown();
        filter_key_handlers.ArrowUp();
    })();

    (function test_click_filter() {
        init();
        const e = {
            stopPropagation() {},
        };

        const handler = $("input.user-list-filter").get_on_handler("focus");
        handler(e);
    })();

    (function test_enter_key() {
        init();

        $("input.user-list-filter").val("al");
        narrowed = false;
        activity_ui.user_cursor.go_to(alice.user_id);
        filter_key_handlers.Enter();
        assert.ok(narrowed);

        // get line coverage for cleared case
        activity_ui.user_cursor.clear();
        filter_key_handlers.Enter();
    })();

    (function test_click_handler() {
        init();
        // We wire up the click handler in click_handlers.ts,
        // so this just tests the called function.
        narrowed = false;
        activity_ui.narrow_for_user({$li: $alice_li});
        assert.ok(narrowed);
    })();

    (function test_blur_filter() {
        init();
        const e = {};
        const handler = $("input.user-list-filter").get_on_handler("blur");
        handler(e);
    })();
});

test("first/prev/next", ({override, override_rewire}) => {
    override_rewire(
        buddy_data,
        "user_matches_narrow_using_loaded_data",
        override_user_matches_narrow_using_loaded_data,
    );
    override(padded_widget, "update_padding", noop);
    stub_buddy_list_elements();

    // empty list
    assert.equal(buddy_list.first_key(), undefined);
    blueslip.reset();
    blueslip.expect("error", "Couldn't find key in buddy list");
    assert.equal(buddy_list.prev_key(alice.user_id), undefined);
    blueslip.reset();
    blueslip.expect("error", "Couldn't find key in buddy list");
    assert.equal(buddy_list.next_key(alice.user_id), undefined);
    blueslip.reset();

    // one user matching the view
    clear_buddy_list(buddy_list);
    buddy_list_add_user_matching_view(alice.user_id, $alice_stub);
    buddy_list.populate({
        all_user_ids: [alice.user_id],
    });
    assert.equal(buddy_list.first_key(), alice.user_id);
    assert.equal(buddy_list.prev_key(alice.user_id), undefined);
    assert.equal(buddy_list.next_key(alice.user_id), undefined);

    // two users matching the view
    clear_buddy_list(buddy_list);
    buddy_list_add_user_matching_view(alice.user_id, $alice_stub);
    buddy_list_add_user_matching_view(fred.user_id, $fred_stub);
    buddy_list.populate({
        all_user_ids: [alice.user_id, fred.user_id],
    });
    assert.equal(buddy_list.first_key(), alice.user_id);
    assert.equal(buddy_list.prev_key(alice.user_id), undefined);
    assert.equal(buddy_list.prev_key(fred.user_id), alice.user_id);
    assert.equal(buddy_list.next_key(alice.user_id), fred.user_id);
    assert.equal(buddy_list.next_key(fred.user_id), undefined);

    // one other user
    clear_buddy_list(buddy_list);
    buddy_list_add_other_user(fred.user_id, $fred_stub);
    buddy_list.populate({
        all_user_ids: [fred.user_id],
    });
    assert.equal(buddy_list.first_key(), fred.user_id);
    assert.equal(buddy_list.prev_key(fred.user_id), undefined);
    assert.equal(buddy_list.next_key(fred.user_id), undefined);

    // two other users
    clear_buddy_list(buddy_list);
    buddy_list_add_other_user(alice.user_id, $alice_stub);
    buddy_list_add_other_user(fred.user_id, $fred_stub);
    buddy_list.populate({
        all_user_ids: [alice.user_id, fred.user_id],
    });
    assert.equal(buddy_list.first_key(), alice.user_id);
    assert.equal(buddy_list.prev_key(alice.user_id), undefined);
    assert.equal(buddy_list.prev_key(fred.user_id), alice.user_id);
    assert.equal(buddy_list.next_key(alice.user_id), fred.user_id);
    assert.equal(buddy_list.next_key(fred.user_id), undefined);

    // one user matching the view, and one other user
    clear_buddy_list(buddy_list);
    buddy_list_add_user_matching_view(alice.user_id, $alice_stub);
    buddy_list_add_other_user(alice.user_id, $fred_stub);
    buddy_list.populate({
        all_user_ids: [alice.user_id, fred.user_id],
    });
    assert.equal(buddy_list.first_key(), alice.user_id);
    assert.equal(buddy_list.prev_key(alice.user_id), undefined);
    assert.equal(buddy_list.prev_key(fred.user_id), alice.user_id);
    assert.equal(buddy_list.next_key(alice.user_id), fred.user_id);
    assert.equal(buddy_list.next_key(fred.user_id), undefined);
});

test("insert_one_user_into_empty_list", ({override}) => {
    override(buddy_list_presence, "update_indicators", noop);
    override(user_settings, "user_list_style", 2);

    override(padded_widget, "update_padding", noop);
    let num_calls = 0;
    override(buddy_list, "item_to_html", (data) => {
        assert.deepEqual(data.item, {
            href: "#narrow/dm/1-Alice-Smith",
            name: "Alice Smith",
            user_id: 1,
            is_current_user: false,
            is_placeholder_user: false,
            num_unread: 0,
            profile_picture: "/avatar/1",
            user_circle_class: "user-circle-active",
            status_emoji_info: undefined,
            status_text: undefined,
            has_status_text: false,
            user_list_style: {
                COMPACT: false,
                WITH_STATUS: true,
                WITH_AVATAR: false,
            },
            should_add_guest_user_indicator: false,
            is_unsubscribed_participant: false,
        });
        num_calls += 1;

        return "<presence-row>";
    });

    add_sub_and_set_as_current_narrow(rome_sub);

    buddy_list_add_user_matching_view(alice.user_id, $alice_stub);
    peer_data.set_subscribers(rome_sub.stream_id, [alice.user_id]);
    activity_ui.redraw_user(alice.user_id);
    assert.equal(num_calls, 1);

    clear_buddy_list(buddy_list);
    buddy_list_add_other_user(alice.user_id, $alice_stub);
    peer_data.set_subscribers(rome_sub.stream_id, []);
    activity_ui.redraw_user(alice.user_id);
    assert.equal(num_calls, 2);
});

test("insert_alice_then_fred", ({override}) => {
    let other_users_appended;
    override(buddy_list.$other_users_list[0], "append", (element) => {
        other_users_appended = element;
    });
    override(padded_widget, "update_padding", noop);
    override(buddy_list_presence, "update_indicators", noop);

    activity_ui.redraw_user(alice.user_id);
    assert.ok(other_users_appended.innerHTML.includes('data-user-id="1"'));
    assert.ok(other_users_appended.innerHTML.includes("user-circle-active"));

    activity_ui.redraw_user(fred.user_id);
    assert.ok(other_users_appended.innerHTML.includes('data-user-id="2"'));
    assert.ok(other_users_appended.innerHTML.includes("user-circle-active"));
});

test("insert_fred_then_alice_then_rename, both as users matching view", ({override}) => {
    add_sub_and_set_as_current_narrow(rome_sub);
    peer_data.set_subscribers(rome_sub.stream_id, [alice.user_id, fred.user_id]);

    let users_matching_view_appended;
    override(buddy_list.$users_matching_view_list[0], "append", (element) => {
        users_matching_view_appended = element;
    });
    override(padded_widget, "update_padding", noop);
    override(buddy_list_presence, "update_indicators", noop);
    buddy_list_add_user_matching_view(alice.user_id, $alice_stub);
    buddy_list_add_user_matching_view(fred.user_id, $fred_stub);

    activity_ui.redraw_user(fred.user_id);
    assert.ok(users_matching_view_appended.innerHTML.includes('data-user-id="2"'));
    assert.ok(users_matching_view_appended.innerHTML.includes("user-circle-active"));

    let inserted;
    $fred_stub[0].before = (element) => {
        inserted = element;
    };

    let fred_removed;
    $fred_stub[0].remove = () => {
        fred_removed = true;
    };

    activity_ui.redraw_user(alice.user_id);
    assert.ok(inserted.innerHTML.includes('data-user-id="1"'));
    assert.ok(inserted.innerHTML.includes("user-circle-active"));

    // Next rename fred to Aaron.
    const fred_with_new_name = {
        email: fred.email,
        user_id: fred.user_id,
        full_name: "Aaron",
    };
    people.add_active_user(fred_with_new_name);

    $alice_stub[0].before = (element) => {
        inserted = element;
    };

    activity_ui.redraw_user(fred_with_new_name.user_id);
    assert.ok(fred_removed);
    assert.ok(users_matching_view_appended.innerHTML.includes('data-user-id="2"'));

    // restore old Fred data
    people.add_active_user(fred);
});

test("insert_fred_then_alice_then_rename, both as other users", ({override}) => {
    add_sub_and_set_as_current_narrow(rome_sub);
    peer_data.set_subscribers(rome_sub.stream_id, []);

    let other_users_appended;
    override(buddy_list.$other_users_list[0], "append", (element) => {
        other_users_appended = element;
    });
    override(padded_widget, "update_padding", noop);
    override(buddy_list_presence, "update_indicators", noop);

    buddy_list_add_other_user(alice.user_id, $alice_stub);
    buddy_list_add_other_user(fred.user_id, $fred_stub);

    activity_ui.redraw_user(fred.user_id);
    assert.ok(other_users_appended.innerHTML.includes('data-user-id="2"'));
    assert.ok(other_users_appended.innerHTML.includes("user-circle-active"));

    let inserted;
    $fred_stub[0].before = (element) => {
        inserted = element;
    };

    let fred_removed;
    $fred_stub[0].remove = () => {
        fred_removed = true;
    };

    activity_ui.redraw_user(alice.user_id);
    assert.ok(inserted.innerHTML.includes('data-user-id="1"'));
    assert.ok(inserted.innerHTML.includes("user-circle-active"));

    // Next rename fred to Aaron.
    const fred_with_new_name = {
        email: fred.email,
        user_id: fred.user_id,
        full_name: "Aaron",
    };
    people.add_active_user(fred_with_new_name);

    $alice_stub[0].before = (element) => {
        inserted = element;
    };

    activity_ui.redraw_user(fred_with_new_name.user_id);
    assert.ok(fred_removed);
    assert.ok(other_users_appended.innerHTML.includes('data-user-id="2"'));

    // restore old Fred data
    people.add_active_user(fred);
});

test("redraw_user_not_matching_filter", ({override}) => {
    add_sub_and_set_as_current_narrow(rome_sub);
    peer_data.set_subscribers(rome_sub.stream_id, []);

    let other_users_appended;
    override(buddy_list.$other_users_list[0], "append", (element) => {
        other_users_appended = element;
    });
    override(padded_widget, "update_padding", noop);
    override(buddy_list_presence, "update_indicators", noop);

    buddy_list_add_other_user(fred.user_id, $fred_stub);
    let fred_removed = false;
    override($fred_stub[0], "remove", () => {
        fred_removed = true;
    });

    const $user_filter = $("input.user-list-filter");
    $user_filter.val("fre");
    activity_ui.redraw_user(fred.user_id);
    assert.ok(other_users_appended.innerHTML.includes(`data-user-id="${fred.user_id}"`));
    assert.ok(buddy_list.all_user_ids.includes(fred.user_id));

    other_users_appended = undefined;
    $user_filter.val("do-not-match-filter");
    activity_ui.redraw_user(fred.user_id);
    assert.ok(fred_removed);
    assert.equal(other_users_appended, undefined);
    assert.ok(!buddy_list.all_user_ids.includes(fred.user_id));
});

test("handle_users_fetched", ({override}) => {
    override(buddy_list_presence, "update_indicators", noop);
    let inserted_user_ids;
    override(buddy_list, "insert_or_move", (user_ids) => {
        inserted_user_ids = user_ids;
    });
    override(buddy_list, "all_user_ids", [alice.user_id]);

    // Fetched users who are not in the buddy list are not added to it.
    activity_ui.handle_users_fetched([alice.user_id, fred.user_id]);
    assert.deepEqual(inserted_user_ids, [alice.user_id]);

    // A filtered buddy list has no placeholder users, so every fetched
    // user is checked against the filter.
    $("input.user-list-filter").val("fre");
    activity_ui.handle_users_fetched([alice.user_id, fred.user_id]);
    assert.deepEqual(inserted_user_ids, [alice.user_id, fred.user_id]);
});

test("realm_presence_disabled", ({override}) => {
    override(realm, "realm_presence_disabled", true);

    activity_ui.redraw_user();
    activity_ui.build_user_sidebar();
});

test("redraw_muted_user", ({override}) => {
    override(buddy_list_presence, "update_indicators", noop);

    muted_users.add_muted_user(mark.user_id);
    activity_ui.redraw_user(mark.user_id);
    assert.ok(!buddy_list.all_user_ids.includes(mark.user_id));
});

function insert_mark_then_check_removed_when_ineligible(override, make_mark_ineligible) {
    add_sub_and_set_as_current_narrow(rome_sub);
    peer_data.set_subscribers(rome_sub.stream_id, []);

    let other_users_appended;
    override(buddy_list.$other_users_list[0], "append", (element) => {
        other_users_appended = element;
    });
    override(padded_widget, "update_padding", noop);

    const $mark_stub = $.create("mark stub");
    buddy_list_add_other_user(mark.user_id, $mark_stub);
    let mark_removed = false;
    $mark_stub[0].remove = () => {
        mark_removed = true;
    };

    buddy_list.insert_or_move([mark.user_id], "");
    assert.ok(other_users_appended.innerHTML.includes(`data-user-id="${mark.user_id}"`));
    assert.ok(buddy_list.all_user_ids.includes(mark.user_id));

    other_users_appended = undefined;
    make_mark_ineligible();
    buddy_list.insert_or_move([mark.user_id], "");
    assert.ok(mark_removed);
    assert.equal(other_users_appended, undefined);
    assert.ok(!buddy_list.all_user_ids.includes(mark.user_id));
}

test("insert_or_move_deactivated_user", ({override}) => {
    insert_mark_then_check_removed_when_ineligible(override, () => {
        people.deactivate(mark);
    });
    people.add_active_user(mark);
});

test("insert_or_move_muted_user", ({override}) => {
    insert_mark_then_check_removed_when_ineligible(override, () => {
        muted_users.add_muted_user(mark.user_id);
    });
});

test("insert_or_move_user_not_matching_filter", () => {
    add_sub_and_set_as_current_narrow(rome_sub);
    peer_data.set_subscribers(rome_sub.stream_id, []);

    buddy_list.insert_or_move([mark.user_id], "do-not-match-filter");
    assert.ok(!buddy_list.all_user_ids.includes(mark.user_id));
});

test("insert_or_move_bot", () => {
    add_sub_and_set_as_current_narrow(rome_sub);
    peer_data.set_subscribers(rome_sub.stream_id, []);

    const bot = make_user({
        email: "bot@zulip.com",
        user_id: 8,
        full_name: "Bot",
        is_bot: true,
    });
    people.add_active_user(bot);

    buddy_list.insert_or_move([bot.user_id], "");
    assert.ok(!buddy_list.all_user_ids.includes(bot.user_id));
});

test("update_presence_info", ({override}) => {
    override(pm_list, "update_private_messages", noop);
    override(buddy_list_presence, "update_indicators", noop);

    override(realm, "realm_presence_disabled", false);
    override(realm, "server_presence_ping_interval_seconds", 60);
    override(realm, "server_presence_offline_threshold_seconds", 200);

    let info = {
        [me.user_id]: {
            active_timestamp: 500,
            idle_timestamp: 500,
        },
    };

    const $alice_li = $.create("alice stub");
    buddy_list_add_user_matching_view(alice.user_id, $alice_li);

    let inserted;
    override(buddy_list, "insert_or_move", () => {
        inserted = true;
    });

    presence.presence_info.delete(me.user_id);
    activity_ui.update_presence_info(info);
    assert.ok(inserted);
    assert.deepEqual(presence.presence_info.get(me.user_id).status, "active");

    info = {
        [alice.user_id]: {
            active_timestamp: 500,
            idle_timestamp: 500,
        },
    };

    presence.presence_info.delete(alice.user_id);
    activity_ui.update_presence_info(info);
    assert.ok(inserted);

    const expected = {status: "active", last_active: 500};
    assert.deepEqual(presence.presence_info.get(alice.user_id), expected);

    // Test invalid and inaccessible user IDs.
    const invalid_user_id = 99;
    info = {
        [invalid_user_id]: {
            active_timestamp: 500,
            idle_timestamp: 500,
        },
    };
    activity_ui.update_presence_info(info);
    assert.equal(presence.presence_info.get(invalid_user_id), undefined);

    const inaccessible_user_id = 10;
    settings_data.user_can_access_all_other_users = () => false;
    const inaccessible_user = people.make_user(
        inaccessible_user_id,
        "user10@zulipdev.com",
        "Unknown user",
    );
    people._add_user(inaccessible_user);
    info = {
        [inaccessible_user_id]: {
            active_timestamp: 500,
            idle_timestamp: 500,
        },
    };
    activity_ui.update_presence_info(info);
    assert.equal(presence.presence_info.get(inaccessible_user_id), undefined);
});

test("check_should_redraw_new_user", ({override}) => {
    presence.presence_info.set(9999, {status: "active"});

    // A user that wasn't yet known, but has presence info should be redrawn
    // when being added.
    assert.equal(activity_ui.check_should_redraw_new_user(9999), true);

    // We don't even build the user sidebar if realm_presence_disabled is true,
    // so nothing to redraw.
    override(realm, "realm_presence_disabled", true);
    assert.equal(activity_ui.check_should_redraw_new_user(9999), false);

    override(realm, "realm_presence_disabled", false);
    // A new user that didn't have presence info should not be redrawn.
    assert.equal(activity_ui.check_should_redraw_new_user(99999), false);
});

test("browser_idle_detection_skipped_in_desktop_app", ({override, disallow}) => {
    disallow(browser_idle_detection, "supported");
    disallow(browser_idle_detection, "on_permission_change");
    override(electron_bridge, "get_idle_on_system", () => false);

    activity.reset_idle_handler_for_testing();
    activity.setup_idle_handler();

    assert.equal(activity.compute_active_status(), "active");
});

test("browser_idle_detection", async ({override, override_rewire}) => {
    override(browser_idle_detection, "supported", () => false);
    activity.setup_idle_handler();
    blueslip.expect("log", "Browser idle detector not supported");

    override(browser_idle_detection, "supported", () => true);

    let presence_update_count = 0;
    override_rewire(activity, "send_presence_to_server", () => {
        presence_update_count += 1;
    });

    let init_count = 0;
    let init_result;
    let init_promise;
    let detector_on_idle;
    let detector_on_active;
    override(browser_idle_detection, "init", ({on_idle, on_active}) => {
        init_count += 1;
        detector_on_idle = on_idle;
        detector_on_active = on_active;
        init_promise = Promise.resolve(init_result);
        return init_promise;
    });
    let stop_count = 0;
    override(browser_idle_detection, "stop", () => {
        stop_count += 1;
    });
    let handle_permission;
    override(browser_idle_detection, "on_permission_change", (on_change) => {
        handle_permission = on_change;
    });

    activity.reset_idle_handler_for_testing();
    activity.setup_idle_handler();
    activity.setup_idle_handler();

    const grant_permission = async (result) => {
        init_result = result;
        handle_permission(true);
        await init_promise;
    };

    activity.clear_for_testing();
    handle_permission(false);
    assert.equal(init_count, 0);
    presence_update_count = 0;
    activity.mark_client_active();
    assert.equal(activity.client_is_active, true);
    assert.equal(activity.compute_active_status(), "active");
    assert.equal(presence_update_count, 1);
    activity.mark_client_idle();
    assert.equal(activity.compute_active_status(), "idle");

    blueslip.expect("info", "Browser IdleDetector started", 2);
    await grant_permission("started");
    assert.equal(init_count, 1);

    presence_update_count = 0;
    detector_on_active();
    assert.equal(activity.compute_active_status(), "active");
    assert.equal(presence_update_count, 1);

    detector_on_idle();
    assert.equal(activity.compute_active_status(), "idle");
    assert.equal(presence_update_count, 1);

    activity.clear_for_testing();
    presence_update_count = 0;
    activity.mark_client_active();
    assert.equal(activity.client_is_active, true);
    assert.equal(activity.compute_active_status(), "idle");
    assert.equal(presence_update_count, 0);

    stop_count = 0;
    handle_permission(false);
    assert.equal(stop_count, 1);
    assert.equal(activity.compute_active_status(), "active");
    assert.equal(presence_update_count, 1);

    // After permission is revoked, DOM-event tracking takes over again.
    activity.mark_client_idle();
    assert.equal(activity.compute_active_status(), "idle");
    activity.mark_client_active();
    assert.equal(activity.compute_active_status(), "active");
    assert.equal(presence_update_count, 2);

    activity.mark_client_idle();
    await grant_permission({name: "AbortError"});
    assert.equal(activity.compute_active_status(), "idle");

    await grant_permission("started");
    detector_on_idle();
    activity.mark_client_active();
    assert.equal(activity.compute_active_status(), "idle");
    presence_update_count = 0;
    blueslip.expect("error", "Browser IdleDetector failed to start: error message");
    await grant_permission({name: "SomeOtherError", message: "error message"});
    assert.equal(activity.compute_active_status(), "active");
    assert.equal(presence_update_count, 1);

    activity.mark_client_idle_later.cancel();
});

test("browser_idle_detection_permission_request", async ({override}) => {
    override(electron_bridge, "electron_bridge", undefined);
    override(browser_idle_detection, "supported", () => true);
    override(browser_idle_detection, "on_permission_change", noop);

    let request_count = 0;
    override(browser_idle_detection, "request_permission", async () => {
        request_count += 1;
        throw new Error("NotAllowedError");
    });

    const off_calls = [];
    const doc_proto = Object.getPrototypeOf($("document-stub"));
    const orig_off = doc_proto.off;
    override(doc_proto, "off", function (events, handler) {
        off_calls.push({events, handler});
        return orig_off.call(this, events);
    });

    activity.reset_idle_handler_for_testing();
    activity.setup_idle_handler();

    const handler = $("document-stub").get_on_handler("keydown click");
    blueslip.expect("log", "Failed to request idle detection permission: Error: NotAllowedError");
    handler();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(request_count, 1);
    assert.deepEqual(off_calls, [{events: "keydown click", handler}]);
    assert.throws(() => $("document-stub").get_on_handler("keydown click"), {
        message: /no keydown click handler/,
    });
});
