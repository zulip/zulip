"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {all_unread_count, unread_count} = zrequire("moi/notifications");

const TOPIC_MUTED = 1;

const COUNT_ALL_UNREAD = 1;
const COUNT_DMS_MENTIONS = 3;
const COUNT_NONE = 4;

const general = 10;
const muted_channel = 30;

function make_state({display, unread, unread_mentions = [], user_topics = []}) {
    return {
        user_id: 1,
        subscriptions: [
            {stream_id: general, is_muted: false},
            {stream_id: muted_channel, is_muted: true},
        ],
        notification_settings: {desktop_icon_count_display: display},
        unread: new Map(unread),
        unread_mentions: new Set(unread_mentions),
        user_topics: new Map(
            user_topics.map(([stream_id, topic, policy]) => [`${stream_id}:${topic}`, policy]),
        ),
    };
}

function channel(stream_id, topic) {
    return {type: "channel", stream_id, topic};
}

run_test("unread_count", () => {
    const unread = [
        [1, channel(general, "plain")],
        [2, channel(general, "muted topic")],
        [3, channel(muted_channel, "any")],
        [4, {type: "dm", user_ids: [2]}],
        [5, channel(muted_channel, "any")],
        [6, channel(general, "muted topic")],
    ];
    const options = {
        unread,
        unread_mentions: [5, 6],
        user_topics: [[general, "muted topic", TOPIC_MUTED]],
    };

    // Direct mentions count even in muted channels and topics.
    assert.equal(unread_count(make_state({...options, display: COUNT_ALL_UNREAD})), 4);
    assert.equal(unread_count(make_state({...options, display: COUNT_DMS_MENTIONS})), 3);
    assert.equal(unread_count(make_state({...options, display: COUNT_NONE})), 0);

    // The phone's tab bar ignores the badge setting.
    assert.equal(all_unread_count(make_state({...options, display: COUNT_NONE})), 4);
});
