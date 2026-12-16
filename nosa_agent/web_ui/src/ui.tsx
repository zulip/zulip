import type {Person, Priority, StatusKind, Task} from "./api";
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

// Overdue dates are red, and say so in their tooltip.
export function DueLabel({task}: {task: Task}) {
    if (task.due_at === null) {
        return null;
    }
    const bucket = due_bucket(task);
    return (
        <span
            className={`due due-${bucket}`}
            title={bucket === "overdue" ? "Quá hạn" : "Hạn"}
        >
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

const KIND_COLORS: Record<StatusKind, string> = {
    todo: "var(--text-muted)",
    doing: "hsl(214deg 80% 44%)",
    review: "hsl(266deg 55% 48%)",
    done: "var(--success)",
    custom: "hsl(24deg 90% 38%)",
};

/**
 * A status's color, as ClickUp colors its statuses: its own if it has
 * one, else gray for "Cần làm", green for "Xong", and others between.
 */
export function status_color(status: {
    kind: StatusKind;
    color: string | null;
}): string {
    return status.color ?? KIND_COLORS[status.kind];
}

// Before an open task's title, in its status's color (`--status`).
export function StatusDot() {
    return <span className="status-dot" aria-hidden="true" />;
}
