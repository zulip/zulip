import type {MessageKey} from "./i18n.ts";
import {t} from "./i18n.ts";
import type {DueBucket, Priority, Recurrence, Reminder, TaskFilter, TaskStage} from "./tasks.ts";
import {error_code} from "./tasks.ts";

export const FILTER_LABELS: Record<TaskFilter, MessageKey> = {
    all: "tasks_filter_all",
    mine: "tasks_filter_mine",
    overdue: "tasks_filter_overdue",
    done: "tasks_filter_done",
};

export const STAGE_LABELS: Record<TaskStage, MessageKey> = {
    todo: "task_stage_todo",
    doing: "task_stage_doing",
    done: "task_stage_done",
};

export const RECURRENCE_LABELS: Record<Recurrence, MessageKey> = {
    daily: "task_repeats_daily",
    weekly: "task_repeats_weekly",
    monthly: "task_repeats_monthly",
};

export const PRIORITY_LABELS: Record<Priority, MessageKey> = {
    urgent: "task_priority_urgent",
    high: "task_priority_high",
    medium: "task_priority_medium",
    low: "task_priority_low",
};

export const REMINDER_LABELS: Record<Reminder["kind"], MessageKey> = {
    start: "task_reminder_start",
    due_soon: "task_reminder_due_soon",
    overdue: "task_reminder_overdue",
};

export const DUE_BUCKET_LABELS: Record<DueBucket, MessageKey> = {
    overdue: "due_bucket_overdue",
    today: "due_bucket_today",
    this_week: "due_bucket_this_week",
    later: "due_bucket_later",
    none: "due_bucket_none",
};

// A message for a failed request to the Việc app, by its error code,
// as the Việc app words them.
export function task_error_message(error: unknown, fallback: MessageKey): string {
    switch (error_code(error)) {
        case "FORBIDDEN":
            return t("task_error_forbidden");
        case "NOT_FOUND":
            return t("task_error_not_found");
        case "READ_ONLY":
            return t("task_error_read_only");
        case "VERSION_CONFLICT":
            return t("task_error_conflict");
        default:
            return t(fallback);
    }
}
