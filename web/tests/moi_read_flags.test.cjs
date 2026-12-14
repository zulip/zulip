"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {can_mark_read_automatically} = zrequire("moi/read_flags");

const ALWAYS = 1;
const CONVERSATION_ONLY = 2;
const NEVER = 3;

const topic = {view: "channel", stream_id: 1, topic: "a"};
const channel = {view: "channel", stream_id: 1};
const dm = {view: "dm", user_ids: [2]};
const feed = {view: "feed"};
const others = [
    {view: "mentions"},
    {view: "starred"},
    {view: "reactions"},
    {view: "search", query: "a"},
];

run_test("can_mark_read_automatically", () => {
    for (const route of [topic, channel, dm, feed]) {
        assert.ok(can_mark_read_automatically(route, ALWAYS));
        assert.ok(!can_mark_read_automatically(route, NEVER));
    }
    assert.ok(can_mark_read_automatically(topic, CONVERSATION_ONLY));
    assert.ok(can_mark_read_automatically(dm, CONVERSATION_ONLY));
    assert.ok(!can_mark_read_automatically(channel, CONVERSATION_ONLY));
    assert.ok(!can_mark_read_automatically(feed, CONVERSATION_ONLY));
    for (const route of others) {
        for (const policy of [ALWAYS, CONVERSATION_ONLY, NEVER]) {
            assert.ok(!can_mark_read_automatically(route, policy));
        }
    }
});
