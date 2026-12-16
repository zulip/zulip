import {useState} from "react";

import type {Column, Person, Task} from "./api";
import {PRIORITIES} from "./api";
import {format_short} from "./format";
import {Avatar, DoneMark, DueLabel, PersonName, PriorityBadge} from "./ui";

type SortKey =
    "number" | "title" | "column" | "assignee" | "priority" | "due" | "created";

type Props = {
    columns: Column[];
    tasks: Task[];
    people: Map<number, Person>;
    on_open: (task: Task) => void;
};

const SORT_LABELS: Record<SortKey, string> = {
    number: "Mã",
    title: "Tiêu đề",
    column: "Trạng thái",
    assignee: "Phụ trách",
    priority: "Ưu tiên",
    due: "Hạn",
    created: "Ngày tạo",
};

export function TaskList({columns, tasks, people, on_open}: Props) {
    const [sort, set_sort] = useState<{key: SortKey; ascending: boolean}>({
        key: "column",
        ascending: true,
    });
    const column_order = new Map(
        columns.map((column, index) => [column.id, index]),
    );
    const column_names = new Map(
        columns.map((column) => [column.id, column.name]),
    );

    function value(task: Task): string | number {
        switch (sort.key) {
            case "number":
                return task.number;
            case "title":
                return task.title.toLocaleLowerCase("vi");
            case "column":
                return (
                    (column_order.get(task.column_id) ?? 0) * 1e6 +
                    task.position
                );
            case "assignee":
                return task.assignee_zulip_id === null
                    ? "￿"
                    : (
                          people.get(task.assignee_zulip_id)?.full_name ?? ""
                      ).toLocaleLowerCase("vi");
            case "priority":
                return PRIORITIES.indexOf(task.priority);
            case "due":
                // Tasks without a deadline go last.
                return task.due_at ?? "￿";
            case "created":
                return task.created_at;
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

    return (
        <div className="task-table-wrapper">
            <table className="task-table">
                <thead>
                    <tr>
                        {(Object.keys(SORT_LABELS) as SortKey[]).map((key) => (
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
                <tbody>
                    {sorted.map((task) => (
                        <tr
                            key={task.id}
                            className={
                                task.status === "done" ? "row-done" : undefined
                            }
                        >
                            <td className="col-number">#{task.number}</td>
                            <td className="col-title">
                                <a
                                    href={`#task-${task.id}`}
                                    onClick={(event) => {
                                        event.preventDefault();
                                        on_open(task);
                                    }}
                                >
                                    {task.status === "done" && <DoneMark />}
                                    {task.title}
                                </a>
                            </td>
                            <td className="col-column">
                                {column_names.get(task.column_id)}
                            </td>
                            <td className="col-assignee">
                                {task.assignee_zulip_id !== null && (
                                    <Avatar
                                        person={people.get(
                                            task.assignee_zulip_id,
                                        )}
                                        size={20}
                                    />
                                )}{" "}
                                <PersonName
                                    person={
                                        task.assignee_zulip_id === null
                                            ? undefined
                                            : people.get(task.assignee_zulip_id)
                                    }
                                />
                            </td>
                            <td className="col-priority">
                                <PriorityBadge priority={task.priority} />
                            </td>
                            <td className="col-due">
                                <DueLabel task={task} labeled={false} />
                            </td>
                            <td className="col-created">
                                {format_short(task.created_at)}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {sorted.length === 0 && (
                <p className="empty">Không có việc nào khớp.</p>
            )}
        </div>
    );
}
