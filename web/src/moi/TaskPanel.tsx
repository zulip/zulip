import {useEffect, useState} from "react";

import {TaskCard} from "./TaskCard.tsx";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {route_hash} from "./route.ts";
import {FILTER_LABELS} from "./task_labels.ts";
import type {Column, Task, TaskFilter} from "./tasks.ts";
import * as tasks from "./tasks.ts";

// Done tasks shown below the open ones, as in the old web app.
const MAX_DONE_TASKS_SHOWN = 3;

const PANEL_FILTERS = ["mine", "all"] as const satisfies TaskFilter[];

const NOTICES = {
    loading: "loading",
    failed: "load_error",
    "no-board": "tasks_no_board",
} as const;

type Loaded =
    | {kind: "loading"}
    | {kind: "failed"}
    | {kind: "no-board"}
    | {
          kind: "tasks";
          tasks: Task[];
          columns: Map<number, Column[]>;
          board_stream_id: number | undefined;
      };

async function load(stream_id: number | undefined): Promise<Loaded> {
    if (stream_id === undefined) {
        const found = await tasks.get_my_tasks("assigned");
        const board_ids = [...new Set(found.map((task) => task.board_id))];
        const boards = await Promise.all(
            board_ids.map(async (id) => tasks.get_board(id)),
        );
        return {
            kind: "tasks",
            tasks: found,
            columns: new Map(
                boards.map(({board, columns}) => [board.id, columns]),
            ),
            board_stream_id: undefined,
        };
    }
    const board = await tasks.get_channel_board(stream_id);
    if (board === undefined) {
        return {kind: "no-board"};
    }
    const [{columns}, board_tasks] = await Promise.all([
        tasks.get_board(board.id),
        tasks.get_board_tasks(board.id),
    ]);
    return {
        kind: "tasks",
        tasks: board_tasks,
        columns: new Map([[board.id, columns]]),
        board_stream_id: stream_id,
    };
}

// The right sidebar of wide windows, as in the old web app: the tasks
// on the board of the channel being viewed, or the user's own tasks
// elsewhere. Clicking a task opens its details in the main pane.
export function TaskPanel({stream_id}: {stream_id: number | undefined}) {
    const state = useAppState();
    const [filter, setFilter] =
        useState<(typeof PANEL_FILTERS)[number]>("mine");
    const [loaded, setLoaded] = useState<Loaded>({kind: "loading"});
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        let current = true;
        let stop_watching: (() => void) | undefined;
        async function reload(): Promise<void> {
            let next: Loaded;
            try {
                next = await load(stream_id);
            } catch {
                next = {kind: "failed"};
            }
            if (!current) {
                return;
            }
            setLoaded(next);
            setNow(new Date());
            // Others' changes, the bot's included, show up as they
            // happen on a channel's board.
            if (stop_watching === undefined && next.kind === "tasks") {
                const board_id = next.columns.keys().next().value;
                if (stream_id !== undefined && board_id !== undefined) {
                    stop_watching = tasks.watch_board(board_id, () => {
                        void reload();
                    });
                }
            }
        }
        setLoaded({kind: "loading"});
        void reload();
        const stop_saved = tasks.on_task_saved(() => {
            void reload();
        });
        return () => {
            current = false;
            stop_saved();
            stop_watching?.();
        };
    }, [stream_id]);

    let body;
    let open_count: number | undefined;
    if (loaded.kind !== "tasks") {
        body = (
            <p className="moi-task-panel-empty">{t(NOTICES[loaded.kind])}</p>
        );
    } else {
        const sorted = tasks.sort_tasks(
            loaded.tasks.filter(
                (task) =>
                    task.status !== "cancelled" &&
                    (stream_id === undefined ||
                        tasks.matches_filter(task, filter, state.user_id, now)),
            ),
        );
        const open = sorted.filter((task) => !tasks.is_done(task));
        const done = sorted
            .filter((task) => tasks.is_done(task))
            .slice(0, MAX_DONE_TASKS_SHOWN);
        open_count = open.length;
        const shown = [...open, ...done];
        body =
            shown.length === 0 ? (
                <p className="moi-task-panel-empty">
                    {t(
                        stream_id === undefined
                            ? "my_tasks_empty"
                            : filter === "mine"
                              ? "task_panel_mine_empty"
                              : "tasks_empty",
                    )}
                </p>
            ) : (
                <div className="moi-task-panel-list">
                    {shown.map((task) => (
                        <TaskCard
                            key={task.id}
                            task={task}
                            columns={loaded.columns.get(task.board_id) ?? []}
                            now={now}
                            href={route_hash(
                                loaded.board_stream_id === undefined
                                    ? {view: "my-tasks", task_id: task.id}
                                    : {
                                          view: "tasks",
                                          stream_id: loaded.board_stream_id,
                                          task_id: task.id,
                                      },
                            )}
                        />
                    ))}
                </div>
            );
    }
    const list_href = route_hash(
        stream_id === undefined
            ? {view: "my-tasks"}
            : {view: "tasks", stream_id},
    );
    return (
        <aside className="moi-task-panel" aria-label={t("task_panel")}>
            <div className="moi-task-panel-head">
                <h2>
                    {t(stream_id === undefined ? "my_tasks" : "task_panel")}
                </h2>
                {open_count !== undefined && open_count > 0 && (
                    <a href={list_href}>
                        {t("task_panel_open_count", {count: open_count})}
                    </a>
                )}
            </div>
            {stream_id !== undefined && (
                <div
                    className="moi-segmented moi-task-panel-filters"
                    role="group"
                    aria-label={t("task_panel_filter")}
                >
                    {PANEL_FILTERS.map((id) => (
                        <button
                            key={id}
                            type="button"
                            aria-pressed={filter === id}
                            onClick={() => {
                                setFilter(id);
                            }}
                        >
                            {t(FILTER_LABELS[id])}
                        </button>
                    ))}
                </div>
            )}
            {body}
        </aside>
    );
}
