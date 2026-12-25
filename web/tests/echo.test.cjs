"use strict";

const assert = require("node:assert/strict");

const {make_user_group} = require("./lib/example_group.cjs");
const {make_realm} = require("./lib/example_realm.cjs");
const {make_stream} = require("./lib/example_stream.cjs");
const {make_user} = require("./lib/example_user.cjs");
const {clock, mock_esm, zrequire} = require("./lib/namespace.cjs");
const {make_stub} = require("./lib/stub.cjs");
const {run_test, noop} = require("./lib/test.cjs");
const blueslip = require("./lib/zblueslip.cjs");
const {$} = require("./lib/zjquery.cjs");

const browser_history = mock_esm("../src/browser_history");
const compose_notifications = mock_esm("../src/compose_notifications");
const compose_ui = mock_esm("../src/compose_ui");
const drafts = mock_esm("../src/drafts", {
    draft_model: {
        deleteDrafts: noop,
    },
    clear_is_sending_saving: noop,
    notify_draft_rerender: noop,
});
const hash_util = mock_esm("../src/hash_util");
const local_message = mock_esm("../src/local_message");
const markdown = mock_esm("../src/markdown");
const message_lists = mock_esm("../src/message_lists");
const message_events_util = mock_esm("../src/message_events_util");
const pm_list = mock_esm("../src/pm_list");
const stream_list = mock_esm("../src/stream_list");

let disparities = [];

mock_esm("../src/message_live_update", {
    update_message_in_all_views() {},
});

mock_esm("../src/sent_messages", {
    mark_disparity(local_id) {
        disparities.push(local_id);
    },
    report_event_received() {},
});

const message_store = mock_esm("../src/message_store", {
    get: () => ({failed_request: true}),

    update_booleans() {},

    maybe_update_raw_content() {},

    update_message_content(message, new_content) {
        message.content = new_content;
    },

    convert_raw_message_to_message_with_booleans() {},
});

message_lists.current = {
    view: {
        rerender_messages: noop,
        change_message_id: noop,
    },
    data: {
        filter: {
            can_apply_locally() {
                return true;
            },
            has_exactly_channel_topic_operators() {
                return true;
            },
            adjust_with_operand_to_message: noop,
            terms: noop,
        },
    },
    change_message_id: noop,
    replace_message: noop,
    add_messages: noop,
    remove_and_rerender: noop,
};
const home_msg_list = {
    view: {
        rerender_messages: noop,
        change_message_id: noop,
    },
    data: {
        filter: {
            can_apply_locally() {
                return true;
            },
        },
    },
    preserver_rendered_state: true,
    change_message_id: noop,
    replace_message: noop,
    add_messages: noop,
    remove_and_rerender: noop,
};
message_lists.all_rendered_message_lists = () => [home_msg_list, message_lists.current];
message_lists.non_rendered_data = () => [];

const echo = zrequire("echo");
const echo_state = zrequire("echo_state");
const people = zrequire("people");
const pm_conversations = zrequire("pm_conversations");
const server_time = zrequire("server_time");
const {set_current_user, set_realm} = zrequire("state_data");
const stream_data = zrequire("stream_data");
const stream_topic_history = zrequire("stream_topic_history");
const user_groups = zrequire("user_groups");

const current_user = {};
set_current_user(current_user);
const realm = make_realm();
set_realm(realm);

const general_sub = make_stream({
    stream_id: 101,
    name: "general",
    subscribed: true,
});
stream_data.add_sub_for_tests(general_sub);

run_test("try_deliver_locally with group mentions", ({override}) => {
    override(current_user, "user_id", 123);
    people.add_active_user(make_user({user_id: 123}));
    people.initialize_current_user(123);
    user_groups.add(
        make_user_group({
            name: "allowed",
            can_mention_group: {
                direct_members: [123],
                direct_subgroups: [],
            },
        }),
    );
    user_groups.add(
        make_user_group({
            name: "restricted",
            can_mention_group: {
                direct_members: [],
                direct_subgroups: [],
            },
        }),
    );
    user_groups.add(
        make_user_group({
            name: "deactivated",
            deactivated: true,
            can_mention_group: {direct_members: [], direct_subgroups: []},
        }),
    );
    const mention_permission_group = user_groups.add(make_user_group({members: [123]}));
    override(markdown, "contains_backend_only_syntax", () => false);
    override(markdown, "render", (content) => ({content, flags: []}));
    override(markdown, "get_topic_links", () => []);
    override(compose_ui, "is_expanded", () => false);

    let reserved_local_ids = 0;
    override(local_message, "get_next_id_float", () => {
        reserved_local_ids += 1;
        return 100.01;
    });

    for (const [content, group_names, should_echo] of [
        ["Hello", [], true],
        ["@*allowed*", ["allowed"], true],
        ["@*unknown*", ["unknown"], true],
        ["@*restricted*", ["restricted"], false],
        ["@_*restricted*", [], true],
        ["@*deactivated*", ["deactivated"], true],
        ["@*allowed* @*restricted*", ["allowed", "restricted"], false],
    ]) {
        override(markdown, "get_user_group_mentions", (text) => {
            assert.equal(text, content);
            return group_names;
        });
        const previous_reserved_local_ids = reserved_local_ids;
        let inserted_message = false;
        const message = echo.try_deliver_locally(
            {
                type: "stream",
                stream_id: general_sub.stream_id,
                topic: "test",
                content,
            },
            ({raw_messages}) => {
                inserted_message = true;
                assert.equal(raw_messages[0].raw_content, content);
                return raw_messages;
            },
        );
        assert.equal(message !== undefined, should_echo, content);
        assert.equal(
            reserved_local_ids - previous_reserved_local_ids,
            Number(should_echo),
            content,
        );
        assert.equal(inserted_message, should_echo, content);
    }

    override(markdown, "get_user_group_mentions", (content) => {
        assert.ok(["@*allowed*", "@*restricted*"].includes(content));
        return content === "@*allowed*" ? ["allowed"] : ["restricted"];
    });
    override(realm, "realm_direct_message_initiator_group", mention_permission_group.id);
    people.add_active_user(make_user({user_id: 321}));
    let inserted_private_message = false;
    const insert_private_message = ({raw_messages}) => {
        inserted_private_message = true;
        return raw_messages;
    };
    assert.notEqual(
        echo.try_deliver_locally(
            {
                type: "private",
                to_user_ids: "321",
                content: "@*allowed*",
            },
            insert_private_message,
        ),
        undefined,
    );
    assert.equal(inserted_private_message, true);
    inserted_private_message = false;
    assert.equal(
        echo.try_deliver_locally(
            {
                type: "private",
                to_user_ids: "321",
                content: "@*restricted*",
            },
            insert_private_message,
        ),
        undefined,
    );
    assert.equal(inserted_private_message, false);
});

run_test("process_from_server for un-echoed messages", () => {
    const waiting_for_ack = new Map();
    const server_messages = [
        {
            local_id: "100.1",
        },
    ];
    echo_state._patch_waiting_for_ack(waiting_for_ack);
    const non_echo_messages = echo.process_from_server(server_messages);
    assert.deepEqual(non_echo_messages, server_messages);
});

run_test("process_from_server for differently rendered messages", ({override}) => {
    let messages_to_rerender = [];

    override(home_msg_list.view, "rerender_messages", (msgs) => {
        messages_to_rerender = msgs;
    });

    // Test that we update all the booleans and the content of the message
    // in local echo.
    const old_value = "old_value";
    const new_value = "new_value";
    const waiting_for_ack = new Map([
        [
            "100.1",
            {
                content: "<p>A client rendered message</p>",
                timestamp: old_value,
                is_me_message: old_value,
                submessages: old_value,
                topic_links: old_value,
            },
        ],
    ]);
    const server_messages = [
        {
            local_id: "100.1",
            content: "<p>A server rendered message</p>",
            timestamp: new_value,
            is_me_message: new_value,
            submessages: new_value,
            topic_links: new_value,
        },
    ];
    echo_state._patch_waiting_for_ack(waiting_for_ack);
    disparities = [];
    const non_echo_messages = echo.process_from_server(server_messages);
    assert.deepEqual(non_echo_messages, []);
    assert.equal(disparities.length, 1);
    assert.deepEqual(messages_to_rerender, [
        {
            content: server_messages[0].content,
            timestamp: new_value,
            is_me_message: new_value,
            submessages: new_value,
            topic_links: new_value,
        },
    ]);
});

function set_up_local_echo(override, local_id, draft_id) {
    const deleted_draft_ids = [];
    override(drafts.draft_model, "deleteDrafts", (draft_ids) => {
        deleted_draft_ids.push(...draft_ids);
    });
    const message = {
        id: Number.parseFloat(local_id),
        local_id,
        type: "stream",
        stream_id: general_sub.stream_id,
        topic: "test",
        content: "<p>hello</p>",
        draft_id,
        locally_echoed: true,
    };
    echo.track_local_message(message);
    override(message_store, "get", () => message);
    override(message_store, "reify_message_id", () => {
        // Mirror the real conversion, which drops the local-echo fields.
        delete message.draft_id;
    });
    override(compose_notifications, "reify_message_id", noop);
    override(hash_util, "search_terms_to_hash", noop);
    override(browser_history, "update_current_history_state_data", noop);
    return {message, deleted_draft_ids};
}

run_test("process_from_server deletes the draft of a send that errored", ({override}) => {
    const {message, deleted_draft_ids} = set_up_local_echo(override, "40.01", "draft-40");

    echo.message_send_error(message.id, "Connection reset");
    assert.ok(message.failed_request);
    assert.deepEqual(deleted_draft_ids, []);

    // The server had accepted the message, so its event still arrives.
    echo.process_from_server([{id: 41, local_id: "40.01", content: message.content}]);
    assert.ok(!message.failed_request);
    assert.deepEqual(deleted_draft_ids, ["draft-40"]);
});

run_test("reify_message_id deletes a sent message's draft only once", ({override}) => {
    const {message, deleted_draft_ids} = set_up_local_echo(override, "42.01", "draft-42");

    // The send response reifies the message, then its event arrives.
    echo.reify_message_id("42.01", 43);
    assert.deepEqual(deleted_draft_ids, ["draft-42"]);
    echo.process_from_server([{id: 43, local_id: "42.01", content: message.content}]);
    assert.deepEqual(deleted_draft_ids, ["draft-42"]);
});

run_test("process_from_server for messages to add to narrow", ({override}) => {
    let messages_to_add_to_narrow = [];

    override(message_lists.current.data.filter, "can_apply_locally", () => false);
    override(message_events_util, "maybe_add_narrowed_messages", (msgs, msg_list) => {
        messages_to_add_to_narrow = msgs;
        assert.equal(msg_list, message_lists.current);
    });

    const old_value = "old_value";
    const new_value = "new_value";
    const waiting_for_ack = new Map([
        [
            "100.1",
            {
                content: "<p>rendered message</p>",
                timestamp: old_value,
                is_me_message: old_value,
                submessages: old_value,
                topic_links: old_value,
            },
        ],
    ]);
    const server_messages = [
        {
            local_id: "100.1",
            content: "<p>rendered message</p>",
            timestamp: new_value,
            is_me_message: new_value,
            submessages: new_value,
            topic_links: new_value,
        },
    ];
    echo_state._patch_waiting_for_ack(waiting_for_ack);
    const non_echo_messages = echo.process_from_server(server_messages);
    assert.deepEqual(non_echo_messages, []);
    assert.deepEqual(messages_to_add_to_narrow, [
        {
            content: server_messages[0].content,
            timestamp: new_value,
            is_me_message: new_value,
            submessages: new_value,
            topic_links: new_value,
        },
    ]);
});

run_test("abort_message keeps the draft and clears is_sending_saving", ({override}) => {
    const message = {draft_id: "dismiss-me", local_id: "60.01", id: 60};
    echo_state._patch_waiting_for_ack(new Map([["60.01", message]]));

    let cleared_draft_id;
    override(drafts, "clear_is_sending_saving", (draft_id) => {
        cleared_draft_id = draft_id;
    });
    const removed_from_lists = [];
    override(message_lists.current, "remove_and_rerender", (ids) => {
        removed_from_lists.push(...ids);
    });

    echo.abort_message(message);

    assert.equal(cleared_draft_id, "dismiss-me");
    assert.deepEqual(removed_from_lists, [60]);
});

run_test("build_display_recipient", ({override}) => {
    override(current_user, "user_id", 123);

    const params = {
        realm_users: [
            {
                user_id: 123,
                full_name: "Iago",
                email: "iago@zulip.com",
            },
            {
                email: "cordelia@zulip.com",
                full_name: "Cordelia",
                user_id: 21,
            },
        ],
    };
    const user_group_params = {
        realm_user_groups: [
            make_user_group({
                is_system_group: true,
                members: [123, 21],
            }),
        ],
    };
    params.realm_non_active_users = [];
    params.cross_realm_bots = [];
    people.initialize(current_user.user_id, params, user_group_params);

    let message = {
        type: "stream",
        stream_id: general_sub.stream_id,
        sender_email: "iago@zulip.com",
        sender_full_name: "Iago",
        sender_id: 123,
    };
    let display_recipient = echo.build_display_recipient(message);
    assert.equal(display_recipient, "general");

    message = {
        type: "private",
        to_user_ids: "21",
        private_message_recipient: "cordelia@zulip.com",
        sender_email: "iago@zulip.com",
        sender_full_name: "Iago",
        sender_id: 123,
    };
    display_recipient = echo.build_display_recipient(message);
    assert.equal(display_recipient.length, 2);

    let iago = display_recipient.find((recipient) => recipient.email === "iago@zulip.com");
    assert.equal(iago.full_name, "Iago");
    assert.equal(iago.id, 123);

    const cordelia = display_recipient.find(
        (recipient) => recipient.email === "cordelia@zulip.com",
    );
    assert.equal(cordelia.full_name, "Cordelia");
    assert.equal(cordelia.id, 21);

    message = {
        type: "private",
        to_user_ids: "123",
        private_message_recipient: "iago@zulip.com",
        sender_email: "iago@zulip.com",
        sender_full_name: "Iago",
        sender_id: 123,
    };
    display_recipient = echo.build_display_recipient(message);

    assert.equal(display_recipient.length, 1);
    iago = display_recipient.find((recipient) => recipient.email === "iago@zulip.com");
    assert.equal(iago.full_name, "Iago");
    assert.equal(iago.id, 123);
});

run_test("update_message_lists", () => {
    home_msg_list.view = {};

    const stub = make_stub();
    const view_stub = make_stub();

    home_msg_list.change_message_id = stub.f;
    home_msg_list.view.change_message_id = view_stub.f;

    echo.update_message_lists({old_id: 401, new_id: 402});

    assert.equal(stub.num_calls, 1);
    const args = stub.get_args("old", "new");
    assert.equal(args.old, 401);
    assert.equal(args.new, 402);

    assert.equal(view_stub.num_calls, 1);
    const view_args = view_stub.get_args("old", "new");
    assert.equal(view_args.old, 401);
    assert.equal(view_args.new, 402);
});

run_test("insert_local_message streams", ({override}) => {
    const fake_now = 555;
    clock.setSystemTime(new Date(fake_now * 1000));
    // Local echoes are timestamped by the server's clock, which here
    // is an hour ahead of the client's.
    server_time.update_offset(fake_now + 3600, server_time.get_request_start());

    const local_id_float = 101.01;

    let render_called = false;
    let get_topic_links_called = false;
    let insert_message_called = false;

    override(markdown, "render", () => {
        render_called = true;
    });

    override(markdown, "get_topic_links", () => {
        get_topic_links_called = true;
    });

    const insert_new_messages = (message_data) => {
        const [message] = message_data.raw_messages;
        assert.equal(message.display_recipient, "general");
        assert.equal(message.timestamp, fake_now + 3600);
        assert.equal(message.sender_email, "iago@zulip.com");
        assert.equal(message.sender_full_name, "Iago");
        assert.equal(message.sender_id, 123);
        insert_message_called = true;
        return [message];
    };

    const message_request = {
        type: "stream",
        stream_id: general_sub.stream_id,
        topic: "important note",
        sender_email: "iago@zulip.com",
        sender_full_name: "Iago",
        sender_id: 123,
    };
    echo.insert_local_message(message_request, local_id_float, insert_new_messages);

    assert.ok(render_called);
    assert.ok(get_topic_links_called);
    assert.ok(insert_message_called);
    server_time.clear_for_testing();
});

run_test("insert_local_message direct message", ({override}) => {
    const local_id_float = 102.01;

    override(current_user, "user_id", 123);

    const params = {
        realm_users: [
            {
                user_id: 123,
                full_name: "Iago",
                email: "iago@zulip.com",
            },
            {
                email: "cordelia@zulip.com",
                full_name: "Cordelia",
                user_id: 21,
            },
        ],
    };
    const user_group_params = {
        realm_user_groups: [
            make_user_group({
                is_system_group: true,
                members: [123, 21],
            }),
        ],
    };
    params.realm_non_active_users = [];
    params.cross_realm_bots = [];
    people.init();
    people.initialize(current_user.user_id, params, user_group_params);

    let render_called = false;
    let insert_message_called = false;

    const insert_new_messages = (message_data) => {
        const [message] = message_data.raw_messages;
        assert.equal(message.display_recipient.length, 2);
        insert_message_called = true;
        return [message];
    };

    override(markdown, "render", () => {
        render_called = true;
    });
    override(markdown, "get_topic_links", () => []);

    const message_request = {
        private_message_recipient: "cordelia@zulip.com",
        to_user_ids: "21",
        type: "private",
        sender_email: "iago@zulip.com",
        sender_full_name: "Iago",
        sender_id: 123,
    };
    echo.insert_local_message(message_request, local_id_float, insert_new_messages);
    assert.ok(render_called);
    assert.ok(insert_message_called);
});

run_test("edit_locally recomputes content-driven booleans", ({override}) => {
    // A content edit that drops a personal mention should immediately
    // clear the message's mention booleans from the locally rendered
    // flags, rather than leaving them stale until the server event
    // arrives (which would briefly miscolor the message).
    override(markdown, "render", () => ({
        content: "<p>edited, no longer mentions me</p>",
        flags: [],
        is_me_message: false,
    }));
    override(stream_list, "update_streams_sidebar", noop);
    override(pm_list, "update_private_messages", noop);
    override(message_lists, "all_rendered_message_lists", () => [
        {view: {rerender_messages: noop}},
    ]);

    let update_booleans_args;
    override(message_store, "update_booleans", (message, flags) => {
        update_booleans_args = {message, flags};
        message.mentioned = flags.includes("mentioned");
        message.mentioned_me_directly = flags.includes("mentioned");
    });

    const message = {
        id: 42,
        type: "stream",
        stream_id: general_sub.stream_id,
        topic: "test",
        raw_content: "@**me** original",
        content: "<p>original</p>",
        mentioned: true,
        mentioned_me_directly: true,
    };

    echo.edit_locally(message, {raw_content: "edited, no longer mentions me"});

    assert.equal(update_booleans_args.message, message);
    assert.deepEqual(update_booleans_args.flags, []);
    assert.equal(message.mentioned, false);
    assert.equal(message.mentioned_me_directly, false);
});

run_test("edit_locally moves topic links with the message", ({override}) => {
    override(stream_list, "update_streams_sidebar", noop);
    override(pm_list, "update_private_messages", noop);
    override(message_lists, "all_rendered_message_lists", () => [
        {view: {rerender_messages: noop}},
    ]);

    const message = {
        id: 43,
        type: "stream",
        stream_id: general_sub.stream_id,
        topic: "old topic",
        raw_content: "content",
    };

    let process_topic_edit_args;
    override(message_store, "process_topic_edit", (opts) => {
        process_topic_edit_args = {...opts, topic_at_call: message.topic};
    });

    echo.edit_locally(message, {new_topic: "new topic"});

    assert.deepEqual(process_topic_edit_args, {
        message_ids: [43],
        new_stream_id: general_sub.stream_id,
        new_topic: "new topic",
        topic_at_call: "old topic",
    });
    assert.equal(message.topic, "new topic");
});

run_test("test reify_message_id", ({override}) => {
    const local_id_float = 103.01;

    override(markdown, "render", noop);
    override(markdown, "get_topic_links", noop);
    override(hash_util, "search_terms_to_hash", noop);
    override(browser_history, "update_current_history_state_data", noop);

    const message_request = {
        type: "stream",
        stream_id: general_sub.stream_id,
        topic: "test",
        sender_email: "iago@zulip.com",
        sender_full_name: "Iago",
        sender_id: 123,
        draft_id: 100,
    };
    echo.insert_local_message(message_request, local_id_float, (message_data) => {
        const messages = message_data.raw_messages;
        messages.map((message) => echo.track_local_message(message));
        return messages;
    });

    let message_store_reify_called = false;
    let notifications_reify_called = false;

    override(message_store, "reify_message_id", () => {
        message_store_reify_called = true;
    });

    override(compose_notifications, "reify_message_id", () => {
        notifications_reify_called = true;
    });

    echo.reify_message_id(local_id_float.toString(), 110);

    assert.ok(message_store_reify_called);
    assert.ok(notifications_reify_called);

    const history = stream_topic_history.find_or_create(general_sub.stream_id);
    assert.equal(history.max_message_id, 110);
    assert.equal(history.topics.get("test").message_id, 110);
});

function make_spinner_row() {
    // A stand-in for the failed-message $row. The retry-spinner show/hide
    // helpers look up ".refresh-failed-message" under it and toggle its
    // "rotating" class.
    const $row = $.create("failed-message-row-stub");
    $row.set_find_results(".refresh-failed-message", $.create("refresh-failed-message-stub"));
    return $row;
}

run_test("resend success clears the failed flag", ({override}) => {
    const stored_messages = new Map();
    override(message_store, "get", (id) => stored_messages.get(id));

    const local_id = "300.01";
    const server_id = 310;
    const message = {
        id: Number.parseFloat(local_id),
        local_id,
        type: "stream",
        stream_id: general_sub.stream_id,
        topic: "test",
        raw_content: "retry me",
        content: "<p>retry me</p>",
        locally_echoed: true,
        failed_request: true,
    };
    // The original send truly failed, so the message is still keyed under its
    // local id, waiting to be retried.
    stored_messages.set(message.id, message);

    const on_send_message_success = (_sent_message, data) => {
        // Mirror the store re-keying that compose.send_message_success ->
        // echo.reify_message_id performs once the server acks the resend.
        stored_messages.delete(message.id);
        message.id = data.id;
        message.locally_echoed = false;
        stored_messages.set(data.id, message);
    };
    const send_message = (_msg, on_success) => {
        on_success({id: server_id});
    };

    echo.resend_message(message, make_spinner_row(), {on_send_message_success, send_message});

    assert.equal(message.failed_request, false);
    assert.equal(stored_messages.get(server_id), message);
});

run_test("resend gives the success path a pre-send snapshot", ({override}) => {
    // The resent message's event can beat its send response, and
    // process_from_server reifies on arrival -- converting the message in
    // place, so it no longer describes what we sent.
    const stored_messages = new Map();
    override(message_store, "get", (id) => stored_messages.get(id));
    override(compose_notifications, "reify_message_id", noop);
    override(hash_util, "search_terms_to_hash", noop);
    override(browser_history, "update_current_history_state_data", noop);
    override(message_lists, "all_rendered_message_lists", () => [
        {
            view: {rerender_messages: noop, change_message_id: noop},
            data: {filter: {can_apply_locally: () => true}},
            change_message_id: noop,
            add_messages: noop,
        },
    ]);

    const local_id = "320.01";
    const server_id = 330;
    const message = {
        id: Number.parseFloat(local_id),
        local_id,
        type: "stream",
        stream_id: general_sub.stream_id,
        topic: "test",
        raw_content: "retry me",
        content: "<p>retry me</p>",
        draft_id: "draft-320",
        locally_echoed: true,
        failed_request: true,
    };
    stored_messages.set(message.id, message);
    echo_state.set_message_waiting_for_id(local_id, message);
    echo_state._patch_waiting_for_ack(new Map([[local_id, message]]));

    override(message_store, "reify_message_id", ({old_id, new_id}) => {
        // Mirror the real conversion: re-key, and drop the local-echo fields.
        delete message.draft_id;
        stored_messages.delete(old_id);
        stored_messages.set(new_id, message);
    });

    let sent_message;
    const on_send_message_success = (msg) => {
        sent_message = msg;
    };
    const send_message = (_request, on_success) => {
        echo.process_from_server([{id: server_id, local_id, content: message.content}]);
        on_success({id: server_id});
    };

    echo.resend_message(message, make_spinner_row(), {on_send_message_success, send_message});

    // Confirm the ordering under test: reification ran before the response.
    assert.equal(message.draft_id, undefined);
    assert.equal(message.locally_echoed, false);
    assert.equal(sent_message.draft_id, "draft-320");
    assert.equal(sent_message.locally_echoed, true);
});

run_test("resend error re-marks a present message as failed", ({override}) => {
    // When the resend POST fails while the message is still in the store, the
    // error handler surfaces the failure by setting failed_request back to true.
    const stored_messages = new Map();
    override(message_store, "get", (id) => stored_messages.get(id));

    const message = {
        id: 280,
        local_id: "280.01",
        type: "stream",
        stream_id: general_sub.stream_id,
        topic: "test",
        raw_content: "retry me",
        content: "<p>retry me</p>",
        locally_echoed: true,
        failed_request: false,
    };
    stored_messages.set(message.id, message);

    const send_message = (_msg, _on_success, on_error) => {
        on_error("error response", "");
    };

    let notified = 0;
    override(drafts, "notify_draft_rerender", () => {
        notified += 1;
    });

    echo.resend_message(message, make_spinner_row(), {on_send_message_success: noop, send_message});

    assert.equal(message.failed_request, true);
    // Also nudges the overlay so an open Outbox surfaces the failure.
    assert.equal(notified, 1);
});

run_test("resend doesn't crash when the message was already reconciled", ({override}) => {
    // The original send appeared to fail on the client but had actually
    // reached the server. The user resent it; then the original's get-events
    // delivery arrived and reconciled the local echo to the real server id,
    // consuming the local id. By the time the resend's response arrives,
    // reify_message_id early-returns (the local id is gone), so the resent
    // message is never stored under the id the response reports, and
    // failed_message_success must tolerate that missing entry.
    const stored_messages = new Map();
    override(message_store, "get", (id) => stored_messages.get(id));

    const local_id = "250.01";
    const reconciled_id = 260; // server id the message was reconciled to
    // The resend reached the server too and, absent server-side
    // deduplication, created a second message whose id its response reports.
    const resend_response_id = 261;

    // The message has already been reconciled: keyed under its real server id,
    // no longer locally echoed, and no longer failed.
    const message = {
        id: reconciled_id,
        local_id,
        type: "stream",
        stream_id: general_sub.stream_id,
        topic: "test",
        raw_content: "hello world",
        content: "<p>hello world</p>",
        locally_echoed: false,
        failed_request: false,
    };
    stored_messages.set(reconciled_id, message);

    const on_send_message_success = (msg, data) => {
        // compose.send_message_success calls echo.reify_message_id, which
        // early-returns here because the local id was already consumed.
        echo.reify_message_id(msg.local_id, data.id);
    };
    const send_message = (_msg, on_success) => {
        on_success({id: resend_response_id});
    };

    echo.resend_message(message, make_spinner_row(), {on_send_message_success, send_message});

    // The resend's success path only reconciles the message it resent; it does
    // not store a message under the response's id. (A second message created
    // on the server would instead arrive via its own get-events delivery.) So
    // the store has no entry there, and the reconciled message stays un-failed.
    assert.equal(stored_messages.get(resend_response_id), undefined);
    assert.equal(message.failed_request, false);
});

run_test("resend error on a message removed from the store doesn't crash", ({override}) => {
    // If the resend POST fails after the message was removed from the store
    // (e.g. it was deleted while the resend was in flight), message_send_error
    // must tolerate the missing entry rather than dereference undefined.
    const stored_messages = new Map();
    override(message_store, "get", (id) => stored_messages.get(id));

    const message = {
        id: 270,
        local_id: "270.01",
        type: "stream",
        stream_id: general_sub.stream_id,
        topic: "test",
        raw_content: "gone",
        content: "<p>gone</p>",
        locally_echoed: true,
        failed_request: false,
    };
    // The message is no longer in the store (stored_messages is empty).

    const send_message = (_msg, _on_success, on_error) => {
        on_error("error response", "");
    };

    // If message_send_error threw on the missing store entry, resend_message
    // would propagate it and fail this test.
    echo.resend_message(message, make_spinner_row(), {
        on_send_message_success: noop,
        send_message,
    });

    // The detached message was left untouched, since there was no stored entry
    // to mark as failed.
    assert.equal(message.failed_request, false);
});

run_test("abort_message clears the failed echo from echo_state", ({override}) => {
    const local_id = "77.01";
    const message = {
        id: 77,
        local_id,
        type: "stream",
        stream_id: general_sub.stream_id,
        topic: "test",
        locally_echoed: true,
        failed_request: true,
    };
    echo_state._patch_waiting_for_ack(new Map());
    echo.track_local_message(message);
    assert.equal(echo_state.get_message_waiting_for_id(local_id), message);
    assert.equal(echo_state.get_message_waiting_for_ack(local_id), message);

    const removed_ids = [];
    override(message_lists.current, "remove_and_rerender", (ids) => {
        removed_ids.push(...ids);
    });

    echo.abort_message(message);

    assert.deepEqual(removed_ids, [77]);
    assert.equal(echo_state.get_message_waiting_for_id(local_id), undefined);
    assert.equal(echo_state.get_message_waiting_for_ack(local_id), undefined);
});

run_test("reify_message_id counts a sent direct message", ({override}) => {
    // A sent DM is counted only once acked (on reification), mirroring how
    // stream messages are added to stream_topic_history there.
    const local_id_float = 104.01;

    const iago = {user_id: 123, full_name: "Iago", email: "iago@zulip.com"};
    const cordelia = {user_id: 21, full_name: "Cordelia", email: "cordelia@zulip.com"};
    override(current_user, "user_id", iago.user_id);
    const people_params = {
        realm_users: [iago, cordelia],
        realm_non_active_users: [],
        cross_realm_bots: [],
    };
    const user_group_params = {
        realm_user_groups: [
            make_user_group({is_system_group: true, members: [iago.user_id, cordelia.user_id]}),
        ],
    };
    people.init();
    people.initialize(current_user.user_id, people_params, user_group_params);

    override(markdown, "render", noop);
    override(markdown, "get_topic_links", () => []);
    override(message_store, "reify_message_id", noop);
    override(compose_notifications, "reify_message_id", noop);

    const message_request = {
        private_message_recipient: cordelia.email,
        to_user_ids: cordelia.user_id.toString(),
        type: "private",
        sender_email: iago.email,
        sender_full_name: iago.full_name,
        sender_id: iago.user_id,
    };
    echo.insert_local_message(message_request, local_id_float, (message_data) => {
        const messages = message_data.raw_messages;
        messages.map((message) => echo.track_local_message(message));
        return messages;
    });

    const increment_stub = make_stub();
    override(pm_conversations.recent, "increment_local_message_count", increment_stub.f);

    echo.reify_message_id(local_id_float.toString(), 120);

    assert.equal(increment_stub.num_calls, 1);
    const {user_ids} = increment_stub.get_args("user_ids");
    assert.deepEqual(user_ids, [cordelia.user_id]);
});

run_test("get_message_waiting_for_ack_by_draft_id", () => {
    const message = {draft_id: "draft123"};
    const waiting_for_ack = new Map([["123.04", message]]);
    echo_state._patch_waiting_for_ack(waiting_for_ack);
    assert.equal(echo_state.get_message_waiting_for_ack_by_draft_id("draft123"), message);
    assert.equal(echo_state.get_message_waiting_for_ack_by_draft_id("nonexistent"), undefined);
});

run_test("abort_messages_by_draft_ids deletes drafts and clears echo", ({override}) => {
    const msg_a = {draft_id: "abort-a", local_id: "55.01", id: 55};
    const msg_b = {draft_id: "abort-b", local_id: "56.01", id: 56};
    echo_state._patch_waiting_for_ack(
        new Map([
            ["55.01", msg_a],
            ["56.01", msg_b],
        ]),
    );

    let deleted_ids;
    override(drafts.draft_model, "deleteDrafts", (ids) => {
        deleted_ids = ids;
    });

    const removed_from_lists = [];
    override(message_lists.current, "remove_and_rerender", (ids) => {
        removed_from_lists.push(...ids);
    });

    // Neither map may survive, or a late response could still reify it.
    echo_state.set_message_waiting_for_id("55.01", msg_a);
    echo_state.set_message_waiting_for_id("56.01", msg_b);

    echo.abort_messages_by_draft_ids(["abort-a", "abort-b"]);

    // Single batched delete fires the listener once.
    assert.deepEqual(deleted_ids, ["abort-a", "abort-b"]);
    assert.deepEqual(removed_from_lists, [55, 56]);
    assert.equal(echo_state.get_message_waiting_for_ack("55.01"), undefined);
    assert.equal(echo_state.get_message_waiting_for_ack("56.01"), undefined);
    assert.equal(echo_state.get_message_waiting_for_id("55.01"), undefined);
    assert.equal(echo_state.get_message_waiting_for_id("56.01"), undefined);

    // Missing draft_ids are skipped without erroring; empty input is also safe.
    echo_state._patch_waiting_for_ack(new Map());
    echo.abort_messages_by_draft_ids(["nonexistent"]);
    echo.abort_messages_by_draft_ids([]);
});

run_test("get_local_echo_status_for_draft", () => {
    const failed_message = {draft_id: "failed-draft", failed_request: true};
    const in_flight_message = {draft_id: "in-flight-draft"};
    echo_state._patch_waiting_for_ack(
        new Map([
            ["77.01", failed_message],
            ["77.02", in_flight_message],
        ]),
    );
    assert.equal(echo.get_local_echo_status_for_draft("failed-draft"), "failed");
    assert.equal(echo.get_local_echo_status_for_draft("in-flight-draft"), "in_flight");
    assert.equal(echo.get_local_echo_status_for_draft("nonexistent"), "none");

    echo_state._patch_waiting_for_ack(new Map());
    assert.equal(echo.get_local_echo_status_for_draft("failed-draft"), "none");
});

run_test("resend_message_by_draft_id", ({override}) => {
    // The overlay's per-row resend has only a draft_id and no message row, so
    // it relies on the callbacks stashed at initialize to drive resend_message.
    const local_id = "90.01";
    const message = {
        id: 90,
        local_id,
        draft_id: "resend-draft",
        type: "stream",
        stream_id: general_sub.stream_id,
        topic: "test",
        raw_content: "retry me",
        content: "<p>retry me</p>",
        locally_echoed: true,
        failed_request: true,
    };
    echo_state._patch_waiting_for_ack(new Map([[local_id, message]]));

    override(message_lists, "all_rendered_row_for_message_id", () => make_spinner_row());

    let sent_message;
    echo.initialize({
        on_send_message_success: noop,
        send_message(msg) {
            sent_message = msg;
        },
    });

    echo.resend_message_by_draft_id("resend-draft");
    assert.equal(sent_message, message);

    // A stale row must no-op rather than resend an undefined message.
    sent_message = undefined;
    echo_state._patch_waiting_for_ack(new Map());
    blueslip.expect("warn", "resend_message_by_draft_id: no waiting message");
    echo.resend_message_by_draft_id("resend-draft");
    assert.equal(sent_message, undefined);
});

run_test(
    "resend_message_by_draft_id can't double-send when the feed row isn't rendered",
    ({override}) => {
        // No rendered row means show_retry_spinner can't dedup, so
        // resend_in_progress is the only thing stopping a double-send.
        const local_id = "95.01";
        const message = {
            id: 95,
            local_id,
            draft_id: "dup-draft",
            type: "stream",
            stream_id: general_sub.stream_id,
            topic: "test",
            raw_content: "retry me",
            content: "<p>retry me</p>",
            locally_echoed: true,
            failed_request: true,
        };
        echo_state._patch_waiting_for_ack(new Map([[local_id, message]]));

        // Fresh empty spinner each call, so show_retry_spinner never dedups.
        let row_seq = 0;
        override(message_lists, "all_rendered_row_for_message_id", () => {
            row_seq += 1;
            const $row = $.create(`unrendered-row-${row_seq}`);
            $row.set_find_results(".refresh-failed-message", $.create(`no-spinner-${row_seq}`));
            return $row;
        });

        const captured = [];
        echo.initialize({
            on_send_message_success: noop,
            send_message(msg, _on_success, on_error) {
                // Leave the resend in flight (no callback).
                captured.push({msg, on_error});
            },
        });

        echo.resend_message_by_draft_id("dup-draft");
        echo.resend_message_by_draft_id("dup-draft");
        assert.equal(captured.length, 1);
        assert.equal(message.resend_in_progress, true);

        // The guard clears on failure, so a real retry can send again.
        captured[0].on_error("simulated failure", "");
        assert.equal(message.resend_in_progress, false);
        echo.resend_message_by_draft_id("dup-draft");
        assert.equal(captured.length, 2);
    },
);
