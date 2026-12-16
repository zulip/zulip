// Client for nosa_agent's Việc API (nosa_agent/src/nosa_agent/web_api/app.py).

export const API = "/viec/api";

export type Priority = "urgent" | "high" | "medium" | "low";
export const PRIORITIES: Priority[] = ["urgent", "high", "medium", "low"];
export type Recurrence = "daily" | "weekly" | "monthly";
export const RECURRENCES: Recurrence[] = ["daily", "weekly", "monthly"];

export type Me = {user_id: number; full_name: string; role: number; csrf_token: string};
export type Person = {
    user_id: number;
    full_name: string;
    avatar_url: string | null;
    is_bot?: boolean;
};
export type Board = {id: number; name: string; stream_id: number | null; archived: boolean};
export type StatusKind = "todo" | "doing" | "review" | "done" | "custom";
export type Column = {
    id: number;
    name: string;
    position: number;
    is_done_column: boolean;
    wip_limit: number | null;
    status_id: number;
    kind: StatusKind;
    color: string | null;
};
// The organization's statuses, which every board has as columns.
export type Status = {
    id: number;
    name: string;
    position: number;
    kind: StatusKind;
    color: string | null;
    locked: boolean;
};
export type Task = {
    id: number;
    number: number;
    board_id: number;
    column_id: number;
    position: number;
    title: string;
    description: string;
    assignee_zulip_id: number | null;
    creator_zulip_id: number;
    priority: Priority;
    start_at: string | null;
    due_at: string | null;
    status: "active" | "done" | "pending_confirm" | "archived";
    home_stream_id: number;
    topic_name: string;
    done_at: string | null;
    recurrence_rule: Recurrence | null;
    version: number;
    created_at: string;
};
export type HistoryEntry = {
    id: number;
    actor_zulip_id: number;
    kind: string;
    field: string | null;
    old_value: unknown;
    new_value: unknown;
    created_at: string;
};
export type TaskChanges = Partial<
    Pick<Task, "title" | "description" | "priority" | "start_at" | "due_at" | "recurrence_rule">
>;

export class ApiError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
    ) {
        super(message);
    }

    /** A message for the user, by the API's error code. */
    msg_vi(): string {
        switch (this.code) {
            case "FORBIDDEN":
                return "Bạn không có quyền làm việc này.";
            case "NOT_FOUND":
                return "Không tìm thấy, hoặc bạn không còn quyền xem.";
            case "READ_ONLY":
                return "Nhóm này đã lưu trữ nên việc chỉ xem được.";
            case "VERSION_CONFLICT":
                return "Việc vừa được người khác sửa. Hãy tải lại.";
            default:
                return `Không lưu được: ${this.message}`;
        }
    }
}

let csrf_token = "";

export function login_url(): string {
    return `/login/?next=${encodeURIComponent("/viec/" + window.location.hash)}`;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) {
        headers["Content-Type"] = "application/json";
    }
    if (method !== "GET") {
        headers["X-CSRFToken"] = csrf_token;
    }
    const response = await fetch(API + path, {
        method,
        headers,
        credentials: "same-origin",
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 401) {
        // docs/nosa/viec-auth.md: logging out of Zulip logs out of Việc.
        window.location.assign(login_url());
    }
    const data: unknown = await response.json();
    if (!response.ok) {
        const error = data as {code?: string; msg?: string};
        throw new ApiError(response.status, error.code ?? "BAD_REQUEST", error.msg ?? "");
    }
    return data as T;
}

export async function get_me(): Promise<Me> {
    const me = await request<Me>("GET", "/me");
    csrf_token = me.csrf_token;
    return me;
}

export const get_people = async (): Promise<Person[]> => request("GET", "/people");
export const get_statuses = async (): Promise<Status[]> => request("GET", "/statuses");
export const add_status = async (status: {
    name: string;
    position: number;
    color: string | null;
}): Promise<Status> => request("POST", "/statuses", status);
export const update_status = async (
    status_id: number,
    changes: {name?: string; color?: string; clear_color?: boolean; position?: number},
): Promise<Status> => request("PATCH", `/statuses/${status_id}`, changes);
export const delete_status = async (status_id: number, move_to: number): Promise<Status[]> =>
    request("DELETE", `/statuses/${status_id}?move_to=${move_to}`);
export const get_boards = async (): Promise<Board[]> => request("GET", "/boards");
export const get_board = async (board_id: number): Promise<{board: Board; columns: Column[]}> =>
    request("GET", `/boards/${board_id}`);
export const get_board_members = async (board_id: number): Promise<number[]> =>
    request("GET", `/boards/${board_id}/members`);
export const get_task = async (task_id: number): Promise<Task> =>
    request("GET", `/tasks/${task_id}`);
export const get_history = async (task_id: number): Promise<HistoryEntry[]> =>
    request("GET", `/tasks/${task_id}/history`);
export const get_my_tasks = async (show: "assigned" | "done" = "assigned"): Promise<Task[]> =>
    request("GET", `/my-tasks?show=${show}`);

export async function get_board_tasks(board_id: number): Promise<Task[]> {
    const tasks: Task[] = [];
    for (;;) {
        const page = await request<{items: Task[]; has_more: boolean}>(
            "GET",
            `/boards/${board_id}/tasks?offset=${tasks.length}&limit=200`,
        );
        tasks.push(...page.items);
        if (!page.has_more) {
            return tasks;
        }
    }
}

export const create_task = async (
    board_id: number,
    task: {
        title: string;
        assignee_zulip_id: number | null;
        priority: Priority;
        start_at: string | null;
        due_at: string | null;
    },
): Promise<Task> => request("POST", `/boards/${board_id}/tasks`, task);

/** Moves the task to its board's "done" column. */
export const complete_task = async (task: Task): Promise<Task> =>
    request("POST", `/tasks/${task.id}/complete`, {expected_version: task.version});

/** Moves a done task back to the column it was completed from. */
export const reopen_task = async (task: Task): Promise<Task> =>
    request("POST", `/tasks/${task.id}/reopen`, {expected_version: task.version});

export const update_task = async (task: Task, changes: TaskChanges): Promise<Task> =>
    request("PATCH", `/tasks/${task.id}`, {expected_version: task.version, ...changes});

export const move_task = async (task: Task, column_id: number, index: number): Promise<Task> =>
    request("POST", `/tasks/${task.id}/move`, {
        expected_version: task.version,
        column_id,
        index,
    });

export const assign_task = async (task: Task, assignee_zulip_id: number | null): Promise<Task> =>
    request("POST", `/tasks/${task.id}/assign`, {
        expected_version: task.version,
        assignee_zulip_id,
    });

export const get_watchers = async (task_id: number): Promise<number[]> =>
    request("GET", `/tasks/${task_id}/watchers`);

/** Makes the user follow the task, or stop following it; returns the watchers. */
export const set_watching = async (
    task_id: number,
    user_id: number,
    watching: boolean,
): Promise<number[]> =>
    request(watching ? "PUT" : "DELETE", `/tasks/${task_id}/watchers/${user_id}`);

export type ReminderKind = "start" | "due_soon" | "overdue";
export type Reminder = {kind: ReminderKind; send_at: string; sent_at: string | null};

/** What Trợ lý sent or will send about the task (E3-T03, E3-T04). */
export const get_reminders = async (task_id: number): Promise<Reminder[]> =>
    request("GET", `/tasks/${task_id}/reminders`);

export type NotificationLevel = "all" | "assigned" | "none";
export type Settings = {notification_level: NotificationLevel};

export const get_settings = async (): Promise<Settings> => request("GET", "/settings");
export const put_settings = async (settings: Settings): Promise<Settings> =>
    request("PUT", "/settings", settings);

export type AIMode = "off" | "local" | "cloud";
export type AIProvider = "openai" | "anthropic";
export type AISettings = {
    mode: AIMode;
    provider: AIProvider;
    model: string;
    base_url: string | null;
    api_key_hint: string | null;
    cloud_consent: boolean;
    can_edit: boolean;
    can_save_api_key: boolean;
};
export type AISettingsChanges = {
    mode: AIMode;
    provider: AIProvider;
    base_url: string;
    model: string;
    // null keeps the saved key; "" removes it.
    api_key: string | null;
    cloud_consent: boolean;
};

export const get_ai_settings = async (): Promise<AISettings> => request("GET", "/settings/ai");
export const put_ai_settings = async (changes: AISettingsChanges): Promise<AISettings> =>
    request("PUT", "/settings/ai", changes);
export const test_ai_settings = async (
    changes: AISettingsChanges,
): Promise<{ok: boolean; msg: string}> => request("POST", "/settings/ai/test", changes);

export type TaskEvent = {task_id: number; board_id: number; version: number};

export function watch_board(
    board_id: number,
    on_change: (event: TaskEvent) => void,
    on_comment: (event: TaskEvent) => void,
): () => void {
    const source = new EventSource(`${API}/boards/${board_id}/events`);
    source.addEventListener("task", (event) => {
        on_change(JSON.parse((event as MessageEvent<string>).data) as TaskEvent);
    });
    source.addEventListener("comment", (event) => {
        on_comment(JSON.parse((event as MessageEvent<string>).data) as TaskEvent);
    });
    return () => {
        source.close();
    };
}

/** Renders Markdown as a Zulip message, using the user's Zulip session. */
export async function render_markdown(content: string): Promise<string> {
    const response = await fetch("/json/messages/render", {
        method: "POST",
        credentials: "same-origin",
        headers: {"X-CSRFToken": csrf_token},
        body: new URLSearchParams({content}),
    });
    const data = (await response.json()) as {result: string; rendered?: string};
    if (data.result !== "success" || data.rendered === undefined) {
        throw new Error("Could not render Markdown");
    }
    return data.rendered;
}

// Comments and files live in the task's chat topic (ADR-008), so the
// browser calls Zulip's API directly with the user's session: comments
// are sent under the user's own name (AT-E2-34), and a file is visible
// to whoever can see the topic (AT-E2-29).

export type Comment = {
    id: number;
    sender_id: number;
    sender_full_name: string;
    avatar_url: string | null;
    timestamp: number;
    // Rendered and sanitized by Zulip's Markdown processor.
    content: string;
};

async function zulip<T>(
    method: string,
    path: string,
    body?: FormData | URLSearchParams,
): Promise<T> {
    const response = await fetch(`/json${path}`, {
        method,
        credentials: "same-origin",
        headers: method === "GET" ? {} : {"X-CSRFToken": csrf_token},
        body,
    });
    if (response.status === 401) {
        window.location.assign(login_url());
    }
    const data = (await response.json()) as {result: string; msg?: string; code?: string};
    if (data.result !== "success") {
        throw new ApiError(response.status, data.code ?? "BAD_REQUEST", data.msg ?? "");
    }
    return data as T;
}

function topic_narrow(stream_id: number, topic: string): string {
    return JSON.stringify([
        {operator: "channel", operand: stream_id},
        {operator: "topic", operand: topic},
    ]);
}

export async function get_comments(task: Task): Promise<Comment[]> {
    const params = new URLSearchParams({
        anchor: "newest",
        num_before: "200",
        num_after: "0",
        narrow: topic_narrow(task.home_stream_id, task.topic_name),
    });
    const data = await zulip<{messages: Comment[]}>("GET", `/messages?${params}`);
    return data.messages;
}

export async function send_comment(task: Task, content: string): Promise<void> {
    await zulip(
        "POST",
        "/messages",
        new URLSearchParams({
            type: "stream",
            to: String(task.home_stream_id),
            topic: task.topic_name,
            content,
        }),
    );
}

/** Uploads a file to Zulip; it is attached to the topic once a message links it. */
export async function upload_file(file: File): Promise<{url: string; filename: string}> {
    const form = new FormData();
    form.append("file", file);
    return zulip("POST", "/user_uploads", form);
}

/** Markdown linking an uploaded file, shown inline by Zulip when it is an image. */
export function file_markdown(upload: {url: string; filename: string}): string {
    const name = upload.filename.replaceAll(/[[\]]/g, "");
    return `[${name}](${upload.url})`;
}
