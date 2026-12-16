import type {Person, Priority, Task} from "./api";
import {
    due_bucket,
    format_short,
    PRIORITY_ICONS,
    PRIORITY_LABELS,
} from "./format";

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
            {PRIORITY_ICONS[priority] !== undefined && (
                <span aria-hidden="true">{PRIORITY_ICONS[priority]}</span>
            )}
            {PRIORITY_LABELS[priority]}
        </span>
    );
}

export function DueLabel({task}: {task: Task}) {
    if (task.due_at === null) {
        return null;
    }
    const bucket = due_bucket(task);
    return (
        <span className={`due due-${bucket}`} title="Hạn">
            {bucket === "overdue" ? "Quá hạn · " : ""}
            {format_short(task.due_at)}
        </span>
    );
}

export function PersonName({person}: {person: Person | undefined}) {
    return <>{person?.full_name ?? "Chưa giao"}</>;
}
