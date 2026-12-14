"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {earliest_timestamp, scheduled_messages_for, send_later_options} = zrequire("moi/scheduled");

function at(day, hours, minutes = 0) {
    // December 2026: the 7th is a Monday.
    return new Date(2026, 11, day, hours, minutes);
}

function options(now) {
    return send_later_options(now).map(({day, timestamp}) => [
        day,
        new Date(timestamp * 1000).toString(),
    ]);
}

run_test("send_later_options", () => {
    // Tuesday early morning: both of today's times.
    assert.deepEqual(options(at(8, 8, 54)), [
        ["today", at(8, 9).toString()],
        ["today", at(8, 16).toString()],
        ["tomorrow", at(9, 9).toString()],
        ["tomorrow", at(9, 16).toString()],
    ]);
    // Less than five minutes before 9:00, only 16:00 is left.
    assert.deepEqual(options(at(8, 8, 56))[0], ["today", at(8, 16).toString()]);
    // Friday evening: no time today, and next Monday.
    assert.deepEqual(options(at(11, 15, 56)), [
        ["tomorrow", at(12, 9).toString()],
        ["tomorrow", at(12, 16).toString()],
        ["monday", at(14, 9).toString()],
    ]);
    // Saturday: Monday is two days away.
    assert.deepEqual(options(at(12, 10)).at(-1), ["monday", at(14, 9).toString()]);
});

run_test("earliest_timestamp", () => {
    const now = at(8, 10);
    assert.equal(earliest_timestamp(now), now.getTime() / 1000 + 5 * 60);
});

run_test("scheduled_messages_for", () => {
    const message = (id, fields) => ({
        scheduled_message_id: id,
        content: "",
        rendered_content: "",
        scheduled_delivery_timestamp: 0,
        failed: false,
        ...fields,
    });
    const state = {
        user_id: 1,
        scheduled_messages: new Map([
            [1, message(1, {type: "stream", to: 5, topic: "a"})],
            [2, message(2, {type: "stream", to: 5, topic: ""})],
            [3, message(3, {type: "private", to: [3, 2]})],
            [4, message(4, {type: "private", to: [1]})],
        ]),
    };
    const ids = (target, topic = "") =>
        scheduled_messages_for(state, target, topic).map((m) => m.scheduled_message_id);
    assert.deepEqual(ids({type: "channel", stream_id: 5, topic: "a"}), [1]);
    assert.deepEqual(ids({type: "channel", stream_id: 5}, " a "), [1]);
    assert.deepEqual(ids({type: "channel", stream_id: 5}), [2]);
    assert.deepEqual(ids({type: "channel", stream_id: 6, topic: "a"}), []);
    assert.deepEqual(ids({type: "dm", user_ids: [2, 3]}), [3]);
    assert.deepEqual(ids({type: "dm", user_ids: [1]}), [4]);
});
