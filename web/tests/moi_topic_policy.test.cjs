"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {topic_policy_actions} = zrequire("moi/topic_policy");

run_test("topic in a channel that is not muted", () => {
    assert.deepEqual(topic_policy_actions(0, false), [
        {label: "follow_topic", policy: 3},
        {label: "mute_topic", policy: 1},
    ]);
    assert.deepEqual(topic_policy_actions(3, false), [
        {label: "unfollow_topic", policy: 0},
        {label: "mute_topic", policy: 1},
    ]);
    assert.deepEqual(topic_policy_actions(1, false), [
        {label: "follow_topic", policy: 3},
        {label: "unmute_topic", policy: 0},
    ]);
});

run_test("topic in a muted channel", () => {
    assert.deepEqual(topic_policy_actions(0, true), [
        {label: "follow_topic", policy: 3},
        {label: "unmute_topic", policy: 2},
    ]);
    assert.deepEqual(topic_policy_actions(2, true), [
        {label: "follow_topic", policy: 3},
        {label: "mute_topic", policy: 0},
    ]);
});
