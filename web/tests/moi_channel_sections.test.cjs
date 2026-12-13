"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {channel_sections} = zrequire("moi/channel_sections");

function make_state({sidebar_recent_first, latest = []}) {
    const subscription = (stream_id, name) => ({
        stream_id,
        name,
        is_archived: false,
        pin_to_top: false,
        is_muted: false,
        folder_id: null,
        is_recently_active: true,
    });
    return {
        subscriptions: [
            subscription(1, "chung"),
            subscription(2, "Kế toán"),
            subscription(3, "Kinh doanh"),
        ],
        demote_inactive_streams: 3,
        web_left_sidebar_show_channel_folders: false,
        channel_folders: new Map(),
        sidebar_recent_first,
        channel_latest_message_ids: new Map(latest),
    };
}

const names = (state) => channel_sections(state)[0].visible.map((s) => s.name);

run_test("by name", () => {
    assert.deepEqual(names(make_state({sidebar_recent_first: false, latest: [[3, 90]]})), [
        "chung",
        "Kế toán",
        "Kinh doanh",
    ]);
});

run_test("newest message first", () => {
    assert.deepEqual(
        names(
            make_state({
                sidebar_recent_first: true,
                latest: [
                    [1, 10],
                    [3, 90],
                ],
            }),
        ),
        // Channels without known messages go last, by name.
        ["Kinh doanh", "chung", "Kế toán"],
    );
});
