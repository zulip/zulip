"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const people_picker = zrequire("moi/people_picker");

const state = {
    user_id: 1,
    users: new Map([
        [1, {user_id: 1, full_name: "Nguyễn Nhật", email: "nhat@uway.asia"}],
        [2, {user_id: 2, full_name: "Lê Thu Hà", email: "ha@uway.asia"}],
        [3, {user_id: 3, full_name: "Trần Minh Quân", email: "quan@uway.asia"}],
        [4, {user_id: 4, full_name: "Thông báo", email: "bot@x", is_bot: true, bot_owner_id: null}],
        [5, {user_id: 5, full_name: "Thống số", email: "stats@x", is_bot: true, bot_owner_id: 1}],
    ]),
    user_groups: [
        {id: 10, name: "Kế toán", is_system_group: false, members: [2, 3], direct_subgroup_ids: []},
        {
            id: 11,
            name: "role:members",
            is_system_group: true,
            members: [1, 2, 3],
            direct_subgroup_ids: [],
        },
        {
            id: 12,
            name: "Cũ",
            is_system_group: false,
            deactivated: true,
            members: [2],
            direct_subgroup_ids: [],
        },
    ],
    subscriptions: [
        {stream_id: 5, name: "Kinh doanh", is_archived: false},
        {stream_id: 6, name: "Kho", is_archived: true},
    ],
};

run_test("suggestions", () => {
    const keys = (query, picked = [], with_channels = true) =>
        people_picker
            .suggestions(state, query, picked, with_channels)
            .map((item) => people_picker.item_key(item));
    // Matches without diacritics, by name or by email.
    assert.deepEqual(keys("ha"), ["user:2"]);
    assert.deepEqual(keys("quan@"), ["user:3"]);
    // Neither system nor deactivated groups, nor archived channels.
    assert.deepEqual(keys("k"), ["group:10", "channel:5"]);
    assert.deepEqual(keys("k", [], false), ["group:10"]);
    assert.deepEqual(keys("le", [{type: "user", user_id: 2}]), []);
    // Bots that people own, but not the system bots.
    assert.deepEqual(keys("tho"), ["user:5"]);
});

run_test("picked_user_ids", () => {
    assert.deepEqual(
        people_picker.picked_user_ids(state, [
            {type: "user", user_id: 2},
            {type: "group", group_id: 10},
            {type: "channel", stream_id: 5, user_ids: [1, 3]},
        ]),
        [2, 3, 1],
    );
});
