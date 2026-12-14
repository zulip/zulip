"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {channel_topic_names, get_next_topic, get_next_unread_dm, next_topic} =
    zrequire("moi/next_unread");

const TOPIC_MUTED = 1;
const TOPIC_UNMUTED = 2;
const TOPIC_FOLLOWED = 3;

const me = 1;
const general = 10;
const design = 20;
const muted_channel = 30;

function make_state({unread = [], user_topics = [], recent_dms = []} = {}) {
    return {
        user_id: me,
        subscriptions: [
            {stream_id: general, is_muted: false},
            {stream_id: design, is_muted: false},
            {stream_id: muted_channel, is_muted: true},
        ],
        unread: new Map(unread),
        user_topics: new Map(
            user_topics.map(([stream_id, topic, policy]) => [`${stream_id}:${topic}`, policy]),
        ),
        recent_dms: new Map(
            recent_dms.map(([user_ids, max_message_id]) => [
                user_ids.join(","),
                {user_ids, max_message_id},
            ]),
        ),
    };
}

function channel(stream_id, topic) {
    return {type: "channel", stream_id, topic};
}

const channels = [
    {channel_id: general, is_collapsed: false},
    {channel_id: design, is_collapsed: false},
    {channel_id: muted_channel, is_collapsed: false},
];

run_test("next_topic order", () => {
    const topics = new Map([
        [general, ["g1", "g2", "g3"]],
        [design, ["d1", "d2"]],
    ]);
    const unread = new Set(["10:g1", "10:g3", "20:d2"]);
    function next(info, stream_id, topic) {
        return next_topic(
            info,
            (id) => topics.get(id) ?? [],
            (id, t) => unread.has(`${id}:${t}`),
            stream_id,
            topic,
        );
    }
    assert.deepEqual(next(channels, undefined, undefined), {stream_id: general, topic: "g1"});
    assert.deepEqual(next(channels, general, "g1"), {stream_id: general, topic: "g3"});
    assert.deepEqual(next(channels, general, "g3"), {stream_id: general, topic: "g1"});
    assert.deepEqual(next(channels, design, "d2"), {stream_id: general, topic: "g1"});
    // Channels in collapsed sections come last.
    const collapsed = [
        {channel_id: design, is_collapsed: false},
        {channel_id: general, is_collapsed: true},
    ];
    assert.deepEqual(next(collapsed, design, undefined), {stream_id: design, topic: "d2"});
    assert.deepEqual(next(collapsed, design, "d2"), {stream_id: general, topic: "g1"});
    unread.clear();
    assert.equal(next(channels, general, "g1"), undefined);
});

run_test("channel_topic_names", () => {
    const state = make_state({unread: [[50, channel(design, "new")]]});
    const recent = new Map([
        [
            general,
            [
                {name: "old", max_id: 5},
                {name: "newer", max_id: 40},
            ],
        ],
    ]);
    assert.deepEqual(
        channel_topic_names(state, recent),
        new Map([
            [general, ["newer", "old"]],
            [design, ["new"]],
        ]),
    );
});

run_test("get_next_topic muting", () => {
    const state = make_state({
        unread: [
            [1, channel(general, "muted")],
            [2, channel(muted_channel, "plain")],
            [3, channel(muted_channel, "followed")],
            [4, channel(design, "Case")],
        ],
        user_topics: [
            [general, "muted", TOPIC_MUTED],
            [muted_channel, "followed", TOPIC_FOLLOWED],
            [design, "Case", TOPIC_UNMUTED],
        ],
    });
    const topics = new Map([
        [general, ["muted", "read"]],
        [muted_channel, ["plain", "followed"]],
        [design, ["Case"]],
    ]);
    function next(stream_id, topic, only_followed = false) {
        return get_next_topic(state, stream_id, topic, only_followed, channels, topics);
    }
    // Muted topics, and topics in muted channels that are not unmuted
    // or followed, are skipped.
    assert.deepEqual(next(general, "read"), {stream_id: design, topic: "Case"});
    assert.deepEqual(next(design, "Case"), {stream_id: muted_channel, topic: "followed"});
    // From a muted topic, the next topic that is not muted.
    assert.deepEqual(next(muted_channel, "plain"), {stream_id: muted_channel, topic: "followed"});
    assert.deepEqual(next(undefined, undefined, true), {
        stream_id: muted_channel,
        topic: "followed",
    });
});

run_test("get_next_unread_dm", () => {
    const state = make_state({
        recent_dms: [
            [[2], 30],
            [[3], 20],
            [[2, 3], 10],
        ],
        unread: [
            [5, {type: "dm", user_ids: [2]}],
            [6, {type: "dm", user_ids: [2, 3]}],
        ],
    });
    assert.deepEqual(get_next_unread_dm(state, undefined), [2]);
    assert.deepEqual(get_next_unread_dm(state, [2]), [2, 3]);
    assert.deepEqual(get_next_unread_dm(state, [me, 3, 2]), [2]);
    assert.deepEqual(get_next_unread_dm(state, [3]), [2, 3]);
    state.unread.clear();
    assert.equal(get_next_unread_dm(state, [2]), undefined);
});
