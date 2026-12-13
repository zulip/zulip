import * as z from "zod/mini";

import {ApiError} from "./api.ts";

// Tasks live in the Việc app (nosa_agent), whose API is served under
// /viec/api/ with the user's chat session.
const API_PREFIX = "/viec/api";
const PAGE_SIZE = 200;
// The Việc app shows times in Vietnam's time zone; so do we, so that
// both show the same due times.
export const TIME_ZONE = "Asia/Ho_Chi_Minh";

const board_schema = z.object({
    id: z.number(),
    name: z.string(),
    stream_id: z.nullable(z.number()),
    archived: z.boolean(),
});

const column_schema = z.object({
    id: z.number(),
    name: z.string(),
    position: z.number(),
    is_done_column: z.boolean(),
});

const board_detail_schema = z.object({
    board: board_schema,
    columns: z.array(column_schema),
});

const recurrence_schema = z.enum(["daily", "weekly", "monthly"]);

const task_schema = z.object({
    id: z.number(),
    number: z.number(),
    board_id: z.number(),
    column_id: z.number(),
    position: z.number(),
    title: z.string(),
    assignee_zulip_id: z.nullable(z.number()),
    due_at: z.nullable(z.string()),
    status: z.string(),
    done_at: z.nullable(z.string()),
    recurrence_rule: z.nullable(recurrence_schema),
});

const task_page_schema = z.object({
    items: z.array(task_schema),
    has_more: z.boolean(),
});

export type Board = z.infer<typeof board_schema>;
export type Column = z.infer<typeof column_schema>;
export type Task = z.infer<typeof task_schema>;
export type Recurrence = z.infer<typeof recurrence_schema>;

async function get_json(path: string): Promise<unknown> {
    const response = await fetch(API_PREFIX + path);
    const data: unknown = await response.json();
    if (!response.ok) {
        throw new ApiError(response.status, data);
    }
    return data;
}

// The boards the user may see change only when channels are created
// or the user joins one, so they are fetched once per page load.
let boards_promise: Promise<Board[]> | undefined;

async function fetch_boards(): Promise<Board[]> {
    return z.array(board_schema).parse(await get_json("/boards"));
}

export async function get_boards(): Promise<Board[]> {
    boards_promise ??= fetch_boards();
    try {
        return await boards_promise;
    } catch (error) {
        boards_promise = undefined;
        throw error;
    }
}

// The board whose tasks are discussed in the channel, if any.
export async function get_channel_board(stream_id: number): Promise<Board | undefined> {
    const boards = await get_boards();
    return boards.find((board) => board.stream_id === stream_id);
}

export async function get_columns(board_id: number): Promise<Column[]> {
    const detail = board_detail_schema.parse(await get_json(`/boards/${board_id}`));
    return detail.columns.toSorted((a, b) => a.position - b.position);
}

export async function get_board_tasks(board_id: number): Promise<Task[]> {
    const tasks: Task[] = [];
    for (;;) {
        const page = task_page_schema.parse(
            await get_json(`/boards/${board_id}/tasks?offset=${tasks.length}&limit=${PAGE_SIZE}`),
        );
        tasks.push(...page.items);
        if (!page.has_more) {
            return tasks;
        }
    }
}

export function is_done(task: Task): boolean {
    return task.status === "done";
}

export function is_overdue(task: Task, now: Date): boolean {
    return !is_done(task) && task.due_at !== null && new Date(task.due_at) < now;
}

export const TASK_FILTERS = ["all", "mine", "overdue", "done"] as const;
export type TaskFilter = (typeof TASK_FILTERS)[number];

export function matches_filter(task: Task, filter: TaskFilter, my_id: number, now: Date): boolean {
    if (filter === "mine") {
        return task.assignee_zulip_id === my_id;
    }
    if (filter === "overdue") {
        return is_overdue(task, now);
    }
    if (filter === "done") {
        return is_done(task);
    }
    return true;
}

// Open tasks first, the soonest due first and those without a due
// date last; then done tasks, the most recently done first.
export function sort_tasks(tasks: Task[]): Task[] {
    return tasks.toSorted((a, b) => {
        if (is_done(a) !== is_done(b)) {
            return is_done(a) ? 1 : -1;
        }
        if (is_done(a)) {
            return (b.done_at ?? "").localeCompare(a.done_at ?? "") || b.number - a.number;
        }
        if (a.due_at !== b.due_at) {
            if (a.due_at === null) {
                return 1;
            }
            if (b.due_at === null) {
                return -1;
            }
            return a.due_at.localeCompare(b.due_at);
        }
        return a.number - b.number;
    });
}

// The task's progress, for its colored chip: the board's first column
// is still to do, its done column is done, and any other is in progress.
export type TaskStage = "todo" | "doing" | "done";

export function task_stage(task: Task, columns: Column[]): TaskStage {
    if (is_done(task) || columns.find((column) => column.id === task.column_id)?.is_done_column) {
        return "done";
    }
    return columns[0]?.id === task.column_id ? "todo" : "doing";
}

// The parts of a time in Vietnam, as two-digit strings.
function vn_parts(date: Date): Record<"year" | "month" | "day" | "hour" | "minute", string> {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: TIME_ZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    }).formatToParts(date);
    const part = (type: Intl.DateTimeFormatPartTypes): string =>
        parts.find((p) => p.type === type)?.value ?? "";
    return {
        year: part("year"),
        month: part("month"),
        day: part("day"),
        hour: part("hour"),
        minute: part("minute"),
    };
}

// A due time as the mockup shows it: "10/12 17:00", without the time
// when it is midnight, and with the year only when it is not this year.
export function format_due(iso: string, now: Date): string {
    const due = vn_parts(new Date(iso));
    let day = `${due.day}/${due.month}`;
    if (due.year !== vn_parts(now).year) {
        day += `/${due.year}`;
    }
    const time = `${due.hour}:${due.minute}`;
    return time === "00:00" ? day : `${day} ${time}`;
}
