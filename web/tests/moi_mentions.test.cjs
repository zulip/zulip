"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {mentioned_user_ids} = zrequire("moi/mentions");

const state = {
    users: new Map([
        [1, {user_id: 1, full_name: "Lan"}],
        [2, {user_id: 2, full_name: "Minh Anh"}],
        [3, {user_id: 3, full_name: "Minh Anh"}],
        [4, {user_id: 4, full_name: "Quân"}],
    ]),
};

run_test("mentioned_user_ids", () => {
    assert.deepEqual(mentioned_user_ids(state, "@**Lan** ơi, @**lan** nhé"), [1]);
    assert.deepEqual(mentioned_user_ids(state, "@**Minh Anh|3** và @**Quân**"), [3, 4]);
    // Silent mentions, wildcards, user groups and unknown or ambiguous
    // names don't count.
    assert.deepEqual(
        mentioned_user_ids(
            state,
            "@_**Lan** @**all** @*Kế toán* @**Ai Đó** @**Minh Anh** @**Lan|99**",
        ),
        [],
    );
});
