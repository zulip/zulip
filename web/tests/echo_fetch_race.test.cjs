"use strict";

// These tests cover a message we sent being fetched from the server
// around the time that we learn its server id. They use the real
// message_store and MessageListData, since the interaction between
// those modules and echo is what matters here.

const assert = require("node:assert/strict");

const {make_realm} = require("./lib/example_realm.cjs");
const {make_stream} = require("./lib/example_stream.cjs");
const {make_user} = require("./lib/example_user.cjs");
const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");

mock_esm("../src/compose_notifications", {reify_message_id: noop});
mock_esm("../src/drafts", {draft_model: {deleteDrafts: noop}});
mock_esm("../src/electron_bridge", {electron_bridge: undefined});
mock_esm("../src/recent_view_data", {reify_message_id_if_available: noop});
mock_esm("../src/sent_messages", {mark_disparity: noop, report_event_received: noop});
const message_lists = mock_esm("../src/message_lists", {current: undefined});

const echo = zrequire("echo");
const {Filter} = zrequire("filter");
const message_helper = zrequire("message_helper");
const {MessageListData} = zrequire("message_list_data");
const message_store = zrequire("message_store");
const people = zrequire("people");
const {set_current_user, set_realm} = zrequire("state_data");
const stream_data = zrequire("stream_data");
const {initialize_user_settings} = zrequire("user_settings");

set_realm(make_realm());
initialize_user_settings({user_settings: {}});

const me = make_user({user_id: 7, email: "me@example.com", full_name: "Me"});
set_current_user(me);
people.add_active_user(me);
people.initialize_current_user(me.user_id);

const denmark = make_stream({stream_id: 101, name: "Denmark", subscribed: true});
stream_data.add_sub_for_tests(denmark);

const old_id = 1000;
const local_id = "1000.01";
const server_id = 1003;

function make_raw_message(id) {
    return {
        id,
        type: "stream",
        stream_id: denmark.stream_id,
        display_recipient: denmark.name,
        topic: "lunch",
        sender_id: me.user_id,
        sender_full_name: me.full_name,
        sender_email: me.email,
        content: "<p>hello</p>",
        flags: ["read"],
        reactions: [],
        submessages: [],
        topic_links: [],
        timestamp: 1,
        client: "website",
        is_me_message: false,
    };
}

function make_list_data() {
    return new MessageListData({
        excludes_muted_topics: false,
        filter: new Filter([
            {operator: "channel", operand: denmark.stream_id.toString()},
            {operator: "topic", operand: "lunch"},
        ]),
    });
}

function test_race(label, steps) {
    run_test(label, ({override}) => {
        message_store.clear_for_testing();

        // The local echo is only added to the first list. The second one
        // stands for a view that didn't have the newest messages yet
        // when the message was sent.
        const echoed_list = make_list_data();
        const fetched_only_list = make_list_data();
        const rendered_list = {
            data: echoed_list,
            view: {change_message_id: noop, rerender_messages: noop},
            change_message_id(old_id, new_id) {
                echoed_list.change_message_id(old_id, new_id);
            },
            replace_message(message) {
                echoed_list.replace_message(message);
            },
            add_messages(messages) {
                echoed_list.add_messages(messages);
            },
        };
        override(message_lists, "all_rendered_message_lists", () => [rendered_list]);
        override(message_lists, "non_rendered_data", () => [fetched_only_list]);

        const local_echo = message_helper.process_new_local_message({
            ...make_raw_message(Number.parseFloat(local_id)),
            local_id,
            locally_echoed: true,
            draft_id: "draft-1",
            queue_id: "queue-1",
            to: "[101]",
            raw_content: "hello",
            resend: false,
            content_type: "text/html",
        });
        echoed_list.add_messages([local_echo], true);
        echo.track_local_message(local_echo);

        const actions = {
            fetch() {
                const messages = [old_id, server_id].map((id) =>
                    message_helper.process_new_server_message(make_raw_message(id)),
                );
                echoed_list.add_messages(messages, true);
                fetched_only_list.add_messages(messages, true);
            },
            response() {
                echo.reify_message_id(local_id, server_id);
            },
            event() {
                echo.process_from_server([{...make_raw_message(server_id), local_id}]);
            },
        };
        for (const step of steps) {
            actions[step]();
        }

        const stored_message = message_store.get(server_id);
        assert.equal(message_store.get(Number.parseFloat(local_id)), undefined);
        for (const list_data of [echoed_list, fetched_only_list]) {
            const messages = list_data.all_messages_after_mute_filtering();
            assert.deepEqual(
                messages.map((message) => message.id),
                [old_id, server_id],
            );
            // Every list must share the object in message_store, since
            // that is the one later edits are applied to.
            assert.equal(messages[1], stored_message);
            assert.equal(list_data.get(server_id), stored_message);
        }
    });
}

test_race("fetch, response, event", ["fetch", "response", "event"]);
test_race("fetch, event, response", ["fetch", "event", "response"]);
test_race("response, fetch, event", ["response", "fetch", "event"]);
test_race("response, event, fetch", ["response", "event", "fetch"]);
test_race("event, fetch, response", ["event", "fetch", "response"]);
test_race("event, response, fetch", ["event", "response", "fetch"]);
