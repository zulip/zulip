import {useRef, useState} from "react";

import type {Column, Person, Task} from "./api";
import {Avatar, DoneMark, DueLabel, PriorityBadge, status_color} from "./ui";

type Props = {
    columns: Column[];
    tasks: Task[];
    people: Map<number, Person>;
    read_only: boolean;
    on_open: (task: Task) => void;
    on_move: (task: Task, column_id: number, index: number) => void;
};

type DropTarget = {column_id: number; index: number};

export function Kanban({
    columns,
    tasks,
    people,
    read_only,
    on_open,
    on_move,
}: Props) {
    const [dragged, set_dragged] = useState<Task | null>(null);
    const [target, set_target] = useState<DropTarget | null>(null);
    const [announcement, set_announcement] = useState("");
    const board_ref = useRef<HTMLDivElement>(null);

    const by_column = new Map<number, Task[]>(
        columns.map((column) => [column.id, []]),
    );
    for (const task of tasks) {
        by_column.get(task.column_id)?.push(task);
    }

    function drop_index(column_id: number, event: React.DragEvent): number {
        const list = event.currentTarget.querySelectorAll<HTMLElement>(".card");
        let index = 0;
        for (const card of list) {
            if (Number(card.dataset.taskId) === dragged?.id) {
                continue;
            }
            const rect = card.getBoundingClientRect();
            if (event.clientY > rect.top + rect.height / 2) {
                index += 1;
            }
        }
        return Math.min(index, (by_column.get(column_id) ?? []).length);
    }

    function focus_card(task_id: number): void {
        // After the move re-renders the board.
        requestAnimationFrame(() => {
            board_ref.current
                ?.querySelector<HTMLElement>(`.card[data-task-id="${task_id}"]`)
                ?.focus();
        });
    }

    // AT-E2-13: Shift + arrows move the focused card between and within columns.
    function on_card_key(task: Task, event: React.KeyboardEvent): void {
        if (event.key === "Enter") {
            event.preventDefault();
            on_open(task);
            return;
        }
        if (read_only || !event.shiftKey) {
            return;
        }
        const column_index = columns.findIndex(
            (column) => column.id === task.column_id,
        );
        const siblings = (by_column.get(task.column_id) ?? []).filter(
            (t) => t.id !== task.id,
        );
        const index = (by_column.get(task.column_id) ?? []).findIndex(
            (t) => t.id === task.id,
        );
        let column = columns[column_index]!;
        let new_index = index;
        switch (event.key) {
            case "ArrowLeft":
                if (column_index === 0) return;
                column = columns[column_index - 1]!;
                new_index = (by_column.get(column.id) ?? []).length;
                break;
            case "ArrowRight":
                if (column_index === columns.length - 1) return;
                column = columns[column_index + 1]!;
                new_index = (by_column.get(column.id) ?? []).length;
                break;
            case "ArrowUp":
                if (index === 0) return;
                new_index = index - 1;
                break;
            case "ArrowDown":
                if (index >= siblings.length) return;
                new_index = index + 1;
                break;
            default:
                return;
        }
        event.preventDefault();
        on_move(task, column.id, new_index);
        set_announcement(
            `Đã chuyển #${task.number} sang cột ${column.name}, vị trí ${new_index + 1}`,
        );
        focus_card(task.id);
    }

    return (
        <div className="kanban" ref={board_ref}>
            <p className="visually-hidden" aria-live="polite">
                {announcement}
            </p>
            {columns.map((column) => {
                const column_tasks = by_column.get(column.id) ?? [];
                const over_limit =
                    column.wip_limit !== null &&
                    column_tasks.length > column.wip_limit;
                return (
                    <section
                        key={column.id}
                        className={`kanban-column${column.is_done_column ? " done-column" : ""}`}
                        aria-label={column.name}
                        style={{
                            ["--status" as string]: status_color(
                                column,
                                columns,
                            ),
                        }}
                    >
                        <header className="column-header">
                            <h2 className="status-pill">{column.name}</h2>
                            <span
                                className={`count${over_limit ? " over-limit" : ""}`}
                            >
                                {column_tasks.length}
                                {column.wip_limit !== null
                                    ? `/${column.wip_limit}`
                                    : ""}
                            </span>
                        </header>
                        <ol
                            className="card-list"
                            onDragOver={(event) => {
                                if (dragged === null) return;
                                event.preventDefault();
                                set_target({
                                    column_id: column.id,
                                    index: drop_index(column.id, event),
                                });
                            }}
                            onDragLeave={(event) => {
                                if (
                                    !event.currentTarget.contains(
                                        event.relatedTarget as Node,
                                    )
                                ) {
                                    set_target(null);
                                }
                            }}
                            onDrop={(event) => {
                                event.preventDefault();
                                if (dragged !== null) {
                                    on_move(
                                        dragged,
                                        column.id,
                                        drop_index(column.id, event),
                                    );
                                }
                                set_dragged(null);
                                set_target(null);
                            }}
                        >
                            {column_tasks.map((task, index) => (
                                <li key={task.id} className="card-slot">
                                    {target?.column_id === column.id &&
                                        target.index === index && (
                                            <div className="drop-marker" />
                                        )}
                                    <article
                                        className={`card${dragged?.id === task.id ? " dragging" : ""}${task.status === "done" ? " card-done" : ""}`}
                                        data-task-id={task.id}
                                        tabIndex={0}
                                        draggable={!read_only}
                                        aria-label={`#${task.number} ${task.title}`}
                                        aria-describedby="kanban-keyboard-help"
                                        onClick={() => {
                                            on_open(task);
                                        }}
                                        onKeyDown={(event) => {
                                            on_card_key(task, event);
                                        }}
                                        onDragStart={(event) => {
                                            event.dataTransfer.effectAllowed =
                                                "move";
                                            event.dataTransfer.setData(
                                                "text/plain",
                                                String(task.id),
                                            );
                                            set_dragged(task);
                                        }}
                                        onDragEnd={() => {
                                            set_dragged(null);
                                            set_target(null);
                                        }}
                                    >
                                        <div className="card-title">
                                            {task.status === "done" && (
                                                <DoneMark />
                                            )}
                                            <span className="task-number">
                                                #{task.number}
                                            </span>{" "}
                                            {task.title}
                                        </div>
                                        <div className="card-meta">
                                            <PriorityBadge
                                                priority={task.priority}
                                            />
                                            <DueLabel task={task} />
                                            <span className="card-assignee">
                                                {task.assignee_zulip_id !==
                                                    null && (
                                                    <Avatar
                                                        person={people.get(
                                                            task.assignee_zulip_id,
                                                        )}
                                                        size={22}
                                                    />
                                                )}
                                            </span>
                                        </div>
                                    </article>
                                </li>
                            ))}
                            {target?.column_id === column.id &&
                                target.index >= column_tasks.length && (
                                    <li className="card-slot">
                                        <div className="drop-marker" />
                                    </li>
                                )}
                            {column_tasks.length === 0 &&
                                target?.column_id !== column.id && (
                                    <li className="empty-column">
                                        Chưa có việc
                                    </li>
                                )}
                        </ol>
                    </section>
                );
            })}
            <p id="kanban-keyboard-help" className="visually-hidden">
                Enter để mở. Shift và phím mũi tên để chuyển việc sang cột khác
                hoặc đổi thứ tự.
            </p>
        </div>
    );
}
