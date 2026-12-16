import {useState} from "react";

import type {Column, Person, Task} from "./api";
import {PRIORITIES} from "./api";
import {format_short} from "./format";
import {
    Avatar,
    DoneMark,
    DueLabel,
    PersonName,
    PriorityBadge,
    StatusDot,
    status_color,
} from "./ui";

// "position" keeps each status's tasks in their order on the board.
type SortKey =
    "position" | "title" | "assignee" | "priority" | "created" | "due";

type Props = {
    columns: Column[];
    tasks: Task[];
    people: Map<number, Person>;
    on_open: (task: Task) => void;
};

// The task's number stays in the panel that opens from its title; its
// status is the group it is listed in.
const SORT_LABELS: Partial<Record<SortKey, string>> = {
    title: "Tiêu đề",
    assignee: "Phụ trách",
    priority: "Ưu tiên",
    created: "Ngày tạo",
    due: "Hạn",
};
const SORTABLE = Object.keys(SORT_LABELS) as SortKey[];

/** The board's tasks grouped by status, as ClickUp lists them. */
export function TaskList({columns, tasks, people, on_open}: Props) {
    const [sort, set_sort] = useState<{key: SortKey; ascending: boolean}>({
        key: "position",
        ascending: true,
    });
    const [collapsed, set_collapsed] = useState<Set<number>>(new Set());

    function value(task: Task): string | number {
        switch (sort.key) {
            case "position":
                return task.position;
            case "title":
                return task.title.toLocaleLowerCase("vi");
            case "assignee":
                return task.assignee_zulip_id === null
                    ? "￿"
                    : (
                          people.get(task.assignee_zulip_id)?.full_name ?? ""
                      ).toLocaleLowerCase("vi");
            case "priority":
                return PRIORITIES.indexOf(task.priority);
            case "created":
                return task.created_at;
            case "due":
                // Tasks without a deadline go last.
                return task.due_at ?? "￿";
        }
    }

    const sorted = [...tasks].sort((a, b) => {
        const [x, y] = [value(a), value(b)];
        const order =
            typeof x === "number" && typeof y === "number"
                ? x - y
                : String(x).localeCompare(String(y), "vi");
        return (sort.ascending ? order : -order) || a.id - b.id;
    });

    if (tasks.length === 0) {
        return <p className="empty">Không có việc nào khớp.</p>;
    }

    return (
        <div className="task-table-wrapper">
            <table className="task-table">
                <thead>
                    <tr>
                        {SORTABLE.map((key) => (
                            <th
                                key={key}
                                className={`col-${key}`}
                                aria-sort={
                                    sort.key === key
                                        ? sort.ascending
                                            ? "ascending"
                                            : "descending"
                                        : "none"
                                }
                            >
                                <button
                                    type="button"
                                    onClick={() => {
                                        set_sort({
                                            key,
                                            ascending:
                                                sort.key === key
                                                    ? !sort.ascending
                                                    : true,
                                        });
                                    }}
                                >
                                    {SORT_LABELS[key]}
                                    {sort.key === key && (
                                        <span aria-hidden="true">
                                            {sort.ascending ? " ▲" : " ▼"}
                                        </span>
                                    )}
                                </button>
                            </th>
                        ))}
                    </tr>
                </thead>
                {columns.map((column) => {
                    const in_column = sorted.filter(
                        (task) => task.column_id === column.id,
                    );
                    if (in_column.length === 0) return null;
                    const open = !collapsed.has(column.id);
                    return (
                        <tbody
                            key={column.id}
                            style={{
                                ["--status" as string]: status_color(
                                    column,
                                    columns,
                                ),
                            }}
                        >
                            <tr className="group-row">
                                <th colSpan={SORTABLE.length} scope="rowgroup">
                                    <button
                                        type="button"
                                        className="group-toggle"
                                        aria-expanded={open}
                                        onClick={() => {
                                            const next = new Set(collapsed);
                                            if (open) next.add(column.id);
                                            else next.delete(column.id);
                                            set_collapsed(next);
                                        }}
                                    >
                                        <span
                                            className="group-chevron"
                                            aria-hidden="true"
                                        >
                                            ▸
                                        </span>
                                        <span className="status-pill">
                                            {column.name}
                                        </span>
                                        <span className="group-count">
                                            {in_column.length}
                                        </span>
                                    </button>
                                </th>
                            </tr>
                            {open &&
                                in_column.map((task) => (
                                    <tr key={task.id} className="task-row">
                                        <td className="col-title">
                                            <a
                                                href={`#task-${task.id}`}
                                                onClick={(event) => {
                                                    event.preventDefault();
                                                    on_open(task);
                                                }}
                                            >
                                                {task.status === "done" ? (
                                                    <DoneMark />
                                                ) : (
                                                    <StatusDot />
                                                )}
                                                {task.title}
                                            </a>
                                        </td>
                                        <td className="col-assignee">
                                            {task.assignee_zulip_id !==
                                                null && (
                                                <Avatar
                                                    person={people.get(
                                                        task.assignee_zulip_id,
                                                    )}
                                                    size={22}
                                                />
                                            )}{" "}
                                            <PersonName
                                                person={
                                                    task.assignee_zulip_id ===
                                                    null
                                                        ? undefined
                                                        : people.get(
                                                              task.assignee_zulip_id,
                                                          )
                                                }
                                            />
                                        </td>
                                        <td className="col-priority">
                                            <PriorityBadge
                                                priority={task.priority}
                                            />
                                        </td>
                                        <td className="col-created">
                                            {format_short(task.created_at)}
                                        </td>
                                        <td className="col-due">
                                            <DueLabel
                                                task={task}
                                                labeled={false}
                                            />
                                        </td>
                                    </tr>
                                ))}
                        </tbody>
                    );
                })}
            </table>
        </div>
    );
}
