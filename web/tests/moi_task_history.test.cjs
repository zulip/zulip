"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {can_complete, describe_group, group_history} = zrequire("moi/task_history");

const columns = [
    {id: 10, name: "Cần làm"},
    {id: 30, name: "Xong"},
];
const names = new Map([[2, "Hà"]]);
const user_name = (user_id) => names.get(user_id);

function entry(id, field, old_value, new_value, overrides = {}) {
    return {
        id,
        actor_zulip_id: 1,
        kind: "updated",
        field,
        old_value,
        new_value,
        created_at: "2026-12-08T01:50:00Z",
        ...overrides,
    };
}

run_test("group_history", () => {
    const groups = group_history([
        entry(1, "title", "a", "b"),
        entry(2, "priority", "low", "high"),
        entry(3, "title", "b", "c", {created_at: "2026-12-09T01:00:00Z"}),
    ]);
    assert.deepEqual(
        groups.map((group) => group.entries.map((e) => e.id)),
        [[1, 2], [3]],
    );
});

run_test("describe_group", () => {
    const describe = (entries) => describe_group(group_history(entries)[0], user_name, columns);

    assert.deepEqual(describe([entry(1, null, null, null, {kind: "created"})]), ["đã tạo việc"]);
    assert.deepEqual(
        describe([
            entry(1, "column_id", 10, 30),
            entry(2, "status", "active", "done"),
            entry(3, "done_at", null, "2026-12-08T01:50:00Z"),
            entry(4, "position", 0, 2),
        ]),
        ["đã hoàn thành, chuyển từ Cần làm sang Xong"],
    );
    assert.deepEqual(
        describe([entry(1, "column_id", 30, 10), entry(2, "status", "done", "active")]),
        ["đã mở lại, chuyển từ Xong sang Cần làm"],
    );
    assert.deepEqual(describe([entry(1, "position", 0, 1)]), ["đã đổi thứ tự trong cột"]);
    assert.deepEqual(
        describe([
            entry(1, "assignee_zulip_id", null, 2),
            entry(2, "priority", "low", "urgent"),
            entry(3, "description", "", "x"),
        ]),
        ["đã đổi người phụ trách: trống → Hà", "đã đổi ưu tiên: Thấp → Khẩn", "đã sửa mô tả"],
    );
    assert.deepEqual(describe([entry(1, "due_at", null, "2026-12-10T10:00:00Z")]), [
        "đã đổi hạn: trống → 10/12/2026 17:00",
    ]);
});

run_test("can_complete", () => {
    const task = {assignee_zulip_id: 2, creator_zulip_id: 3};
    const state = (user_id, role) => ({user_id, users: new Map([[user_id, {user_id, role}]])});
    assert.ok(can_complete(task, state(2, 400)));
    assert.ok(can_complete(task, state(3, 400)));
    assert.ok(can_complete(task, state(4, 300)));
    assert.ok(!can_complete(task, state(4, 400)));
    assert.ok(!can_complete(task, state(4, 600)));
});
