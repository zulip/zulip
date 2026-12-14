import {useEffect, useRef, useState} from "react";

import {AddSubscribersButton} from "./AddSubscribersDialog.tsx";
import {initials} from "./Avatar.tsx";
import {ChatHeader} from "./ChatHeader.tsx";
import {CreateTaskDialog} from "./CreateTaskDialog.tsx";
import {Gantt} from "./Gantt.tsx";
import {Icon} from "./Icon.tsx";
import type {IconName} from "./Icon.tsx";
import {Kanban} from "./Kanban.tsx";
import {TaskCard} from "./TaskCard.tsx";
import {channel_name} from "./conversation.ts";
import {useAppState} from "./hooks.ts";
import type {MessageKey} from "./i18n.ts";
import {t} from "./i18n.ts";
import {useIsPhone} from "./phone.ts";
import {route_hash} from "./route.ts";
import {FILTER_LABELS, task_error_message} from "./task_labels.ts";
import type {Board, Column, Task, TaskFilter} from "./tasks.ts";
import * as tasks from "./tasks.ts";

type Loaded =
    | {kind: "loading"}
    | {kind: "failed"}
    | {kind: "no_board"}
    | {kind: "board"; board: Board; columns: Column[]; tasks: Task[]};

const MODES = ["list", "kanban", "gantt"] as const;
type Mode = (typeof MODES)[number];

const MODE_LABELS: Record<Mode, MessageKey> = {
    list: "tasks_mode_list",
    kanban: "tasks_mode_kanban",
    gantt: "tasks_mode_gantt",
};

const MODE_ICONS: Record<Mode, IconName> = {
    list: "bulleted",
    kanban: "kanban",
    gantt: "gantt",
};

// Kept while moving between channels, like the Việc app's view.
let last_mode: Mode = "list";

// The "Việc" tab of a channel: the tasks on the channel's board in
// the Việc app.
export function TasksView({stream_id}: {stream_id: number}) {
    const state = useAppState();
    const [loaded, setLoaded] = useState<Loaded>({kind: "loading"});
    const [filter, setFilter] = useState<TaskFilter>("all");
    const [mode, setMode] = useState<Mode>(last_mode);
    const [creating, setCreating] = useState(false);
    const [error, setError] = useState<string>();
    const channel = channel_name(state, stream_id);
    const now = new Date();
    const is_phone = useIsPhone();

    useEffect(() => {
        let current = true;
        void (async () => {
            try {
                const board = await tasks.get_channel_board(stream_id);
                if (board === undefined) {
                    if (current) {
                        setLoaded({kind: "no_board"});
                    }
                    return;
                }
                const [{columns}, board_tasks] = await Promise.all([
                    tasks.get_board(board.id),
                    tasks.get_board_tasks(board.id),
                ]);
                if (current) {
                    setLoaded({
                        kind: "board",
                        board,
                        columns,
                        tasks: board_tasks,
                    });
                }
            } catch {
                if (current) {
                    setLoaded({kind: "failed"});
                }
            }
        })();
        const stop = tasks.on_task_saved((task) => {
            setLoaded((previous) =>
                previous.kind === "board" && previous.board.id === task.board_id
                    ? {...previous, tasks: tasks.place(previous.tasks, task)}
                    : previous,
            );
        });
        return () => {
            current = false;
            stop();
        };
    }, [stream_id]);

    const board_id = loaded.kind === "board" ? loaded.board.id : undefined;
    const loaded_ref = useRef(loaded);
    loaded_ref.current = loaded;
    // Changes by other people, the bot and other tabs.
    useEffect(() => {
        if (board_id === undefined) {
            return undefined;
        }
        return tasks.watch_board(board_id, (task_id, version) => {
            const current = loaded_ref.current;
            const known =
                current.kind === "board"
                    ? current.tasks.find((task) => task.id === task_id)
                    : undefined;
            if (known !== undefined && known.version >= version) {
                return;
            }
            void (async () => {
                try {
                    await tasks.refresh_task(task_id);
                } catch {
                    // The user can no longer see the task.
                    setLoaded((latest) =>
                        latest.kind === "board"
                            ? {
                                  ...latest,
                                  tasks: latest.tasks.filter(
                                      (task) => task.id !== task_id,
                                  ),
                              }
                            : latest,
                    );
                }
            })();
        });
    }, [board_id]);

    function on_move(task: Task, column_id: number, index: number): void {
        if (loaded.kind !== "board") {
            return;
        }
        const before = loaded.tasks;
        setLoaded({
            ...loaded,
            tasks: tasks.move_locally(before, task, column_id, index),
        });
        setError(undefined);
        void (async () => {
            try {
                await tasks.move_task(task, column_id, index);
            } catch (move_error) {
                setLoaded((previous) =>
                    previous.kind === "board"
                        ? {...previous, tasks: before}
                        : previous,
                );
                setError(task_error_message(move_error, "task_move_failed"));
            }
        })();
    }

    const task_href = (task: Task): string =>
        route_hash({view: "tasks", stream_id, task_id: task.id});

    const counts = new Map<TaskFilter, number>();
    if (loaded.kind === "board") {
        for (const id of tasks.TASK_FILTERS) {
            counts.set(
                id,
                loaded.tasks.filter((task) =>
                    tasks.matches_filter(task, id, state.user_id, now),
                ).length,
            );
        }
    }
    const shown =
        loaded.kind === "board"
            ? loaded.tasks.filter((task) =>
                  tasks.matches_filter(task, filter, state.user_id, now),
              )
            : undefined;

    // Words on computers; on phones, icons as in the phone design.
    const mode_switch = (icons: boolean) => (
        <div
            className="moi-segmented"
            role="group"
            aria-label={t("tasks_mode")}
        >
            {MODES.map((id) => (
                <button
                    key={id}
                    type="button"
                    aria-pressed={mode === id}
                    {...(icons && {
                        "aria-label": t(MODE_LABELS[id]),
                        title: t(MODE_LABELS[id]),
                    })}
                    onClick={() => {
                        last_mode = id;
                        setMode(id);
                    }}
                >
                    {icons ? (
                        <Icon name={MODE_ICONS[id]} size={18} />
                    ) : (
                        t(MODE_LABELS[id])
                    )}
                </button>
            ))}
        </div>
    );

    return (
        <section className="moi-panel moi-board">
            {is_phone ? (
                <ChatHeader
                    title={t("task_board_heading", {channel})}
                    subtitle={
                        loaded.kind === "board" &&
                        t(
                            counts.get("overdue")
                                ? "task_board_summary_overdue"
                                : "task_board_summary",
                            {
                                count: loaded.tasks.filter(
                                    (task) => !tasks.is_done(task),
                                ).length,
                                overdue: counts.get("overdue") ?? 0,
                            },
                        )
                    }
                    actions={loaded.kind === "board" && mode_switch(true)}
                />
            ) : (
                <ChatHeader
                    avatar={
                        <span className="moi-av sm moi-av-group">
                            {initials(channel)}
                        </span>
                    }
                    title={`# ${channel}`}
                    actions={<AddSubscribersButton stream_id={stream_id} />}
                    tabs={{stream_id, active: "tasks"}}
                />
            )}
            {loaded.kind === "board" && (
                <div className="moi-tasks-tools">
                    <div className="moi-topic-filters" role="group">
                        {tasks.TASK_FILTERS.map((id) => (
                            <button
                                key={id}
                                type="button"
                                className="moi-filter"
                                aria-pressed={filter === id}
                                onClick={() => {
                                    setFilter(id);
                                }}
                            >
                                {t(FILTER_LABELS[id])}
                                {id !== "done" && counts.get(id)
                                    ? ` ${counts.get(id)}`
                                    : ""}
                            </button>
                        ))}
                    </div>
                    {!is_phone && mode_switch(false)}
                    {!loaded.board.archived && (
                        <button
                            type="button"
                            className="moi-compose-notice-button primary moi-new-task"
                            onClick={() => {
                                setCreating(true);
                            }}
                        >
                            <Icon name="plus" size={16} />
                            {t("task_new")}
                        </button>
                    )}
                </div>
            )}
            {error !== undefined && (
                <p className="moi-compose-error" role="alert">
                    {error}
                </p>
            )}
            {loaded.kind === "loading" && (
                <div className="moi-empty">{t("loading")}</div>
            )}
            {loaded.kind === "failed" && (
                <div className="moi-empty">{t("load_error")}</div>
            )}
            {loaded.kind === "no_board" && (
                <div className="moi-empty">{t("tasks_no_board")}</div>
            )}
            {loaded.kind === "board" &&
                shown !== undefined &&
                mode === "list" && (
                    <>
                        {shown.length === 0 ? (
                            <div className="moi-empty">
                                {loaded.tasks.length === 0
                                    ? t("tasks_empty")
                                    : t("tasks_none_match")}
                            </div>
                        ) : (
                            <div className="moi-tasks">
                                {tasks.sort_tasks(shown).map((task) => (
                                    <TaskCard
                                        key={task.id}
                                        task={task}
                                        columns={loaded.columns}
                                        now={now}
                                        href={task_href(task)}
                                    />
                                ))}
                            </div>
                        )}
                    </>
                )}
            {loaded.kind === "board" &&
                shown !== undefined &&
                mode === "kanban" && (
                    <Kanban
                        columns={loaded.columns}
                        shown={shown}
                        read_only={loaded.board.archived}
                        on_move={on_move}
                        card={(task) => (
                            <TaskCard
                                task={task}
                                columns={loaded.columns}
                                now={now}
                                href={task_href(task)}
                            />
                        )}
                    />
                )}
            {loaded.kind === "board" &&
                shown !== undefined &&
                mode === "gantt" && (
                    <Gantt
                        columns={loaded.columns}
                        shown={shown}
                        now={now}
                        task_href={task_href}
                    />
                )}
            {creating && loaded.kind === "board" && (
                <CreateTaskDialog
                    boards={[loaded.board]}
                    on_close={() => {
                        setCreating(false);
                    }}
                />
            )}
        </section>
    );
}
