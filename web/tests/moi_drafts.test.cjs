"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {get_draft, save_draft} = zrequire("moi/drafts");

run_test("drafts", () => {
    const topic = {type: "channel", stream_id: 1, topic: "a"};
    const channel = {type: "channel", stream_id: 1};
    const dm = {type: "dm", user_ids: [3, 2]};

    save_draft(topic, {content: "hello", topic: ""});
    save_draft(channel, {content: "hi", topic: "new topic"});
    save_draft(dm, {content: "hey", topic: ""});
    assert.deepEqual(get_draft(topic), {content: "hello", topic: ""});
    assert.deepEqual(get_draft(channel), {content: "hi", topic: "new topic"});
    assert.equal(get_draft({type: "channel", stream_id: 1, topic: "b"}), undefined);
    assert.deepEqual(get_draft({type: "dm", user_ids: [2, 3]}), {content: "hey", topic: ""});

    // Sending empties the compose box, which drops the draft.
    save_draft(topic, {content: "  ", topic: ""});
    assert.equal(get_draft(topic), undefined);
});
