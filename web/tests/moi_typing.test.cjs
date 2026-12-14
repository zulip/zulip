"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const typing = zrequire("moi/typing");

const me = 1;
const dm = {view: "dm", user_ids: [2]};
const group_dm = {view: "dm", user_ids: [2, 3]};
const topic = {view: "channel", stream_id: 9, topic: "Logo"};

run_test("route_typists", ({override}) => {
    const timers = [];
    override(global, "setTimeout", (callback) => {
        timers.push(callback);
        return timers.length;
    });
    override(global, "clearTimeout", () => {});

    typing.handle_event(
        {op: "start", sender_id: 2, message_type: "direct", recipient_ids: [1, 2]},
        15000,
    );
    assert.deepEqual(typing.route_typists(dm, me), [2]);
    assert.deepEqual(typing.route_typists(group_dm, me), []);
    // Views of more than one conversation show nobody.
    assert.deepEqual(typing.route_typists({view: "feed"}, me), []);

    // Topics are case-insensitive.
    typing.handle_event(
        {op: "start", sender_id: 3, message_type: "stream", stream_id: 9, topic: "logo"},
        15000,
    );
    assert.deepEqual(typing.route_typists(topic, me), [3]);
    // We are not shown as typing, even from another device.
    typing.handle_event(
        {op: "start", sender_id: me, message_type: "stream", stream_id: 9, topic: "logo"},
        15000,
    );
    assert.deepEqual(typing.route_typists(topic, me), [3]);
    typing.handle_event(
        {op: "stop", sender_id: me, message_type: "stream", stream_id: 9, topic: "logo"},
        15000,
    );
    assert.deepEqual(typing.route_typists({view: "channel", stream_id: 9}, me), []);

    typing.handle_event(
        {op: "stop", sender_id: 3, message_type: "stream", stream_id: 9, topic: "LOGO"},
        15000,
    );
    assert.deepEqual(typing.route_typists(topic, me), []);

    // A typist with no stop event goes away once the expiry period passes.
    timers[0]();
    assert.deepEqual(typing.route_typists(dm, me), []);

    typing.handle_event(
        {op: "start", sender_id: 2, message_type: "direct", recipient_ids: [1, 2]},
        15000,
    );
    typing.clear();
    assert.deepEqual(typing.route_typists(dm, me), []);
});

run_test("compose_recipient", () => {
    assert.deepEqual(typing.compose_recipient({type: "dm", user_ids: [2, 3]}, ""), {
        message_type: "direct",
        notification_event_type: "typing",
        ids: [2, 3],
    });
    assert.deepEqual(typing.compose_recipient({type: "channel", stream_id: 9}, " logo "), {
        message_type: "stream",
        notification_event_type: "typing",
        stream_id: 9,
        topic: "logo",
    });
    assert.deepEqual(
        typing.compose_recipient({type: "channel", stream_id: 9, topic: "a"}, "ignored"),
        {message_type: "stream", notification_event_type: "typing", stream_id: 9, topic: "a"},
    );
});
