import {Avatar} from "./Avatar.tsx";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {
    PRIORITY_LABELS,
    RECURRENCE_LABELS,
    STAGE_LABELS,
} from "./task_labels.ts";
import type {Column, Task} from "./tasks.ts";
import * as tasks from "./tasks.ts";

function due_countdown(due_at: string, overdue: boolean, now: Date): string {
    const days = tasks.days_until_due(due_at, now);
    if (overdue) {
        return days < 0
            ? t("task_overdue_days", {count: -days})
            : t("task_overdue_short");
    }
    return days === 0
        ? t("task_due_today")
        : t("task_days_left", {count: days});
}

// A task in the lists, on the Kanban board and in "Việc của tôi";
// clicking it opens its details.
export function TaskCard({
    task,
    columns,
    now,
    href,
    channel,
}: {
    task: Task;
    columns: Column[];
    now: Date;
    href: string;
    // The board's channel, shown where tasks of several channels are listed.
    channel?: string;
}) {
    const state = useAppState();
    const stage = tasks.task_stage(task, columns);
    const column = columns.find((column) => column.id === task.column_id);
    const assignee =
        task.assignee_zulip_id === null
            ? undefined
            : state.users.get(task.assignee_zulip_id);
    const overdue = tasks.is_overdue(task, now);
    return (
        <a
            className={`moi-task-card${stage === "done" ? " done" : ""}`}
            href={href}
        >
            <span className="moi-task-title">
                <span className="moi-task-code">#{task.number}</span>
                {task.title}
            </span>
            {assignee === undefined ? (
                <span className="moi-task-unassigned">
                    {t("task_unassigned")}
                </span>
            ) : (
                <span title={assignee.full_name}>
                    <Avatar
                        user_id={assignee.user_id}
                        name={assignee.full_name}
                        url={assignee.avatar_url}
                        size="xs"
                    />
                </span>
            )}
            <span className="moi-task-meta">
                <span className={`moi-task-chip ${stage}`}>
                    {column?.name ?? t(STAGE_LABELS[stage])}
                </span>
                {task.due_at === null ? (
                    <span className="moi-task-nodue">{t("task_no_due")}</span>
                ) : (
                    <span className={overdue ? "moi-task-late" : undefined}>
                        {tasks.format_due(task.due_at, now)}
                        {stage !== "done" &&
                            ` · ${due_countdown(task.due_at, overdue, now)}`}
                    </span>
                )}
                {(task.priority === "urgent" || task.priority === "high") && (
                    <span className="moi-task-priority">
                        {t(PRIORITY_LABELS[task.priority])}
                    </span>
                )}
                {task.recurrence_rule !== null && (
                    <span>{t(RECURRENCE_LABELS[task.recurrence_rule])}</span>
                )}
                {channel !== undefined && <span># {channel}</span>}
            </span>
        </a>
    );
}
