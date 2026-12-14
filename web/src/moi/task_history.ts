import type {MessageKey} from "./i18n.ts";
import {t} from "./i18n.ts";
import {is_moderator} from "./permissions.ts";
import type {State} from "./store.ts";
import {PRIORITY_LABELS, RECURRENCE_LABELS} from "./task_labels.ts";
import type {Column, HistoryEntry, Task} from "./tasks.ts";
import * as tasks from "./tasks.ts";

// One action by one person: the history rows of one change.
export type HistoryGroup = {
    key: number;
    actor_zulip_id: number;
    created_at: string;
    entries: HistoryEntry[];
};

// Groups rows written in the same transaction, which share actor and time.
export function group_history(history: HistoryEntry[]): HistoryGroup[] {
    const groups: HistoryGroup[] = [];
    for (const entry of history) {
        const last = groups.at(-1);
        if (
            last !== undefined &&
            last.actor_zulip_id === entry.actor_zulip_id &&
            last.created_at === entry.created_at
        ) {
            last.entries.push(entry);
        } else {
            groups.push({
                key: entry.id,
                actor_zulip_id: entry.actor_zulip_id,
                created_at: entry.created_at,
                entries: [entry],
            });
        }
    }
    return groups;
}

const FIELD_LABELS: Record<string, MessageKey> = {
    title: "task_field_title",
    priority: "task_field_priority",
    start_at: "task_field_start",
    due_at: "task_field_due",
    recurrence_rule: "task_field_recurrence",
    status: "task_field_status",
    assignee_zulip_id: "task_field_assignee",
    topic_name: "task_field_topic",
    home_stream_id: "task_field_channel",
};

function shown(
    field: string,
    value: unknown,
    user_name: (user_id: number) => string | undefined,
    columns: Column[],
): string {
    if (value === null || value === undefined || value === "") {
        return t("task_history_empty_value");
    }
    if (field === "assignee_zulip_id") {
        return user_name(Number(value)) ?? `#${JSON.stringify(value)}`;
    }
    if (field === "column_id") {
        return columns.find((column) => column.id === value)?.name ?? `#${JSON.stringify(value)}`;
    }
    const priority = tasks.PRIORITIES.find((id) => id === value);
    if (field === "priority" && priority !== undefined) {
        return t(PRIORITY_LABELS[priority]);
    }
    const recurrence = tasks.RECURRENCES.find((id) => id === value);
    if (field === "recurrence_rule" && recurrence !== undefined) {
        return t(RECURRENCE_LABELS[recurrence]);
    }
    if (field === "status") {
        return value === "done" ? t("task_stage_done") : t("task_stage_doing");
    }
    if (typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value)) {
        return tasks.format_date_time(value);
    }
    return typeof value === "string" || typeof value === "number"
        ? String(value)
        : JSON.stringify(value);
}

// Follow from a column change, so they need no sentence of their own.
const IMPLIED_BY_COLUMN = new Set(["position", "status", "done_at"]);

// What a person did, as sentences to follow their name.
export function describe_group(
    group: HistoryGroup,
    user_name: (user_id: number) => string | undefined,
    columns: Column[],
): string[] {
    if (group.entries.some((entry) => entry.kind === "created")) {
        return [t("task_history_created")];
    }
    const fields = new Map(group.entries.map((entry) => [entry.field, entry]));
    const sentences: string[] = [];
    const column = fields.get("column_id");
    if (column !== undefined) {
        const values = {
            from: shown("column_id", column.old_value, user_name, columns),
            to: shown("column_id", column.new_value, user_name, columns),
        };
        const status = fields.get("status");
        if (status?.new_value === "done") {
            sentences.push(t("task_history_completed", values));
        } else if (status?.old_value === "done") {
            sentences.push(t("task_history_reopened", values));
        } else {
            sentences.push(t("task_history_moved", values));
        }
    } else if (fields.has("position")) {
        sentences.push(t("task_history_reordered"));
    }
    for (const entry of group.entries) {
        const field = entry.field ?? "";
        if (field === "column_id" || field === "position" || field === "done_at") {
            continue;
        }
        if (column !== undefined && IMPLIED_BY_COLUMN.has(field)) {
            continue;
        }
        if (field === "description") {
            sentences.push(t("task_history_description"));
            continue;
        }
        const label = FIELD_LABELS[field];
        sentences.push(
            t("task_history_changed", {
                field: label === undefined ? field : t(label),
                from: shown(field, entry.old_value, user_name, columns),
                to: shown(field, entry.new_value, user_name, columns),
            }),
        );
    }
    return sentences;
}

// Who may complete or reopen a task, as the Việc app decides: its
// assignee, its creator, and moderators and above.
export function can_complete(task: Task, state: State): boolean {
    return (
        state.user_id === task.assignee_zulip_id ||
        state.user_id === task.creator_zulip_id ||
        is_moderator(state)
    );
}
