"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {format_due, is_overdue, matches_filter, sort_tasks, task_stage} = zrequire("moi/tasks");

const me = 1;
const other = 2;
// 10:00 on 13 December 2026 in Vietnam.
const now = new Date("2026-12-13T03:00:00Z");

function make_task(overrides) {
    return {
        id: overrides.number,
        board_id: 1,
        column_id: 10,
        position: 0,
        title: "Việc",
        assignee_zulip_id: null,
        due_at: null,
        status: "active",
        done_at: null,
        recurrence_rule: null,
        ...overrides,
    };
}

const columns = [
    {id: 10, name: "Cần làm", position: 0, is_done_column: false},
    {id: 11, name: "Đang làm", position: 1, is_done_column: false},
    {id: 12, name: "Xong", position: 2, is_done_column: true},
];

run_test("is_overdue", () => {
    assert.ok(is_overdue(make_task({number: 1, due_at: "2026-12-12T10:00:00Z"}), now));
    assert.ok(!is_overdue(make_task({number: 2, due_at: "2026-12-14T10:00:00Z"}), now));
    assert.ok(!is_overdue(make_task({number: 3}), now));
    assert.ok(
        !is_overdue(make_task({number: 4, due_at: "2026-12-12T10:00:00Z", status: "done"}), now),
    );
});

run_test("matches_filter", () => {
    const mine = make_task({number: 1, assignee_zulip_id: me});
    const theirs_late = make_task({
        number: 2,
        assignee_zulip_id: other,
        due_at: "2026-12-01T10:00:00Z",
    });
    const done = make_task({number: 3, status: "done", done_at: "2026-12-10T10:00:00Z"});
    const all = [mine, theirs_late, done];
    const shown = (filter) =>
        all.filter((task) => matches_filter(task, filter, me, now)).map((task) => task.number);
    assert.deepEqual(shown("all"), [1, 2, 3]);
    assert.deepEqual(shown("mine"), [1]);
    assert.deepEqual(shown("overdue"), [2]);
    assert.deepEqual(shown("done"), [3]);
});

run_test("sort_tasks", () => {
    const sorted = sort_tasks([
        make_task({number: 1}),
        make_task({number: 2, status: "done", done_at: "2026-12-01T10:00:00Z"}),
        make_task({number: 3, due_at: "2026-12-20T10:00:00Z"}),
        make_task({number: 4, status: "done", done_at: "2026-12-10T10:00:00Z"}),
        make_task({number: 5, due_at: "2026-12-14T10:00:00Z"}),
        make_task({number: 6}),
    ]);
    assert.deepEqual(
        sorted.map((task) => task.number),
        [5, 3, 1, 6, 4, 2],
    );
});

run_test("task_stage", () => {
    assert.equal(task_stage(make_task({number: 1, column_id: 10}), columns), "todo");
    assert.equal(task_stage(make_task({number: 2, column_id: 11}), columns), "doing");
    assert.equal(task_stage(make_task({number: 3, column_id: 12}), columns), "done");
    assert.equal(
        task_stage(make_task({number: 4, column_id: 11, status: "done"}), columns),
        "done",
    );
});

run_test("format_due", () => {
    // 17:00 in Vietnam.
    assert.equal(format_due("2026-12-10T10:00:00Z", now), "10/12 17:00");
    // Midnight in Vietnam.
    assert.equal(format_due("2026-12-10T17:00:00Z", now), "11/12");
    assert.equal(format_due("2027-01-05T10:00:00Z", now), "05/01/2027 17:00");
});
