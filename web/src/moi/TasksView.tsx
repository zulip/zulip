import {useEffect, useState} from "react";

import {AddSubscribersButton} from "./AddSubscribersDialog.tsx";
import {Avatar, initials} from "./Avatar.tsx";
import {ChatHeader} from "./ChatHeader.tsx";
import {channel_name} from "./conversation.ts";
import {useAppState} from "./hooks.ts";
import type {MessageKey} from "./i18n.ts";
import {t} from "./i18n.ts";
import type {Column, Recurrence, Task, TaskFilter, TaskStage} from "./tasks.ts";
import * as tasks from "./tasks.ts";

const FILTER_LABELS: Record<TaskFilter, MessageKey> = {
    all: "tasks_filter_all",
    mine: "tasks_filter_mine",
    overdue: "tasks_filter_overdue",
    done: "tasks_filter_done",
};

const STAGE_LABELS: Record<TaskStage, MessageKey> = {
    todo: "task_stage_todo",
    doing: "task_stage_doing",
    done: "task_stage_done",
};

const RECURRENCE_LABELS: Record<Recurrence, MessageKey> = {
    daily: "task_repeats_daily",
    weekly: "task_repeats_weekly",
    monthly: "task_repeats_monthly",
};

type Loaded =
    | {kind: "loading"}
    | {kind: "failed"}
    | {kind: "no_board"}
    | {kind: "board"; columns: Column[]; tasks: Task[]};

function TaskCard({
    task,
    columns,
    now,
}: {
    task: Task;
    columns: Column[];
    now: Date;
}) {
    const state = useAppState();
    const stage = tasks.task_stage(task, columns);
    const column = columns.find((column) => column.id === task.column_id);
    const assignee =
        task.assignee_zulip_id === null
            ? undefined
            : state.users.get(task.assignee_zulip_id);
    const overdue = tasks.is_overdue(task, now);
    return (
        <div className={`moi-task-card${stage === "done" ? " done" : ""}`}>
            <div className="moi-task-title">
                <span className="moi-task-code">#{task.number}</span>
                {task.title}
            </div>
            {assignee === undefined ? (
                <span className="moi-task-unassigned">
                    {t("task_unassigned")}
                </span>
            ) : (
                <span title={assignee.full_name}>
                    <Avatar
                        user_id={assignee.user_id}
                        name={assignee.full_name}
                        url={assignee.avatar_url}
                        size="xs"
                    />
                </span>
            )}
            <div className="moi-task-meta">
                <span className={`moi-task-chip ${stage}`}>
                    {column?.name ?? t(STAGE_LABELS[stage])}
                </span>
                {task.due_at !== null && (
                    <span className={overdue ? "moi-task-late" : undefined}>
                        {overdue
                            ? t("task_overdue_since", {
                                  due: tasks.format_due(task.due_at, now),
                              })
                            : tasks.format_due(task.due_at, now)}
                    </span>
                )}
                {task.recurrence_rule !== null && (
                    <span>{t(RECURRENCE_LABELS[task.recurrence_rule])}</span>
                )}
            </div>
        </div>
    );
}

// The "Việc" tab of a channel: the tasks on the channel's board in
// the Việc app.
export function TasksView({stream_id}: {stream_id: number}) {
    const state = useAppState();
    const [loaded, setLoaded] = useState<Loaded>({kind: "loading"});
    const [filter, setFilter] = useState<TaskFilter>("all");
    const channel = channel_name(state, stream_id);
    const now = new Date();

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
                const [columns, board_tasks] = await Promise.all([
                    tasks.get_columns(board.id),
                    tasks.get_board_tasks(board.id),
                ]);
                if (current) {
                    setLoaded({kind: "board", columns, tasks: board_tasks});
                }
            } catch {
                if (current) {
                    setLoaded({kind: "failed"});
                }
            }
        })();
        return () => {
            current = false;
        };
    }, [stream_id]);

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
            ? tasks.sort_tasks(
                  loaded.tasks.filter((task) =>
                      tasks.matches_filter(task, filter, state.user_id, now),
                  ),
              )
            : undefined;

    return (
        <section className="moi-panel">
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
            {loaded.kind === "board" && (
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
            {shown?.length === 0 && (
                <div className="moi-empty">
                    {loaded.kind === "board" && loaded.tasks.length === 0
                        ? t("tasks_empty")
                        : t("tasks_none_match")}
                </div>
            )}
            {loaded.kind === "board" &&
                shown !== undefined &&
                shown.length > 0 && (
                    <div className="moi-tasks">
                        {shown.map((task) => (
                            <TaskCard
                                key={task.id}
                                task={task}
                                columns={loaded.columns}
                                now={now}
                            />
                        ))}
                    </div>
                )}
        </section>
    );
}
