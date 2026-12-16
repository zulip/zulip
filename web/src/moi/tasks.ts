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

const status_kind_schema = z.enum(["todo", "doing", "review", "done", "custom"]);

const column_schema = z.object({
    id: z.number(),
    name: z.string(),
    position: z.number(),
    is_done_column: z.boolean(),
    wip_limit: z.nullable(z.number()),
    // The organization's status for the column; "custom" for one it added.
    kind: status_kind_schema,
    color: z.nullable(z.string()),
});

const board_detail_schema = z.object({
    board: board_schema,
    columns: z.array(column_schema),
});

export const RECURRENCES = ["daily", "weekly", "monthly"] as const;
const recurrence_schema = z.enum(RECURRENCES);
export const PRIORITIES = ["urgent", "high", "medium", "low"] as const;
const priority_schema = z.enum(PRIORITIES);

const task_schema = z.object({
    id: z.number(),
    number: z.number(),
    board_id: z.number(),
    column_id: z.number(),
    position: z.number(),
    title: z.string(),
    description: z.string(),
    assignee_zulip_id: z.nullable(z.number()),
    creator_zulip_id: z.number(),
    priority: priority_schema,
    start_at: z.nullable(z.string()),
    due_at: z.nullable(z.string()),
    status: z.string(),
    home_stream_id: z.number(),
    topic_name: z.string(),
    done_at: z.nullable(z.string()),
    recurrence_rule: z.nullable(recurrence_schema),
    version: z.number(),
});

const task_page_schema = z.object({
    items: z.array(task_schema),
    has_more: z.boolean(),
});

export type Board = z.infer<typeof board_schema>;
export type Column = z.infer<typeof column_schema>;
export type Task = z.infer<typeof task_schema>;
export type Recurrence = z.infer<typeof recurrence_schema>;
export type Priority = z.infer<typeof priority_schema>;
export type TaskChanges = Partial<
    Pick<Task, "title" | "description" | "priority" | "start_at" | "due_at" | "recurrence_rule">
>;

async function parse_response(response: Response): Promise<unknown> {
    const data: unknown = await response.json();
    if (!response.ok) {
        throw new ApiError(response.status, data);
    }
    return data;
}

async function get_json(path: string): Promise<unknown> {
    return parse_response(await fetch(API_PREFIX + path));
}

// The Việc app checks Zulip's CSRF cookie, which pages cannot read, so
// it hands the token out at /me.
let csrf_token_promise: Promise<string> | undefined;

async function get_csrf_token(): Promise<string> {
    csrf_token_promise ??= (async () =>
        z.object({csrf_token: z.string()}).parse(await get_json("/me")).csrf_token)();
    try {
        return await csrf_token_promise;
    } catch (error) {
        csrf_token_promise = undefined;
        throw error;
    }
}

async function send_json(
    method: "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    body?: unknown,
): Promise<unknown> {
    const headers: Record<string, string> = {"X-CSRFToken": await get_csrf_token()};
    const init: RequestInit = {method, headers};
    if (body !== undefined) {
        headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(body);
    }
    const response = await fetch(API_PREFIX + path, init);
    return parse_response(response);
}

// Lets each view showing tasks update when one of them is saved.
type TaskListener = (task: Task) => void;
const task_listeners = new Set<TaskListener>();

export function on_task_saved(listener: TaskListener): () => void {
    task_listeners.add(listener);
    return () => {
        task_listeners.delete(listener);
    };
}

function saved(data: unknown): Task {
    const task = task_schema.parse(data);
    for (const listener of task_listeners) {
        listener(task);
    }
    return task;
}

export async function get_task(task_id: number): Promise<Task> {
    return task_schema.parse(await get_json(`/tasks/${task_id}`));
}

// Fetches a task someone else changed, so that each view showing it updates.
export async function refresh_task(task_id: number): Promise<void> {
    saved(await get_json(`/tasks/${task_id}`));
}

// The lists of "Việc của tôi": the user's open tasks, the open tasks
// they follow, and their recently done tasks.
export const MY_TASK_LISTS = ["assigned", "watching", "done"] as const;
export type MyTaskList = (typeof MY_TASK_LISTS)[number];

export async function get_my_tasks(show: MyTaskList = "assigned"): Promise<Task[]> {
    return z.array(task_schema).parse(await get_json(`/my-tasks?show=${show}`));
}

// The people who can see the board's channel, who can be assigned its tasks.
export async function get_board_members(board_id: number): Promise<number[]> {
    return z.array(z.number()).parse(await get_json(`/boards/${board_id}/members`));
}

export async function create_task(
    board_id: number,
    task: {
        title: string;
        assignee_zulip_id: number | null;
        priority: Priority;
        start_at: string | null;
        due_at: string | null;
    },
): Promise<Task> {
    return saved(await send_json("POST", `/boards/${board_id}/tasks`, task));
}

export async function update_task(task: Task, changes: TaskChanges): Promise<Task> {
    return saved(
        await send_json("PATCH", `/tasks/${task.id}`, {expected_version: task.version, ...changes}),
    );
}

// `index` counts the other tasks in the column.
export async function move_task(task: Task, column_id: number, index: number): Promise<Task> {
    return saved(
        await send_json("POST", `/tasks/${task.id}/move`, {
            expected_version: task.version,
            column_id,
            index,
        }),
    );
}

export async function assign_task(task: Task, assignee_zulip_id: number | null): Promise<Task> {
    return saved(
        await send_json("POST", `/tasks/${task.id}/assign`, {
            expected_version: task.version,
            assignee_zulip_id,
        }),
    );
}

export async function complete_task(task: Task): Promise<Task> {
    return saved(
        await send_json("POST", `/tasks/${task.id}/complete`, {expected_version: task.version}),
    );
}

export async function reopen_task(task: Task): Promise<Task> {
    return saved(
        await send_json("POST", `/tasks/${task.id}/reopen`, {expected_version: task.version}),
    );
}

// Who follows the task besides its assignee, in the order they started.
export async function get_watchers(task_id: number): Promise<number[]> {
    return z.array(z.number()).parse(await get_json(`/tasks/${task_id}/watchers`));
}

export async function set_watching(
    task_id: number,
    user_id: number,
    watching: boolean,
): Promise<number[]> {
    return z
        .array(z.number())
        .parse(
            await send_json(watching ? "PUT" : "DELETE", `/tasks/${task_id}/watchers/${user_id}`),
        );
}

const history_entry_schema = z.object({
    id: z.number(),
    actor_zulip_id: z.number(),
    kind: z.string(),
    field: z.nullable(z.string()),
    old_value: z.unknown(),
    new_value: z.unknown(),
    created_at: z.string(),
});

export type HistoryEntry = z.infer<typeof history_entry_schema>;

export async function get_history(task_id: number): Promise<HistoryEntry[]> {
    return z.array(history_entry_schema).parse(await get_json(`/tasks/${task_id}/history`));
}

export const REMINDER_KINDS = ["start", "due_soon", "overdue"] as const;
const reminder_schema = z.object({
    kind: z.enum(REMINDER_KINDS),
    send_at: z.string(),
    sent_at: z.nullable(z.string()),
});

export type Reminder = z.infer<typeof reminder_schema>;

export async function get_reminders(task_id: number): Promise<Reminder[]> {
    return z.array(reminder_schema).parse(await get_json(`/tasks/${task_id}/reminders`));
}

// Which task changes Trợ lý sums up for the user in direct messages.
export const NOTIFICATION_LEVELS = ["all", "assigned", "none"] as const;
const notification_settings_schema = z.object({
    notification_level: z.enum(NOTIFICATION_LEVELS),
});
export type NotificationLevel = (typeof NOTIFICATION_LEVELS)[number];

export async function get_notification_level(): Promise<NotificationLevel> {
    return notification_settings_schema.parse(await get_json("/settings")).notification_level;
}

export async function set_notification_level(level: NotificationLevel): Promise<void> {
    await send_json("PUT", "/settings", {notification_level: level});
}

export const AI_MODES = ["off", "local", "cloud"] as const;
export const AI_PROVIDERS = ["openai", "anthropic"] as const;
export type AIMode = (typeof AI_MODES)[number];
export type AIProvider = (typeof AI_PROVIDERS)[number];

const ai_settings_schema = z.object({
    mode: z.enum(AI_MODES),
    provider: z.enum(AI_PROVIDERS),
    model: z.string(),
    // Only for those who can edit.
    base_url: z.nullable(z.string()),
    api_key_hint: z.nullable(z.string()),
    cloud_consent: z.boolean(),
    can_edit: z.boolean(),
    can_save_api_key: z.boolean(),
});

export type AISettings = z.infer<typeof ai_settings_schema>;

export type AISettingsChanges = {
    mode: AIMode;
    provider: AIProvider;
    base_url: string;
    model: string;
    // null keeps the saved key; "" removes it.
    api_key: string | null;
    cloud_consent: boolean;
};

export async function get_ai_settings(): Promise<AISettings> {
    return ai_settings_schema.parse(await get_json("/settings/ai"));
}

export async function put_ai_settings(changes: AISettingsChanges): Promise<AISettings> {
    return ai_settings_schema.parse(await send_json("PUT", "/settings/ai", changes));
}

// Asks the provider a short question with these settings, before saving them.
export async function test_ai_settings(
    changes: AISettingsChanges,
): Promise<{ok: boolean; msg: string}> {
    return z
        .object({ok: z.boolean(), msg: z.string()})
        .parse(await send_json("POST", "/settings/ai/test", changes));
}

const status_schema = z.object({
    id: z.number(),
    name: z.string(),
    position: z.number(),
    kind: status_kind_schema,
    color: z.nullable(z.string()),
    // The four built-in statuses, which cannot be changed.
    locked: z.boolean(),
});

// The organization's statuses, which every board has as columns.
export type Status = z.infer<typeof status_schema>;

export async function get_statuses(): Promise<Status[]> {
    return z.array(status_schema).parse(await get_json("/statuses"));
}

export async function add_status(status: {
    name: string;
    position: number;
    color: string;
}): Promise<void> {
    await send_json("POST", "/statuses", status);
}

export async function update_status(
    status_id: number,
    changes: {name?: string; color?: string; position?: number},
): Promise<void> {
    await send_json("PATCH", `/statuses/${status_id}`, changes);
}

// The status's tasks on every board go to the status `move_to`.
export async function delete_status(status_id: number, move_to: number): Promise<void> {
    await send_json("DELETE", `/statuses/${status_id}?move_to=${move_to}`);
}

// Calls `on_change` with the id of each task on the board that someone
// changes, the bot and other tabs included, until the returned
// function is called.  The browser reconnects by itself.
export function watch_board(
    board_id: number,
    on_change: (task_id: number, version: number) => void,
): () => void {
    const source = new EventSource(`${API_PREFIX}/boards/${board_id}/events`);
    source.addEventListener("task", (event) => {
        const change = z
            .object({task_id: z.number(), version: z.number()})
            .safeParse(JSON.parse(z.string().parse(event.data)));
        if (change.success) {
            on_change(change.data.task_id, change.data.version);
        }
    });
    return () => {
        source.close();
    };
}

// The Việc app's error code, like "VERSION_CONFLICT".
export function error_code(error: unknown): string | undefined {
    if (
        error instanceof ApiError &&
        typeof error.data === "object" &&
        error.data !== null &&
        "code" in error.data &&
        typeof error.data.code === "string"
    ) {
        return error.data.code;
    }
    return undefined;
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

export async function get_board(board_id: number): Promise<{board: Board; columns: Column[]}> {
    const detail = board_detail_schema.parse(await get_json(`/boards/${board_id}`));
    return {
        board: detail.board,
        columns: detail.columns.toSorted((a, b) => a.position - b.position),
    };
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

// The task numbered `number` on the channel's board, as Trợ lý's
// cards name it.
export async function find_channel_task(
    stream_id: number,
    number: number,
): Promise<Task | undefined> {
    const board = await get_channel_board(stream_id);
    if (board === undefined) {
        return undefined;
    }
    return (await get_board_tasks(board.id)).find((task) => task.number === number);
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

// The task's progress, for its colored chip: "Cần làm", and any status
// the organization put before it, is still to do, the done column is
// done, and any other is in progress.
export type TaskStage = "todo" | "doing" | "done";

export function task_stage(task: Task, columns: Column[]): TaskStage {
    if (is_done(task) || columns.find((column) => column.id === task.column_id)?.is_done_column) {
        return "done";
    }
    const todo = columns.find((column) => column.kind === "todo");
    const column = columns.find((column) => column.id === task.column_id);
    return todo !== undefined && column !== undefined && column.position <= todo.position
        ? "todo"
        : "doing";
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

// The board after a move, as the server will store it: the task goes
// to `index` among the column's other tasks, which are renumbered.
export function move_locally(tasks: Task[], task: Task, column_id: number, index: number): Task[] {
    const others = tasks
        .filter((t) => t.column_id === column_id && t.id !== task.id)
        .toSorted((a, b) => a.position - b.position || a.id - b.id);
    others.splice(Math.min(index, others.length), 0, {...task, column_id});
    const positions = new Map(others.map((t, position) => [t.id, position]));
    return tasks.map((t) => {
        const position = positions.get(t.id);
        return position === undefined ? t : {...t, column_id, position};
    });
}

// Puts a saved task where the server says it is.
export function place(tasks: Task[], task: Task): Task[] {
    const with_task = tasks.some((t) => t.id === task.id) ? tasks : [...tasks, task];
    return move_locally(with_task, task, task.column_id, task.position).map((t) =>
        t.id === task.id ? task : t,
    );
}

// The tasks of one column, in their order on the board.
export function column_tasks(tasks: Task[], column_id: number): Task[] {
    return tasks
        .filter((task) => task.column_id === column_id)
        .toSorted((a, b) => a.position - b.position || a.id - b.id);
}

// The calendar day in Vietnam, as YYYY-MM-DD.
export function vn_day(date: Date): string {
    const parts = vn_parts(date);
    return `${parts.year}-${parts.month}-${parts.day}`;
}

export function add_days(day: string, days: number): string {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

// 0 for Monday … 6 for Sunday.
export function weekday(day: string): number {
    return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function days_between(from: string, to: string): number {
    return Math.round(
        (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) /
            86_400_000,
    );
}

// Calendar days in Vietnam from today until the due day: 0 when it is
// due today, negative once that day has passed.
export function days_until_due(iso: string, now: Date): number {
    return days_between(vn_day(now), vn_day(new Date(iso)));
}

export type DueBucket = "overdue" | "today" | "this_week" | "later" | "none";
export const DUE_BUCKETS: DueBucket[] = ["overdue", "today", "this_week", "later", "none"];

// The groups of "Việc của tôi", as the Việc app has them; weeks end on Sunday.
export function due_bucket(task: Task, now: Date): DueBucket {
    if (task.due_at === null) {
        return "none";
    }
    if (is_overdue(task, now)) {
        return "overdue";
    }
    const today = vn_day(now);
    const due_day = vn_day(new Date(task.due_at));
    if (due_day === today) {
        return "today";
    }
    return due_day <= add_days(today, 6 - weekday(today)) ? "this_week" : "later";
}

// A time with its date, as the Việc app shows history and reminders.
export function format_date_time(iso: string): string {
    const parts = vn_parts(new Date(iso));
    return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

// An ISO time as the value of an <input type="datetime-local">, in Vietnam time.
export function to_input_value(iso: string | null): string {
    if (iso === null) {
        return "";
    }
    const parts = vn_parts(new Date(iso));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

// The value of an <input type="datetime-local">, read as Vietnam time.
export function from_input_value(value: string): string | null {
    return value === "" ? null : `${value}:00+07:00`;
}
