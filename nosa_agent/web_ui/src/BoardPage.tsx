import {useEffect, useState} from "react";

import type {Board, Column, Me, Person, Priority, Task} from "./api";
import {
    ApiError,
    PRIORITIES,
    create_task,
    get_board,
    get_board_members,
    get_board_tasks,
    get_task,
    move_task,
    watch_board,
} from "./api";
import {from_input_value, PRIORITY_LABELS} from "./format";
import {Kanban} from "./Kanban";
import type {Filters, Route} from "./route";
import {EMPTY_FILTERS, filters_active, matches} from "./route";
import {TaskDetail} from "./TaskDetail";
import {TaskList} from "./TaskList";

type Props = {
    me: Me;
    route: Route & {board_id: number};
    people: Map<number, Person>;
    navigate: (route: Route) => void;
};

/** Puts `task` where the server says it is, renumbering the column it joined. */
function place(tasks: Task[], task: Task): Task[] {
    const with_task = tasks.some((t) => t.id === task.id)
        ? tasks
        : [...tasks, task];
    // The server renumbers the column's other cards without a new version,
    // so do the same here; a task's position is its index among them.
    return move_locally(with_task, task, task.column_id, task.position).map(
        (t) => (t.id === task.id ? task : t),
    );
}

function sort_cards(tasks: Task[], columns: Column[]): Task[] {
    const order = new Map(columns.map((column, index) => [column.id, index]));
    return [...tasks].sort(
        (a, b) =>
            (order.get(a.column_id) ?? 0) - (order.get(b.column_id) ?? 0) ||
            a.position - b.position ||
            a.id - b.id,
    );
}

/** The board as the server will store a move: `index` counts the column's other cards. */
function move_locally(
    tasks: Task[],
    task: Task,
    column_id: number,
    index: number,
): Task[] {
    const others = tasks.filter(
        (t) => t.column_id === column_id && t.id !== task.id,
    );
    others.splice(Math.min(index, others.length), 0, {...task, column_id});
    const positions = new Map(others.map((t, position) => [t.id, position]));
    return tasks.map((t) =>
        positions.has(t.id)
            ? {...t, column_id, position: positions.get(t.id)!}
            : t,
    );
}

export function BoardPage({me, route, people, navigate}: Props) {
    const board_id = route.board_id;
    const [board, set_board] = useState<Board | null>(null);
    const [columns, set_columns] = useState<Column[]>([]);
    const [tasks, set_tasks] = useState<Task[]>([]);
    const [members, set_members] = useState<number[]>([]);
    const [error, set_error] = useState("");
    const [toast, set_toast] = useState("");
    const [revisions, set_revisions] = useState<Map<number, number>>(new Map());
    const [comment_revisions, set_comment_revisions] = useState<
        Map<number, number>
    >(new Map());
    const [creating, set_creating] = useState(false);

    async function refresh_task(task_id: number): Promise<void> {
        try {
            const fresh = await get_task(task_id);
            set_tasks((current) =>
                fresh.board_id === board_id
                    ? place(current, fresh)
                    : current.filter((t) => t.id !== task_id),
            );
        } catch (error) {
            if (error instanceof ApiError && error.status === 404) {
                set_tasks((current) => current.filter((t) => t.id !== task_id));
            }
        }
    }

    useEffect(() => {
        let cancelled = false;
        set_board(null);
        set_error("");
        Promise.all([
            get_board(board_id),
            get_board_tasks(board_id),
            get_board_members(board_id),
        ]).then(
            ([detail, board_tasks, board_members]) => {
                if (cancelled) return;
                set_board(detail.board);
                set_columns(detail.columns);
                set_tasks(board_tasks);
                set_members(board_members);
            },
            (error: unknown) => {
                if (!cancelled) {
                    set_error(
                        error instanceof ApiError
                            ? error.msg_vi()
                            : "Không tải được bảng.",
                    );
                }
            },
        );
        // Realtime changes from other people, the bot, and other tabs (E2-T04).
        const stop = watch_board(
            board_id,
            (event) => {
                set_tasks((current) => {
                    const known = current.find((t) => t.id === event.task_id);
                    if (known === undefined || known.version < event.version) {
                        void refresh_task(event.task_id);
                        set_revisions((previous) =>
                            new Map(previous).set(event.task_id, event.version),
                        );
                    }
                    return current;
                });
            },
            (event) => {
                set_comment_revisions((previous) =>
                    new Map(previous).set(
                        event.task_id,
                        (previous.get(event.task_id) ?? 0) + 1,
                    ),
                );
            },
        );
        return () => {
            cancelled = true;
            stop();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [board_id]);

    function set_filters(filters: Filters): void {
        navigate({...route, filters});
    }

    function open(task: Task): void {
        navigate({...route, task_id: task.id});
    }

    function on_move(task: Task, column_id: number, index: number): void {
        const before = tasks;
        set_tasks(move_locally(tasks, task, column_id, index));
        move_task(task, column_id, index).then(
            (saved) => {
                set_tasks((current) => place(current, saved));
            },
            (error: unknown) => {
                set_tasks(before);
                set_toast(
                    error instanceof ApiError
                        ? error.msg_vi()
                        : "Không chuyển được việc.",
                );
                void refresh_task(task.id);
            },
        );
    }

    if (error) {
        return <p className="page-error">{error}</p>;
    }
    if (board === null) {
        return <p className="loading">Đang tải bảng…</p>;
    }

    const shown = sort_cards(
        tasks.filter((task) => matches(task, route.filters, me.user_id)),
        columns,
    );
    const filters = route.filters;
    const member_people = members
        .map((id) => people.get(id))
        .filter((person): person is Person => person !== undefined)
        .sort((a, b) => a.full_name.localeCompare(b.full_name, "vi"));

    return (
        <div
            className={`board-page${route.task_id !== null ? " with-detail" : ""}`}
        >
            <div className="board-main">
                <header className="board-header">
                    <h1>
                        <span className="board-hash" aria-hidden="true">
                            #
                        </span>
                        {board.name}
                        {board.archived && (
                            <span className="archived-tag">Đã lưu trữ</span>
                        )}
                    </h1>
                    <div
                        className="view-switch"
                        role="group"
                        aria-label="Chế độ xem"
                    >
                        {(["kanban", "list"] as const).map((view) => (
                            <button
                                key={view}
                                type="button"
                                aria-pressed={route.view === view}
                                onClick={() => {
                                    navigate({...route, view});
                                }}
                            >
                                {view === "kanban" ? "Kanban" : "Danh sách"}
                            </button>
                        ))}
                    </div>
                    {!board.archived && (
                        <button
                            type="button"
                            className="primary new-task-button"
                            onClick={() => {
                                set_creating(true);
                            }}
                        >
                            + Việc mới
                        </button>
                    )}
                </header>

                <div className="filters" role="search">
                    <input
                        type="search"
                        className="filter-search"
                        placeholder="Tìm việc (gõ không dấu cũng được)"
                        aria-label="Tìm việc"
                        value={filters.q}
                        onChange={(event) => {
                            set_filters({...filters, q: event.target.value});
                        }}
                    />
                    <select
                        aria-label="Lọc theo người phụ trách"
                        value={filters.assignee}
                        onChange={(event) => {
                            set_filters({
                                ...filters,
                                assignee: event.target.value,
                            });
                        }}
                    >
                        <option value="">Mọi người</option>
                        <option value="me">Việc của tôi</option>
                        <option value="none">Chưa giao</option>
                        {member_people.map((person) => (
                            <option key={person.user_id} value={person.user_id}>
                                {person.full_name}
                            </option>
                        ))}
                    </select>
                    <select
                        aria-label="Lọc theo trạng thái"
                        value={filters.status}
                        onChange={(event) => {
                            set_filters({
                                ...filters,
                                status: event.target.value,
                            });
                        }}
                    >
                        <option value="">Mọi trạng thái</option>
                        {columns.map((column) => (
                            <option key={column.id} value={column.id}>
                                {column.name}
                            </option>
                        ))}
                    </select>
                    <select
                        aria-label="Lọc theo ưu tiên"
                        value={filters.priority}
                        onChange={(event) => {
                            set_filters({
                                ...filters,
                                priority: event.target.value as Priority | "",
                            });
                        }}
                    >
                        <option value="">Mọi mức ưu tiên</option>
                        {PRIORITIES.map((priority) => (
                            <option key={priority} value={priority}>
                                {PRIORITY_LABELS[priority]}
                            </option>
                        ))}
                    </select>
                    <select
                        aria-label="Lọc theo hạn"
                        value={filters.due}
                        onChange={(event) => {
                            set_filters({
                                ...filters,
                                due: event.target.value as Filters["due"],
                            });
                        }}
                    >
                        <option value="">Mọi hạn</option>
                        <option value="overdue">Quá hạn</option>
                        <option value="this_week">Đến hết tuần này</option>
                        <option value="none">Không có hạn</option>
                    </select>
                    {filters_active(filters) && (
                        <button
                            type="button"
                            className="link-button"
                            onClick={() => {
                                set_filters(EMPTY_FILTERS);
                            }}
                        >
                            Bỏ lọc ({shown.length}/{tasks.length})
                        </button>
                    )}
                </div>

                {creating && (
                    <NewTaskForm
                        board_id={board_id}
                        me={me}
                        members={member_people}
                        on_cancel={() => {
                            set_creating(false);
                        }}
                        on_created={(task) => {
                            set_creating(false);
                            set_tasks((current) => place(current, task));
                        }}
                    />
                )}

                {route.view === "kanban" ? (
                    <Kanban
                        columns={
                            filters.status === ""
                                ? columns
                                : columns.filter(
                                      (column) =>
                                          column.id === Number(filters.status),
                                  )
                        }
                        tasks={shown}
                        people={people}
                        read_only={board.archived}
                        on_open={open}
                        on_move={on_move}
                    />
                ) : (
                    <TaskList
                        columns={columns}
                        tasks={shown}
                        people={people}
                        on_open={open}
                    />
                )}
            </div>

            {route.task_id !== null && (
                <TaskDetail
                    me={me}
                    task_id={route.task_id}
                    board={board}
                    columns={columns}
                    members={members}
                    people={people}
                    revision={revisions.get(route.task_id) ?? 0}
                    comment_revision={comment_revisions.get(route.task_id) ?? 0}
                    on_close={() => {
                        navigate({...route, task_id: null});
                    }}
                    on_saved={(task) => {
                        set_tasks((current) =>
                            task.board_id === board_id
                                ? place(current, task)
                                : current,
                        );
                    }}
                />
            )}

            {toast && (
                <div className="toast" role="alert">
                    {toast}
                    <button
                        type="button"
                        aria-label="Đóng"
                        onClick={() => {
                            set_toast("");
                        }}
                    >
                        ×
                    </button>
                </div>
            )}
        </div>
    );
}

type NewTaskProps = {
    board_id: number;
    me: Me;
    members: Person[];
    on_cancel: () => void;
    on_created: (task: Task) => void;
};

function NewTaskForm({
    board_id,
    me,
    members,
    on_cancel,
    on_created,
}: NewTaskProps) {
    const [title, set_title] = useState("");
    const [assignee, set_assignee] = useState(String(me.user_id));
    const [priority, set_priority] = useState<Priority>("medium");
    const [start, set_start] = useState("");
    const [due, set_due] = useState("");
    const [error, set_error] = useState("");
    const [saving, set_saving] = useState(false);
    const dates_invalid = start !== "" && due !== "" && start > due;

    return (
        <form
            className="new-task"
            onSubmit={(event) => {
                event.preventDefault();
                if (title.trim() === "") {
                    set_error("Hãy nhập tiêu đề việc.");
                    return;
                }
                if (dates_invalid) {
                    return;
                }
                set_saving(true);
                create_task(board_id, {
                    title: title.trim(),
                    assignee_zulip_id:
                        assignee === "" ? null : Number(assignee),
                    priority,
                    start_at: from_input_value(start),
                    due_at: from_input_value(due),
                }).then(on_created, (error: unknown) => {
                    set_saving(false);
                    set_error(
                        error instanceof ApiError
                            ? error.msg_vi()
                            : "Không tạo được việc.",
                    );
                });
            }}
        >
            <label className="visually-hidden" htmlFor="new-task-title">
                Tiêu đề
            </label>
            <input
                id="new-task-title"
                className="new-task-title"
                placeholder="Cần làm gì?"
                autoFocus
                value={title}
                onChange={(event) => {
                    set_title(event.target.value);
                }}
                onKeyDown={(event) => {
                    if (event.key === "Escape") on_cancel();
                }}
            />
            <div className="new-task-row">
                <label>
                    Phụ trách
                    <select
                        value={assignee}
                        onChange={(event) => {
                            set_assignee(event.target.value);
                        }}
                    >
                        <option value="">Chưa giao</option>
                        {members.map((person) => (
                            <option key={person.user_id} value={person.user_id}>
                                {person.full_name}
                            </option>
                        ))}
                    </select>
                </label>
                <label>
                    Ưu tiên
                    <select
                        value={priority}
                        onChange={(event) => {
                            set_priority(event.target.value as Priority);
                        }}
                    >
                        {PRIORITIES.map((p) => (
                            <option key={p} value={p}>
                                {PRIORITY_LABELS[p]}
                            </option>
                        ))}
                    </select>
                </label>
                <label>
                    Bắt đầu
                    <input
                        type="datetime-local"
                        value={start}
                        aria-invalid={dates_invalid}
                        onChange={(event) => {
                            set_start(event.target.value);
                        }}
                    />
                </label>
                <label>
                    Hạn
                    <input
                        type="datetime-local"
                        value={due}
                        aria-invalid={dates_invalid}
                        aria-describedby={
                            dates_invalid ? "new-task-dates-error" : undefined
                        }
                        onChange={(event) => {
                            set_due(event.target.value);
                        }}
                    />
                </label>
            </div>
            {dates_invalid && (
                <p
                    id="new-task-dates-error"
                    className="field-error"
                    role="alert"
                >
                    Ngày bắt đầu phải trước hạn.
                </p>
            )}
            {error && (
                <p className="field-error" role="alert">
                    {error}
                </p>
            )}
            <div className="actions">
                <button
                    type="submit"
                    className="primary"
                    disabled={saving || dates_invalid}
                >
                    Tạo việc
                </button>
                <button type="button" onClick={on_cancel}>
                    Hủy
                </button>
            </div>
        </form>
    );
}
