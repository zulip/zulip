import type {Column, Person, Priority, Task} from "./api";
import {due_bucket, format_short, PRIORITY_LABELS} from "./format";

export function Avatar({
    person,
    size = 24,
}: {
    person: Person | undefined;
    size?: number;
}) {
    const name = person?.full_name ?? "?";
    if (person?.avatar_url) {
        return (
            <img
                className="avatar"
                src={person.avatar_url}
                alt=""
                width={size}
                height={size}
                title={name}
            />
        );
    }
    const initials = name
        .split(/\s+/)
        .filter(Boolean)
        .slice(-2)
        .map((word) => word[0])
        .join("")
        .toUpperCase();
    return (
        <span
            className="avatar avatar-initials"
            style={{width: size, height: size, fontSize: size * 0.42}}
            title={name}
            aria-hidden="true"
        >
            {initials}
        </span>
    );
}

export function PriorityBadge({priority}: {priority: Priority}) {
    return (
        <span
            className={`priority priority-${priority}`}
            title={`Ưu tiên: ${PRIORITY_LABELS[priority]}`}
        >
            {PRIORITY_LABELS[priority]}
        </span>
    );
}

// In a "Hạn" column, `labeled` is false: the column names the date,
// and overdue dates say so in their tooltip besides their color.
export function DueLabel({
    task,
    labeled = true,
}: {
    task: Task;
    labeled?: boolean;
}) {
    if (task.due_at === null) {
        return null;
    }
    const bucket = due_bucket(task);
    return (
        <span
            className={`due due-${bucket}`}
            title={bucket === "overdue" ? "Quá hạn" : "Hạn"}
        >
            {labeled && bucket === "overdue" ? "Quá hạn · " : ""}
            {format_short(task.due_at)}
        </span>
    );
}

// Before a done task's title, so that it reads as done at a glance.
export function DoneMark() {
    return (
        <svg
            className="done-mark"
            viewBox="0 0 16 16"
            role="img"
            aria-label="Đã xong"
        >
            <circle cx="8" cy="8" r="8" />
            <path d="m4.5 8.2 2.3 2.3 4.7-4.7" />
        </svg>
    );
}

export function PersonName({person}: {person: Person | undefined}) {
    return <>{person?.full_name ?? "Chưa giao"}</>;
}

// Open statuses after the first take these colors in turn.
const STATUS_COLORS = [
    "hsl(214deg 80% 44%)",
    "hsl(266deg 55% 48%)",
    "hsl(24deg 90% 38%)",
];

/**
 * A status's color, as ClickUp colors its statuses: gray for the first
 * column, where tasks start, green for the done column, and others in
 * between.
 */
export function status_color(column: Column, columns: Column[]): string {
    if (column.is_done_column) return "var(--success)";
    const open = columns.filter((other) => !other.is_done_column);
    const index = open.findIndex((other) => other.id === column.id);
    if (index <= 0) return "var(--text-muted)";
    return STATUS_COLORS[(index - 1) % STATUS_COLORS.length]!;
}

// Before an open task's title, in its status's color (`--status`).
export function StatusDot() {
    return <span className="status-dot" aria-hidden="true" />;
}
