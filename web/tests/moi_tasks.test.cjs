"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {
    add_days,
    days_between,
    days_until_due,
    due_bucket,
    format_due,
    from_input_value,
    is_overdue,
    matches_filter,
    move_locally,
    place,
    sort_tasks,
    task_stage,
    to_input_value,
    weekday,
} = zrequire("moi/tasks");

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
    {id: 9, name: "Backlog", position: 0, is_done_column: false, kind: "custom"},
    {id: 10, name: "Cần làm", position: 1, is_done_column: false, kind: "todo"},
    {id: 11, name: "Đang làm", position: 2, is_done_column: false, kind: "doing"},
    {id: 12, name: "Xong", position: 3, is_done_column: true, kind: "done"},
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
    // A status before "Cần làm" is still to do.
    assert.equal(task_stage(make_task({number: 5, column_id: 9}), columns), "todo");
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

run_test("move_locally", () => {
    const a = make_task({number: 1, column_id: 10, position: 0});
    const b = make_task({number: 2, column_id: 10, position: 1});
    const c = make_task({number: 3, column_id: 11, position: 0});
    const positions = (list) => list.map((task) => [task.number, task.column_id, task.position]);
    // To the front of the other column.
    assert.deepEqual(positions(move_locally([a, b, c], b, 11, 0)), [
        [1, 10, 0],
        [2, 11, 0],
        [3, 11, 1],
    ]);
    // Past the end stays at the end, as the server does.
    assert.deepEqual(positions(move_locally([a, b, c], a, 10, 1e9)), [
        [1, 10, 1],
        [2, 10, 0],
        [3, 11, 0],
    ]);
});

run_test("place", () => {
    const a = make_task({number: 1, column_id: 10, position: 0});
    const saved = make_task({number: 2, column_id: 10, position: 0, title: "Mới"});
    const placed = place([a], saved);
    assert.deepEqual(
        placed.map((task) => [task.number, task.position, task.title]),
        [
            [1, 1, "Việc"],
            [2, 0, "Mới"],
        ],
    );
});

run_test("due_bucket", () => {
    // `now` is Sunday 13 December 2026, the last day of its week.
    const bucket = (due_at, status = "active") =>
        due_bucket(make_task({number: 1, due_at, status}), now);
    assert.equal(bucket(null), "none");
    assert.equal(bucket("2026-12-13T01:00:00Z"), "overdue");
    assert.equal(bucket("2026-12-13T01:00:00Z", "done"), "today");
    assert.equal(bucket("2026-12-13T10:00:00Z"), "today");
    assert.equal(bucket("2026-12-14T10:00:00Z"), "later");
});

run_test("input values", () => {
    assert.equal(to_input_value("2026-12-10T10:00:00Z"), "2026-12-10T17:00");
    assert.equal(to_input_value(null), "");
    assert.equal(from_input_value("2026-12-10T17:00"), "2026-12-10T17:00:00+07:00");
    assert.equal(from_input_value(""), null);
});

run_test("days", () => {
    assert.equal(add_days("2026-12-28", 7), "2027-01-04");
    assert.equal(weekday("2026-12-14"), 0);
    assert.equal(weekday("2026-12-13"), 6);
    assert.equal(days_between("2026-12-07", "2026-12-13"), 6);
});

run_test("days_until_due", () => {
    // Counted in Vietnam's calendar days, whatever the hour.
    assert.equal(days_until_due("2026-12-13T16:59:00Z", now), 0);
    assert.equal(days_until_due("2026-12-13T17:00:00Z", now), 1);
    assert.equal(days_until_due("2026-12-16T10:00:00Z", now), 3);
    assert.equal(days_until_due("2026-12-10T10:00:00Z", now), -3);
});
