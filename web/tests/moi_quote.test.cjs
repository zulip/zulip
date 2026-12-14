"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

window.location = {origin: "https://chat.uway.asia"};

const {set_language} = zrequire("moi/i18n");
const {quote_markdown} = zrequire("moi/quote");
const {can_send_to} = zrequire("moi/compose_actions");

const state = {subscriptions: [{stream_id: 9, name: "design"}]};

const channel_message = {
    id: 12,
    type: "stream",
    stream_id: 9,
    subject: "logo",
    sender_id: 5,
    sender_full_name: "Iago",
    display_recipient: "design",
};

const dm_message = {
    id: 13,
    type: "private",
    subject: "",
    sender_id: 5,
    sender_full_name: "Iago",
    display_recipient: [{id: 5}, {id: 3}],
};

run_test("quote_markdown", () => {
    set_language("en");
    assert.equal(
        quote_markdown(state, channel_message, "hello"),
        "@_**Iago|5** [said](https://chat.uway.asia/#narrow/channel/9-design/topic/logo/near/12):\n```quote\nhello\n```",
    );
    // The fence is longer than any fence in the quoted message.
    assert.equal(
        quote_markdown(state, dm_message, "```\ncode\n```"),
        "@_**Iago|5** [said](https://chat.uway.asia/#narrow/dm/3,5-dm/near/13):\n````quote\n```\ncode\n```\n````",
    );
    set_language("vi");
    assert.ok(quote_markdown(state, channel_message, "hello").startsWith("@_**Iago|5** [đã nói]("));
});

run_test("can_send_to", () => {
    const topic = {type: "channel", stream_id: 9, topic: "logo"};
    assert.ok(can_send_to({type: "channel", stream_id: 9, topic: "logo"}, topic));
    assert.ok(can_send_to({type: "channel", stream_id: 9}, topic));
    assert.ok(!can_send_to({type: "channel", stream_id: 9, topic: "other"}, topic));
    assert.ok(!can_send_to({type: "channel", stream_id: 8}, topic));
    assert.ok(!can_send_to({type: "dm", user_ids: [3]}, topic));
    assert.ok(can_send_to({type: "dm", user_ids: [5, 3]}, {type: "dm", user_ids: [3, 5]}));
    assert.ok(!can_send_to({type: "dm", user_ids: [3]}, {type: "dm", user_ids: [3, 5]}));
    assert.ok(!can_send_to({type: "channel", stream_id: 9}, {type: "dm", user_ids: [3]}));
});
