import {describe, expect, it} from "vitest";

import type {Column, HistoryEntry, Me, Person, Task} from "./api";
import {can_complete, describe_group, group_history} from "./history";

const columns: Column[] = [
    {
        id: 1,
        name: "Cần làm",
        position: 0,
        is_done_column: false,
        wip_limit: null,
        status_id: 1,
        kind: "todo",
        color: null,
    },
    {
        id: 2,
        name: "Đang làm",
        position: 1,
        is_done_column: false,
        wip_limit: null,
        status_id: 2,
        kind: "doing",
        color: null,
    },
    {
        id: 4,
        name: "Xong",
        position: 3,
        is_done_column: true,
        wip_limit: null,
        status_id: 4,
        kind: "done",
        color: null,
    },
];
const people = new Map<number, Person>([[5, {user_id: 5, full_name: "Lan", avatar_url: null}]]);
let next_id = 1;

function entry(
    field: string | null,
    old_value: unknown,
    new_value: unknown,
    at = "2026-12-07T08:00:00Z",
    actor = 5,
): HistoryEntry {
    return {
        id: next_id++,
        actor_zulip_id: actor,
        kind: field === null ? "created" : "changed",
        field,
        old_value,
        new_value,
        created_at: at,
    };
}

function sentences(history: HistoryEntry[]): string[][] {
    return group_history(history).map((group) => describe_group(group, people, columns));
}

describe("history", () => {
    it("says who moved a task between columns, in one line per move", () => {
        expect(
            sentences([
                entry(null, null, {}, "2026-12-07T07:00:00Z"),
                entry("column_id", 1, 2, "2026-12-07T08:00:00Z"),
                entry("position", 0, 1, "2026-12-07T08:00:00Z"),
                entry("column_id", 2, 4, "2026-12-07T09:00:00Z"),
                entry("position", 1, 0, "2026-12-07T09:00:00Z"),
                entry("status", "active", "done", "2026-12-07T09:00:00Z"),
                entry("done_at", null, "2026-12-07T09:00:00Z", "2026-12-07T09:00:00Z"),
                entry("column_id", 4, 1, "2026-12-07T10:00:00Z"),
                entry("status", "done", "active", "2026-12-07T10:00:00Z"),
                entry("done_at", "2026-12-07T09:00:00Z", null, "2026-12-07T10:00:00Z"),
                entry("position", 0, 2, "2026-12-07T11:00:00Z"),
            ]),
        ).toEqual([
            ["đã tạo việc"],
            ["đã chuyển từ Cần làm sang Đang làm"],
            ["đã hoàn thành, chuyển từ Đang làm sang Xong"],
            ["đã mở lại, chuyển từ Xong sang Cần làm"],
            ["đã đổi thứ tự trong cột"],
        ]);
    });

    it("keeps other fields and separates people acting at the same time", () => {
        expect(
            sentences([
                entry("assignee_zulip_id", null, 5, "2026-12-07T08:00:00Z", 5),
                entry("priority", "medium", "high", "2026-12-07T08:00:00Z", 6),
                entry("description", "", "Mới", "2026-12-07T08:00:00Z", 6),
            ]),
        ).toEqual([
            ["đã đổi người phụ trách: trống → Lan"],
            ["đã đổi ưu tiên: Trung bình → Cao", "đã sửa mô tả"],
        ]);
    });

    it("names recurrence rules", () => {
        expect(sentences([entry("recurrence_rule", null, "weekly")])).toEqual([
            ["đã đổi lặp lại: trống → Hằng tuần"],
        ]);
    });
});

describe("can_complete", () => {
    const task = {assignee_zulip_id: 5, creator_zulip_id: 6} as Task;
    const me = (user_id: number, role = 400): Me => ({
        user_id,
        role,
        full_name: "",
        csrf_token: "",
    });

    it("allows the task's people and moderators", () => {
        expect(can_complete(task, me(5))).toBe(true);
        expect(can_complete(task, me(6))).toBe(true);
        expect(can_complete(task, me(7, 300))).toBe(true);
        expect(can_complete(task, me(7))).toBe(false);
    });
});
