"use strict";

const assert = require("node:assert/strict");

const _ = require("lodash");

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
const {mock_channel_get} = require("./lib/mock_channel.cjs");
const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");
const blueslip = require("./lib/zblueslip.cjs");
const {$} = require("./lib/zjquery.cjs");

const padded_widget = mock_esm("../src/padded_widget");
const message_viewport = mock_esm("../src/message_viewport");
const background_task = mock_esm("../src/background_task");
const channel = mock_esm("../src/channel");
mock_esm("../src/sidebar_header_sticky_shadow", {initialize() {}});

const buddy_data = zrequire("buddy_data");
const {BuddyList} = zrequire("buddy_list");
const message_lists = zrequire("message_lists");
const muted_users = zrequire("muted_users");
const peer_data = zrequire("peer_data");
const people = zrequire("people");
const {set_current_user, set_realm} = zrequire("state_data");
const stream_data = zrequire("stream_data");
const {initialize_user_settings} = zrequire("user_settings");

set_realm(make_realm());
initialize_user_settings({user_settings: {}});

function init_simulated_scrolling() {
    const $wrapper = $.create("#buddy_list_wrapper");
    $wrapper[0].scrollHeight = 0;
    $wrapper[0].scrollTop = 0;

    $("#buddy_list_wrapper_padding").set_height(0);

    return $wrapper[0];
}

const alice = make_user({
    email: "alice@zulip.com",
    user_id: 10,
    full_name: "Alice Smith",
});
people.add_active_user(alice);
const bob = make_user({
    email: "bob@zulip.com",
    user_id: 15,
    full_name: "Bob Smith",
});
people.add_active_user(bob);
const chris = make_user({
    email: "chris@zulip.com",
    user_id: 20,
    full_name: "Chris Smith",
});
people.add_active_user(chris);
const dave = make_user({
    email: "dave@zulip.com",
    user_id: 30,
    full_name: "Dave Jones",
});
people.add_active_user(dave);
const bot = make_user({
    email: "bot@zulip.com",
    user_id: 25,
    full_name: "Test Bot",
    is_bot: true,
});
people.add_active_user(bot);
const eve = make_user({
    email: "eve@zulip.com",
    user_id: 35,
    full_name: "Eve Smith",
});
people.add_active_user(eve);
const $alice_li = $.create("alice-stub");
const $bob_li = $.create("bob-stub");

run_test("basics", ({override}) => {
    const buddy_list = new BuddyList();
    init_simulated_scrolling();

    override(buddy_list, "items_to_html", () => "<html-stub>");
    override(message_viewport, "height", () => 550);
    override(padded_widget, "update_padding", noop);
    stub_buddy_list_elements();

    override(background_task, "run_async_function_without_await", noop);
    buddy_list.populate({
        all_user_ids: [alice.user_id],
    });

    const $alice_li = "alice-stub";

    override(buddy_list, "get_li_from_user_id", (opts) => {
        const user_id = opts.user_id;

        assert.equal(user_id, alice.user_id);
        return $alice_li;
    });

    const $li = buddy_list.find_li({
        key: alice.user_id,
    });
    assert.equal($li, $alice_li);
});

run_test("split list", ({override, override_rewire}) => {
    const buddy_list = new BuddyList();
    init_simulated_scrolling();
    stub_buddy_list_elements();

    override_rewire(
        buddy_data,
        "user_matches_narrow_using_loaded_data",
        override_user_matches_narrow_using_loaded_data,
    );

    override(buddy_list, "items_to_html", (opts) => {
        assert.ok(opts.items.length > 0);
        return "<html-stub>";
    });
    override(message_viewport, "height", () => 550);
    override(padded_widget, "update_padding", noop);

    let appended_to_users_matching_view = false;
    $("#buddy-list-users-matching-view")[0].append = (element) => {
        if (element.innerHTML === "<html-stub>") {
            appended_to_users_matching_view = true;
        }
    };

    let appended_to_other_users = false;
    $("#buddy-list-other-users")[0].append = (element) => {
        if (element.innerHTML === "<html-stub>") {
            appended_to_other_users = true;
        }
    };

    // one user matching the view
    buddy_list_add_user_matching_view(alice.user_id, $alice_li);
    override(background_task, "run_async_function_without_await", noop);
    buddy_list.populate({
        all_user_ids: [alice.user_id],
    });
    assert.ok(appended_to_users_matching_view);
    assert.ok(!appended_to_other_users);
    appended_to_users_matching_view = false;

    // one other user
    clear_buddy_list(buddy_list);
    buddy_list_add_other_user(alice.user_id, $alice_li);
    buddy_list.populate({
        all_user_ids: [alice.user_id],
    });
    assert.ok(!appended_to_users_matching_view);
    assert.ok(appended_to_other_users);
    appended_to_other_users = false;

    // a user matching the view, and another user
    clear_buddy_list(buddy_list);
    buddy_list_add_user_matching_view(alice.user_id, $alice_li);
    buddy_list_add_other_user(bob.user_id, $bob_li);
    buddy_list.populate({
        all_user_ids: [alice.user_id, bob.user_id],
    });
    assert.ok(appended_to_users_matching_view);
    assert.ok(appended_to_other_users);
});

run_test("find_li", ({override}) => {
    const buddy_list = new BuddyList();

    override(buddy_list, "fill_screen_with_content", noop);
    stub_buddy_list_elements();
    override(background_task, "run_async_function_without_await", noop);
    clear_buddy_list(buddy_list);
    buddy_list_add_user_matching_view(alice.user_id, $alice_li);
    buddy_list_add_other_user(bob.user_id, $bob_li);

    let $li = buddy_list.find_li({
        key: alice.user_id,
    });
    assert.equal($li[0], $alice_li[0]);

    $li = buddy_list.find_li({
        key: bob.user_id,
    });
    assert.equal($li[0], $bob_li[0]);
});

run_test("fill_screen_with_content early break on big list", ({override}) => {
    stub_buddy_list_elements();
    const buddy_list = new BuddyList();
    const elem = init_simulated_scrolling();
    stub_buddy_list_elements();

    let chunks_inserted = 0;
    override(buddy_list, "render_more", () => {
        elem.scrollHeight += 100;
        chunks_inserted += 1;
    });
    override(message_viewport, "height", () => 550);

    // We will have more than enough users, but still
    // only do 6 chunks of data (20 users per chunk)
    // because of exiting early from fill_screen_with_content
    // because of not scrolling enough to fetch more users.
    const num_users = 300;
    const user_ids = [];

    _.times(num_users, (i) => {
        const person = make_user({
            email: "foo" + i + "@zulip.com",
            user_id: 100 + i,
            full_name: "Somebody " + i,
        });
        people.add_active_user(person);
        user_ids.push(person.user_id);
    });

    override(background_task, "run_async_function_without_await", noop);
    buddy_list.populate({
        all_user_ids: user_ids,
    });

    // Only 6 chunks, even though that's 120 users instead of the full 300.
    assert.equal(chunks_inserted, 6);
});

run_test("big_list", ({override, override_rewire}) => {
    const buddy_list = new BuddyList();
    init_simulated_scrolling();

    stub_buddy_list_elements();
    override(padded_widget, "update_padding", noop);
    override(message_viewport, "height", () => 550);
    override_rewire(
        buddy_data,
        "user_matches_narrow_using_loaded_data",
        override_user_matches_narrow_using_loaded_data,
    );

    let items_to_html_call_count = 0;
    override(buddy_list, "items_to_html", () => {
        items_to_html_call_count += 1;
        return "<html-stub>";
    });

    const num_users = 300;
    const user_ids = [];

    // This isn't a great way of testing this, but this is here for
    // the sake of code coverage. Essentially, for a very long list,
    // these buddy list sections can collect empty messages in the middle
    // of populating (i.e. once a chunk is rendered) which later might need
    // to be removed to add users from future chunks.
    //
    // For example: chunk1 populates only users in the list of users matching,
    // the view and the empty list says "None", but chunk2 adds users to the
    // other list so the "None" message should be removed.
    //
    // Here we're just saying both lists are rendered as empty from start,
    // which doesn't actually happen, since I don't know how to properly
    // get it set in the middle of buddy_list.populate().
    $.reset_selector("#buddy-list-users-matching-view .empty-list-message");
    $("#buddy-list-users-matching-view .empty-list-message")[0].remove = noop;
    $.reset_selector("#buddy-list-other-users .empty-list-message");
    $("#buddy-list-users-matching-view .empty-list-message")[0].remove = noop;

    _.times(num_users, (i) => {
        const person = make_user({
            email: "foo" + i + "@zulip.com",
            user_id: 100 + i,
            full_name: "Somebody " + i,
        });
        people.add_active_user(person);
        if (i < 100 || i % 2 === 0) {
            buddy_list_add_user_matching_view(person.user_id, $.create("stub" + i));
        } else {
            buddy_list_add_other_user(person.user_id, $.create("stub" + i));
        }
        user_ids.push(person.user_id);
    });

    override(background_task, "run_async_function_without_await", noop);
    buddy_list.populate({
        all_user_ids: user_ids,
    });

    // Chunks are default size 20, so there should be 300/20 = 15 chunks
    // For the first 100/20 = 5 chunks, we only call to add a user matching ivew.
    // For the last 10 chunks, there are two calls: one for users_matching_view
    // and one for other_users.
    assert.equal(items_to_html_call_count, 5 + 10 * 2);
});

run_test("force_render", ({override}) => {
    const buddy_list = new BuddyList();
    buddy_list.render_count = 50;

    let num_rendered = 0;
    override(buddy_list, "render_more", (opts) => {
        num_rendered += opts.chunk_size;
    });

    buddy_list.force_render({
        pos: 60,
    });

    assert.equal(num_rendered, 60 - 50 + 3);

    // Force a contrived error case for line coverage.
    blueslip.expect("error", "cannot show user id at this position");
    buddy_list.force_render({
        pos: 10,
    });
});

run_test("find_li w/force_render", ({override}) => {
    const buddy_list = new BuddyList();

    // If we call find_li w/force_render set, and the
    // user_id is not already rendered in DOM, then the
    // widget will force-render it.
    const user_id = "999";
    const $stub_li = "stub-li";

    override(buddy_list, "get_li_from_user_id", (opts) => {
        assert.equal(opts.user_id, user_id);
        return $stub_li;
    });

    buddy_list.all_user_ids = ["foo", "bar", user_id, "baz"];

    let shown;

    override(buddy_list, "force_render", (opts) => {
        assert.equal(opts.pos, 2);
        shown = true;
    });

    const $hidden_li = buddy_list.find_li({
        key: user_id,
    });
    assert.equal($hidden_li, $stub_li);
    assert.ok(!shown);

    const $li = buddy_list.find_li({
        key: user_id,
        force_render: true,
    });

    assert.equal($li, $stub_li);
    assert.ok(shown);
});

run_test("find_li w/bad key", ({override}) => {
    const buddy_list = new BuddyList();
    override(buddy_list, "get_li_from_user_id", () => "stub-li");

    const $undefined_li = buddy_list.find_li({
        key: "not-there",
        force_render: true,
    });

    assert.deepEqual($undefined_li, undefined);
});

run_test("scrolling", ({override}) => {
    const buddy_list = new BuddyList();
    let tried_to_fill;
    override(buddy_list, "fill_screen_with_content", () => {
        tried_to_fill = true;
    });
    stub_buddy_list_elements();
    init_simulated_scrolling();
    stub_buddy_list_elements();

    override(background_task, "run_async_function_without_await", noop);
    clear_buddy_list(buddy_list);
    assert.ok(tried_to_fill);
    tried_to_fill = false;

    buddy_list.start_scroll_handler();
    $(buddy_list.scroll_container_selector).trigger("scroll");

    assert.ok(tried_to_fill);
});

run_test("other users count after a deactivation and reactivation", () => {
    set_current_user({user_id: chris.user_id});
    people.add_valid_user_id(alice.user_id);
    people.add_valid_user_id(bob.user_id);
    message_lists.set_current(
        make_message_list([{operator: "dm", operand: [alice.user_id, bob.user_id]}]),
    );
    const buddy_list = new BuddyList();
    const active_human_count = people.get_active_human_count();
    assert.equal(buddy_list.other_users_count(), active_human_count - 3);

    people.deactivate(dave);
    assert.equal(buddy_list.other_users_count(), active_human_count - 1 - 3);

    people.add_active_user(dave);
    assert.equal(buddy_list.other_users_count(), active_human_count - 3);

    message_lists.set_current(undefined);
});

run_test("channel view counts", async () => {
    set_current_user({user_id: chris.user_id});
    const rome_sub = make_stream({name: "Rome", stream_id: 1001});
    stream_data.add_sub_for_tests(rome_sub);
    peer_data.set_subscribers(rome_sub.stream_id, [alice.user_id, bob.user_id, bot.user_id]);
    message_lists.set_current(
        make_message_list(
            [
                {operator: "channel", operand: String(rome_sub.stream_id)},
                {operator: "topic", operand: "lunch"},
            ],
            {visible_participants: [alice.user_id]},
        ),
    );
    const buddy_list = new BuddyList();
    const active_human_count = people.get_active_human_count();
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 1);
    assert.equal(buddy_list.other_users_count(), active_human_count - 2);

    // A muted participant is left out of the participants, and is
    // subtracted from "this channel" only once.
    muted_users.add_muted_user(alice.user_id);
    assert.equal(buddy_list.render_data.get_all_participant_ids().size, 0);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 1);
    assert.equal(buddy_list.other_users_count(), active_human_count - 2);
    muted_users.remove_muted_user(alice.user_id);

    // Muted users are hidden from the buddy list, so they aren't
    // counted in the section they would be in.
    muted_users.add_muted_user(bob.user_id);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 0);
    assert.equal(buddy_list.other_users_count(), active_human_count - 2);

    muted_users.add_muted_user(dave.user_id);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 0);
    assert.equal(buddy_list.other_users_count(), active_human_count - 3);

    // Bots aren't counted in any section, so muting one changes nothing.
    muted_users.add_muted_user(bot.user_id);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 0);
    assert.equal(buddy_list.other_users_count(), active_human_count - 3);

    // Deactivated users aren't in "others", so a muted one isn't
    // subtracted from it.
    people.deactivate(dave);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 0);
    assert.equal(buddy_list.other_users_count(), active_human_count - 1 - 2);

    people.add_active_user(dave);
    muted_users.set_muted_users([]);
    peer_data.clear_for_testing();
    message_lists.set_current(undefined);
});

run_test("channel view counts with partial subscriber data", async () => {
    set_current_user({user_id: chris.user_id});
    const rome_sub = make_stream({name: "Rome", stream_id: 1001});
    stream_data.add_sub_for_tests(rome_sub);
    // Only Alice is loaded, but Bob is subscribed too.
    peer_data.set_subscribers(rome_sub.stream_id, [alice.user_id], false);
    peer_data.set_subscriber_count(rome_sub.stream_id, 2);
    message_lists.set_current(
        make_message_list([{operator: "channel", operand: String(rome_sub.stream_id)}]),
    );
    const buddy_list = new BuddyList();
    const active_human_count = people.get_active_human_count();

    // A whole channel view doesn't fetch the full subscriber list, so
    // we don't know which section Bob is in and leave him counted.
    muted_users.add_muted_user(bob.user_id);
    assert.equal(buddy_list.other_users_count(), active_human_count - 2);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 2);

    // Dave isn't subscribed, but we can't tell that from a partial
    // list, so he stays counted in "others".
    muted_users.add_muted_user(dave.user_id);
    assert.equal(buddy_list.other_users_count(), active_human_count - 2);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 2);

    peer_data.set_subscribers(rome_sub.stream_id, [alice.user_id, bob.user_id]);
    assert.equal(buddy_list.other_users_count(), active_human_count - 3);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 1);

    muted_users.set_muted_users([]);
    peer_data.clear_for_testing();
    message_lists.set_current(undefined);
});

run_test("topic view counts with partial subscriber data", async () => {
    set_current_user({user_id: chris.user_id});
    const rome_sub = make_stream({name: "Rome", stream_id: 1001});
    stream_data.add_sub_for_tests(rome_sub);
    // Only Alice is loaded, but Bob is subscribed too.
    peer_data.set_subscribers(rome_sub.stream_id, [alice.user_id], false);
    peer_data.set_subscriber_count(rome_sub.stream_id, 2);
    const topic_terms = [
        {operator: "channel", operand: String(rome_sub.stream_id)},
        {operator: "topic", operand: "lunch"},
    ];
    message_lists.set_current(
        make_message_list(topic_terms, {visible_participants: [bob.user_id]}),
    );
    const buddy_list = new BuddyList();
    const active_human_count = people.get_active_human_count();

    // The only sender is muted, so there are no participants to
    // check and the full subscriber list isn't fetched. Bob and
    // Dave stay counted.
    muted_users.add_muted_user(bob.user_id);
    muted_users.add_muted_user(dave.user_id);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 2);
    assert.equal(buddy_list.other_users_count(), active_human_count - 2);
    assert.ok(!peer_data.has_full_subscriber_data(rome_sub.stream_id));

    // Checking whether Alice is subscribed fetches the full
    // subscriber list, so Bob and Dave are left out of their
    // sections.
    message_lists.set_current(
        make_message_list(topic_terms, {visible_participants: [alice.user_id, bob.user_id]}),
    );
    mock_channel_get(channel, (opts) => {
        assert.equal(opts.url, `/json/streams/${rome_sub.stream_id}/members`);
        opts.success({subscribers: [alice.user_id, bob.user_id]});
    });
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 0);
    assert.equal(buddy_list.other_users_count(), active_human_count - 3);
    assert.ok(peer_data.has_full_subscriber_data(rome_sub.stream_id));

    muted_users.set_muted_users([]);
    peer_data.clear_for_testing();
    message_lists.set_current(undefined);
});

run_test("direct message view counts with deactivated users", async () => {
    set_current_user({user_id: chris.user_id});
    people.add_valid_user_id(alice.user_id);
    people.add_valid_user_id(bob.user_id);
    people.add_valid_user_id(bot.user_id);
    message_lists.set_current(
        make_message_list([{operator: "dm", operand: [alice.user_id, bob.user_id, bot.user_id]}]),
    );
    const active_human_count = people.get_active_human_count();

    // Bots aren't counted in the conversation.
    const buddy_list = new BuddyList();
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 3);
    assert.equal(buddy_list.other_users_count(), active_human_count - 3);

    // A deactivated user is still part of the conversation, but is
    // no longer an active user, so "others" doesn't subtract them.
    people.deactivate(bob);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 3);
    assert.equal(buddy_list.other_users_count(), active_human_count - 1 - 2);

    // A deactivated bot was never counted, so "others" doesn't change.
    people.deactivate(bot);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 3);
    assert.equal(buddy_list.other_users_count(), active_human_count - 1 - 2);

    people.add_active_user(bob);
    people.add_active_user(bot);
    message_lists.set_current(undefined);
});

run_test("direct message view counts with muted users", async () => {
    set_current_user({user_id: chris.user_id});
    people.add_valid_user_id(alice.user_id);
    people.add_valid_user_id(bob.user_id);
    people.add_valid_user_id(bot.user_id);
    message_lists.set_current(
        make_message_list([{operator: "dm", operand: [alice.user_id, bob.user_id, bot.user_id]}]),
    );
    const active_human_count = people.get_active_human_count();

    const buddy_list = new BuddyList();
    // Muted users are hidden from the buddy list, so they aren't
    // counted in the section they would be in.
    muted_users.add_muted_user(bob.user_id);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 2);
    assert.equal(buddy_list.other_users_count(), active_human_count - 3);

    // Dave isn't in the conversation, so muting him takes him out
    // of "others".
    muted_users.add_muted_user(dave.user_id);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 2);
    assert.equal(buddy_list.other_users_count(), active_human_count - 4);

    // Bots aren't counted in the conversation, so muting one changes
    // nothing.
    muted_users.add_muted_user(bot.user_id);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 2);
    assert.equal(buddy_list.other_users_count(), active_human_count - 4);

    // A deactivated user is still part of the conversation, so a
    // muted one is still left out of its count.
    people.deactivate(bob);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 2);
    assert.equal(buddy_list.other_users_count(), active_human_count - 1 - 3);

    people.add_active_user(bob);
    muted_users.set_muted_users([]);
    message_lists.set_current(undefined);
});

run_test("counts outside channel and direct message views", async () => {
    set_current_user({user_id: chris.user_id});
    message_lists.set_current(undefined);
    const buddy_list = new BuddyList();
    assert.ok(buddy_list.render_data.hide_headers);
    const active_human_count = people.get_active_human_count();
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 0);
    assert.equal(buddy_list.other_users_count(), active_human_count);

    // Every user is in "others" here, so a muted user is subtracted
    // from it.
    muted_users.add_muted_user(bob.user_id);
    assert.equal(await buddy_list.non_participant_users_matching_view_count(), 0);
    assert.equal(buddy_list.other_users_count(), active_human_count - 1);

    muted_users.set_muted_users([]);
});

function set_sort_order(sort_order, users) {
    sort_order.splice(0, sort_order.length, ...users.map((user) => user.user_id));
}

// Makes a buddy list that sorts users by their position in `sort_order`,
// on a screen with room for `rows_on_screen` users.
let padded_rows;

function make_buddy_list(override, sort_order, rows_on_screen) {
    const buddy_list = new BuddyList();
    init_simulated_scrolling();
    stub_buddy_list_elements();
    override(padded_widget, "update_padding", ({shown_rows, total_rows}) => {
        padded_rows = {shown_rows, total_rows};
    });
    override(background_task, "run_async_function_without_await", noop);
    override(buddy_list, "items_to_html", () => "<html-stub>");
    override(buddy_list, "item_to_html", () => "<html-stub>");
    override(buddy_list, "find_li", () => ({before: noop, remove: noop}));
    override(buddy_list, "fill_screen_with_content", () => {
        const rows_to_fill = rows_on_screen - buddy_list.render_count;
        if (rows_to_fill > 0) {
            buddy_list.render_more({chunk_size: rows_to_fill});
        }
    });
    override(
        buddy_list,
        "compare_function",
        (a, b) => sort_order.indexOf(a) - sort_order.indexOf(b),
    );
    buddy_list.populate({all_user_ids: [...sort_order]});
    return buddy_list;
}

function assert_sorted_and_rendered(buddy_list, sort_order, render_count) {
    assert.deepEqual(buddy_list.all_user_ids, sort_order);
    assert.equal(buddy_list.render_count, render_count);
    assert.deepEqual(padded_rows, {shown_rows: render_count, total_rows: sort_order.length});
    assert.deepEqual(buddy_list.other_users_section.user_ids, sort_order.slice(0, render_count));
}

run_test("insert_or_move users who are not rendered", ({override}) => {
    const sort_order = [];
    set_sort_order(sort_order, [alice, bob, chris, dave, eve]);
    const buddy_list = make_buddy_list(override, sort_order, 3);
    assert_sorted_and_rendered(buddy_list, sort_order, 3);

    // Eve isn't rendered yet, and moves to the top.
    set_sort_order(sort_order, [eve, alice, bob, chris, dave]);
    buddy_list.insert_or_move([eve.user_id], "");
    assert_sorted_and_rendered(buddy_list, sort_order, 4);

    // Alice moves below the rendered users, so she isn't rendered until
    // the list is scrolled down to her.
    set_sort_order(sort_order, [eve, bob, chris, dave, alice]);
    buddy_list.insert_or_move([alice.user_id], "");
    assert_sorted_and_rendered(buddy_list, sort_order, 3);

    // When Eve moves below the rendered users, Dave is rendered to fill
    // the screen.
    set_sort_order(sort_order, [bob, chris, dave, alice, eve]);
    buddy_list.insert_or_move([eve.user_id], "");
    assert_sorted_and_rendered(buddy_list, sort_order, 3);

    buddy_list.render_more({chunk_size: 10});
    assert_sorted_and_rendered(buddy_list, sort_order, 5);

    // Once everyone is rendered, users moved to the bottom are rendered.
    set_sort_order(sort_order, [chris, dave, alice, eve, bob]);
    buddy_list.insert_or_move([bob.user_id], "");
    assert_sorted_and_rendered(buddy_list, sort_order, 5);
});

run_test("insert_or_move several users at once", ({override}) => {
    const sort_order = [];
    set_sort_order(sort_order, [alice, bob, chris, dave, eve]);
    const buddy_list = make_buddy_list(override, sort_order, 10);

    set_sort_order(sort_order, [chris, dave, bob, eve, alice]);
    buddy_list.insert_or_move([bob.user_id, alice.user_id], "");
    assert_sorted_and_rendered(buddy_list, sort_order, 5);
});
