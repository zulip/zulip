import type {DragEvent, KeyboardEvent, ReactNode} from "react";
import {useRef, useState} from "react";

import {t} from "./i18n.ts";
import type {Column, Task} from "./tasks.ts";
import * as tasks from "./tasks.ts";

type DropTarget = {column_id: number; index: number};

// The board's columns side by side; on phones one column fills the
// screen and the others are a swipe away, with tabs above to jump to one.
export function Kanban({
    columns,
    shown,
    read_only,
    card,
    on_move,
}: {
    columns: Column[];
    shown: Task[];
    read_only: boolean;
    card: (task: Task) => ReactNode;
    on_move: (task: Task, column_id: number, index: number) => void;
}) {
    const [dragged, setDragged] = useState<Task>();
    const [target, setTarget] = useState<DropTarget>();
    const [announcement, setAnnouncement] = useState("");
    const [current_column, setCurrentColumn] = useState(0);
    const board_ref = useRef<HTMLDivElement>(null);

    const by_column = new Map(
        columns.map((column) => [
            column.id,
            tasks.column_tasks(shown, column.id),
        ]),
    );

    function drop_index(column_id: number, event: DragEvent): number {
        let index = 0;
        for (const element of event.currentTarget.querySelectorAll<HTMLElement>(
            ".moi-kanban-card",
        )) {
            if (Number(element.getAttribute("data-task-id")) === dragged?.id) {
                continue;
            }
            const rect = element.getBoundingClientRect();
            if (event.clientY > rect.top + rect.height / 2) {
                index += 1;
            }
        }
        return Math.min(index, (by_column.get(column_id) ?? []).length);
    }

    function focus_card(task_id: number): void {
        // After the move renders the board again.
        requestAnimationFrame(() => {
            board_ref.current
                ?.querySelector<HTMLElement>(
                    `.moi-kanban-card[data-task-id="${CSS.escape(String(task_id))}"] a`,
                )
                ?.focus();
        });
    }

    function scroll_to_column(index: number): void {
        const list = board_ref.current;
        const column = list?.children[index];
        if (list && column instanceof HTMLElement) {
            list.scrollTo({left: column.offsetLeft - list.offsetLeft});
        }
    }

    // Shift and the arrow keys move the focused card between and
    // within columns, as in the Việc app.
    function on_card_key(task: Task, event: KeyboardEvent): void {
        if (read_only || !event.shiftKey) {
            return;
        }
        const column_index = columns.findIndex(
            (column) => column.id === task.column_id,
        );
        const in_column = by_column.get(task.column_id) ?? [];
        const index = in_column.findIndex((t) => t.id === task.id);
        let column = columns[column_index];
        let new_index: number;
        switch (event.key) {
            case "ArrowLeft":
                column = columns[column_index - 1];
                new_index = (by_column.get(column?.id ?? 0) ?? []).length;
                break;
            case "ArrowRight":
                column = columns[column_index + 1];
                new_index = (by_column.get(column?.id ?? 0) ?? []).length;
                break;
            case "ArrowUp":
                new_index = index - 1;
                break;
            case "ArrowDown":
                new_index = index + 1;
                break;
            default:
                return;
        }
        if (
            column === undefined ||
            new_index < 0 ||
            (column.id === task.column_id && new_index >= in_column.length)
        ) {
            return;
        }
        event.preventDefault();
        on_move(task, column.id, new_index);
        setAnnouncement(
            t("task_moved", {
                number: task.number,
                column: column.name,
                position: new_index + 1,
            }),
        );
        focus_card(task.id);
    }

    return (
        <div className="moi-kanban-wrap">
            <div className="moi-kanban-tabs" role="tablist">
                {columns.map((column, index) => (
                    <button
                        key={column.id}
                        type="button"
                        role="tab"
                        aria-selected={index === current_column}
                        onClick={() => {
                            scroll_to_column(index);
                        }}
                    >
                        {column.name} {(by_column.get(column.id) ?? []).length}
                    </button>
                ))}
            </div>
            <p className="moi-visually-hidden" aria-live="polite">
                {announcement}
            </p>
            <div
                ref={board_ref}
                className="moi-kanban"
                aria-describedby="moi-kanban-help"
                onScroll={(event) => {
                    const list = event.currentTarget;
                    const width = list.firstElementChild?.clientWidth ?? 1;
                    setCurrentColumn(Math.round(list.scrollLeft / width));
                }}
            >
                {columns.map((column, index) => {
                    const in_column = by_column.get(column.id) ?? [];
                    const over_limit =
                        column.wip_limit !== null &&
                        in_column.length > column.wip_limit;
                    return (
                        <section
                            key={column.id}
                            className={`moi-kanban-column${index === current_column ? " current" : ""}`}
                            aria-label={column.name}
                        >
                            <header className="moi-kanban-head">
                                <h3>{column.name}</h3>
                                <span
                                    className={`moi-kanban-count${over_limit ? " over" : ""}`}
                                >
                                    {in_column.length}
                                    {column.wip_limit !== null &&
                                        `/${column.wip_limit}`}
                                </span>
                            </header>
                            <ol
                                className="moi-kanban-list"
                                onDragOver={(event) => {
                                    if (dragged === undefined) {
                                        return;
                                    }
                                    event.preventDefault();
                                    setTarget({
                                        column_id: column.id,
                                        index: drop_index(column.id, event),
                                    });
                                }}
                                onDragLeave={(event) => {
                                    if (!(
                                        event.relatedTarget instanceof Node &&
                                        event.currentTarget.contains(
                                            event.relatedTarget,
                                        )
                                    )) {
                                        setTarget(undefined);
                                    }
                                }}
                                onDrop={(event) => {
                                    event.preventDefault();
                                    if (dragged !== undefined) {
                                        on_move(
                                            dragged,
                                            column.id,
                                            drop_index(column.id, event),
                                        );
                                    }
                                    setDragged(undefined);
                                    setTarget(undefined);
                                }}
                            >
                                {in_column.map((task, index) => (
                                    <li
                                        key={task.id}
                                        className="moi-kanban-slot"
                                    >
                                        {target?.column_id === column.id &&
                                            target.index === index && (
                                                <div className="moi-kanban-drop" />
                                            )}
                                        <div
                                            className={`moi-kanban-card${dragged?.id === task.id ? " dragging" : ""}`}
                                            data-task-id={task.id}
                                            draggable={!read_only}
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
                                                setDragged(task);
                                            }}
                                            onDragEnd={() => {
                                                setDragged(undefined);
                                                setTarget(undefined);
                                            }}
                                        >
                                            {card(task)}
                                        </div>
                                    </li>
                                ))}
                                {target?.column_id === column.id &&
                                    target.index >= in_column.length && (
                                        <li className="moi-kanban-slot">
                                            <div className="moi-kanban-drop" />
                                        </li>
                                    )}
                                {in_column.length === 0 &&
                                    target?.column_id !== column.id && (
                                        <li className="moi-kanban-empty">
                                            {t("kanban_column_empty")}
                                        </li>
                                    )}
                            </ol>
                        </section>
                    );
                })}
            </div>
            <div className="moi-kanban-dots" aria-hidden="true">
                {columns.map((column, index) => (
                    <span
                        key={column.id}
                        className={index === current_column ? "current" : ""}
                    />
                ))}
            </div>
            <p id="moi-kanban-help" className="moi-visually-hidden">
                {t("kanban_keyboard_help")}
            </p>
        </div>
    );
}
