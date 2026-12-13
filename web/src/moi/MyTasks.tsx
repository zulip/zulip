import {useEffect, useState} from "react";

import {ChatHeader} from "./ChatHeader.tsx";
import {Icon} from "./Icon.tsx";
import {TaskCard} from "./TaskCard.tsx";
import {channel_name} from "./conversation.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {route_hash} from "./route.ts";
import {DUE_BUCKET_LABELS} from "./task_labels.ts";
import type {Column, Task} from "./tasks.ts";
import * as tasks from "./tasks.ts";

type Loaded =
    | {kind: "loading"}
    | {kind: "failed"}
    | {kind: "tasks"; tasks: Task[]; columns: Map<number, Column[]>};

// Every open task assigned to the user, grouped by when it is due, as
// "việc của tôi" lists them in chat.
export function MyTasks() {
    const state = useAppState();
    const [loaded, setLoaded] = useState<Loaded>({kind: "loading"});
    const now = new Date();

    useEffect(() => {
        let current = true;
        async function load(): Promise<void> {
            try {
                const my_tasks = await tasks.get_my_tasks();
                const board_ids = [
                    ...new Set(my_tasks.map((task) => task.board_id)),
                ];
                const boards = await Promise.all(
                    board_ids.map(async (id) => tasks.get_board(id)),
                );
                if (current) {
                    setLoaded({
                        kind: "tasks",
                        tasks: my_tasks,
                        columns: new Map(
                            boards.map(({board, columns}) => [
                                board.id,
                                columns,
                            ]),
                        ),
                    });
                }
            } catch {
                if (current) {
                    setLoaded({kind: "failed"});
                }
            }
        }
        void load();
        // A task saved here may join or leave the list.
        const stop = tasks.on_task_saved(() => {
            void load();
        });
        return () => {
            current = false;
            stop();
        };
    }, []);

    return (
        <section className="moi-panel">
            <ChatHeader
                avatar={
                    <span className="moi-av sm moi-av-group">
                        <Icon name="check" size={18} />
                    </span>
                }
                title={t("my_tasks")}
            />
            {loaded.kind === "loading" && (
                <div className="moi-empty">{t("loading")}</div>
            )}
            {loaded.kind === "failed" && (
                <div className="moi-empty">{t("load_error")}</div>
            )}
            {loaded.kind === "tasks" && loaded.tasks.length === 0 && (
                <div className="moi-empty">{t("my_tasks_empty")}</div>
            )}
            {loaded.kind === "tasks" && loaded.tasks.length > 0 && (
                <div className="moi-tasks">
                    {tasks.DUE_BUCKETS.map((bucket) => {
                        const in_bucket = loaded.tasks.filter(
                            (task) => tasks.due_bucket(task, now) === bucket,
                        );
                        if (in_bucket.length === 0) {
                            return null;
                        }
                        return (
                            <section
                                key={bucket}
                                className="moi-task-group"
                                aria-label={t(DUE_BUCKET_LABELS[bucket])}
                            >
                                <h3
                                    className={`moi-task-group-head${bucket === "overdue" ? " late" : ""}`}
                                >
                                    {t(DUE_BUCKET_LABELS[bucket])} ·{" "}
                                    {in_bucket.length}
                                </h3>
                                {tasks.sort_tasks(in_bucket).map((task) => (
                                    <TaskCard
                                        key={task.id}
                                        task={task}
                                        columns={
                                            loaded.columns.get(task.board_id) ??
                                            []
                                        }
                                        now={now}
                                        href={route_hash({
                                            view: "my-tasks",
                                            task_id: task.id,
                                        })}
                                        channel={channel_name(
                                            state,
                                            task.home_stream_id,
                                        )}
                                    />
                                ))}
                            </section>
                        );
                    })}
                </div>
            )}
        </section>
    );
}
