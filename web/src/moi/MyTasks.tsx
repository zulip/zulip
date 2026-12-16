import {useEffect, useState} from "react";

import {ChatHeader} from "./ChatHeader.tsx";
import {CreateTaskDialog, useOpenBoards} from "./CreateTaskDialog.tsx";
import {Icon} from "./Icon.tsx";
import {TaskCard} from "./TaskCard.tsx";
import {channel_name} from "./conversation.ts";
import {useAppState} from "./hooks.ts";
import type {MessageKey} from "./i18n.ts";
import {t} from "./i18n.ts";
import {useIsPhone} from "./phone.ts";
import {route_hash} from "./route.ts";
import {DUE_BUCKET_LABELS} from "./task_labels.ts";
import type {Column, MyTaskList, Task} from "./tasks.ts";
import * as tasks from "./tasks.ts";

type Loaded = {tasks: Task[]; columns: Map<number, Column[]>};

const LIST_LABELS: Record<MyTaskList, MessageKey> = {
    assigned: "my_tasks_assigned",
    watching: "my_tasks_watching",
    done: "tasks_filter_done",
};

const EMPTY_LABELS: Record<MyTaskList, MessageKey> = {
    assigned: "my_tasks_empty",
    watching: "my_tasks_watching_empty",
    done: "my_tasks_done_empty",
};

// Kept while moving between screens, like the boards' view.
let last_segment: "tasks" | "boards" = "tasks";
let last_list: MyTaskList = "assigned";

async function load_list(show: MyTaskList): Promise<Loaded> {
    const found = await tasks.get_my_tasks(show);
    const board_ids = [...new Set(found.map((task) => task.board_id))];
    const boards = await Promise.all(
        board_ids.map(async (id) => tasks.get_board(id)),
    );
    return {
        tasks: found,
        columns: new Map(boards.map(({board, columns}) => [board.id, columns])),
    };
}

function matches_query(task: Task, query: string): boolean {
    return `#${task.number} ${task.title}`
        .toLocaleLowerCase("vi")
        .includes(query.trim().toLocaleLowerCase("vi"));
}

// The "Việc" tab: the user's tasks on every board, grouped by when
// they are due, as "việc của tôi" lists them in chat; or the boards.
export function MyTasks() {
    const state = useAppState();
    const is_phone = useIsPhone();
    const boards = useOpenBoards();
    const [segment, setSegment] = useState(last_segment);
    const [list, setList] = useState<MyTaskList>(last_list);
    const [lists, setLists] = useState<
        Partial<Record<MyTaskList, Loaded | "failed">>
    >({});
    const [searching, setSearching] = useState(false);
    const [query, setQuery] = useState("");
    const [creating, setCreating] = useState(false);
    const now = new Date();

    // The open lists load at once, for their counts.
    useEffect(() => {
        let current = true;
        async function load(show: MyTaskList): Promise<void> {
            let loaded: Loaded | "failed";
            try {
                loaded = await load_list(show);
            } catch {
                loaded = "failed";
            }
            if (current) {
                setLists((previous) => ({...previous, [show]: loaded}));
            }
        }
        function load_all(): void {
            const shown = new Set<MyTaskList>(["assigned", "watching", list]);
            for (const show of shown) {
                void load(show);
            }
        }
        load_all();
        // A task saved here may join or leave the lists.
        const stop = tasks.on_task_saved(() => {
            load_all();
        });
        return () => {
            current = false;
            stop();
        };
    }, [list]);

    const loaded = lists[list];
    const shown =
        loaded === undefined || loaded === "failed"
            ? undefined
            : loaded.tasks.filter((task) => matches_query(task, query));
    const count = (show: MyTaskList): number | undefined => {
        const found = lists[show];
        return found === undefined || found === "failed"
            ? undefined
            : found.tasks.length;
    };
    const card = (task: Task, columns: Map<number, Column[]>) => (
        <TaskCard
            key={task.id}
            task={task}
            columns={columns.get(task.board_id) ?? []}
            now={now}
            href={route_hash({view: "my-tasks", task_id: task.id})}
            channel={channel_name(state, task.home_stream_id)}
        />
    );
    const header_buttons = (
        <>
            {segment === "tasks" && (
                <button
                    type="button"
                    className="moi-iconbtn"
                    aria-label={t("search_tasks")}
                    title={t("search_tasks")}
                    aria-pressed={searching}
                    onClick={() => {
                        setSearching(!searching);
                        setQuery("");
                    }}
                >
                    <Icon name="search" size={20} />
                </button>
            )}
            {boards !== undefined && boards.length > 0 && (
                <button
                    type="button"
                    className="moi-iconbtn moi-my-tasks-new"
                    aria-label={t("task_new")}
                    title={t("task_new")}
                    onClick={() => {
                        setCreating(true);
                    }}
                >
                    <Icon name="plus" size={20} />
                </button>
            )}
        </>
    );

    return (
        <section className="moi-panel moi-my-tasks">
            {is_phone ? (
                <header className="moi-phone-top">
                    <h1>{t("tasks_tab")}</h1>
                    {header_buttons}
                </header>
            ) : (
                <ChatHeader
                    avatar={
                        <span className="moi-av sm moi-av-group">
                            <Icon name="check" size={18} />
                        </span>
                    }
                    title={t("tasks_app")}
                    actions={header_buttons}
                />
            )}
            <div className="moi-my-tasks-tools">
                <div
                    className="moi-segmented moi-my-tasks-segments"
                    role="group"
                >
                    {(["tasks", "boards"] as const).map((id) => (
                        <button
                            key={id}
                            type="button"
                            aria-pressed={segment === id}
                            onClick={() => {
                                last_segment = id;
                                setSegment(id);
                            }}
                        >
                            {t(id === "tasks" ? "my_tasks" : "task_boards")}
                        </button>
                    ))}
                </div>
                {segment === "tasks" && searching && (
                    <input
                        className="moi-phone-filter"
                        type="search"
                        autoFocus
                        value={query}
                        placeholder={t("search_tasks")}
                        aria-label={t("search_tasks")}
                        onChange={(event) => {
                            setQuery(event.target.value);
                        }}
                    />
                )}
                {segment === "tasks" && (
                    <div
                        className="moi-topic-filters"
                        role="group"
                        aria-label={t("my_tasks_lists")}
                    >
                        {tasks.MY_TASK_LISTS.map((id) => (
                            <button
                                key={id}
                                type="button"
                                className="moi-filter"
                                aria-pressed={list === id}
                                onClick={() => {
                                    last_list = id;
                                    setList(id);
                                }}
                            >
                                {t(LIST_LABELS[id])}
                                {id !== "done" && count(id)
                                    ? ` ${count(id)}`
                                    : ""}
                            </button>
                        ))}
                    </div>
                )}
            </div>
            {segment === "boards" && (
                <>
                    {boards === undefined && (
                        <div className="moi-empty">{t("loading")}</div>
                    )}
                    {boards !== undefined && boards.length === 0 && (
                        <div className="moi-empty">
                            {t("task_boards_empty")}
                        </div>
                    )}
                    {boards !== undefined && boards.length > 0 && (
                        <div className="moi-tasks">
                            {boards
                                .map((board) => ({
                                    stream_id: board.stream_id!,
                                    name: channel_name(state, board.stream_id!),
                                }))
                                .toSorted((a, b) =>
                                    a.name.localeCompare(b.name, "vi"),
                                )
                                .map(({stream_id, name}) => (
                                    <a
                                        key={stream_id}
                                        className="moi-board-row"
                                        href={route_hash({
                                            view: "tasks",
                                            stream_id,
                                        })}
                                    >
                                        <Icon name="hash" size={18} />
                                        <span>
                                            {t("task_board_heading", {
                                                channel: name,
                                            })}
                                        </span>
                                        <Icon name="forward" size={18} />
                                    </a>
                                ))}
                        </div>
                    )}
                </>
            )}
            {segment === "tasks" && loaded === undefined && (
                <div className="moi-empty">{t("loading")}</div>
            )}
            {segment === "tasks" && loaded === "failed" && (
                <div className="moi-empty">{t("load_error")}</div>
            )}
            {segment === "tasks" && shown?.length === 0 && (
                <div className="moi-empty">
                    {query.trim() === ""
                        ? t(EMPTY_LABELS[list])
                        : t("tasks_none_match")}
                </div>
            )}
            {segment === "tasks" &&
                loaded !== undefined &&
                loaded !== "failed" &&
                shown !== undefined &&
                shown.length > 0 && (
                    <div className="moi-tasks">
                        {list === "done"
                            ? shown.map((task) => card(task, loaded.columns))
                            : tasks.DUE_BUCKETS.map((bucket) => {
                                  const in_bucket = shown.filter(
                                      (task) =>
                                          tasks.due_bucket(task, now) ===
                                          bucket,
                                  );
                                  if (in_bucket.length === 0) {
                                      return null;
                                  }
                                  return (
                                      <section
                                          key={bucket}
                                          className="moi-task-group"
                                          aria-label={t(
                                              DUE_BUCKET_LABELS[bucket],
                                          )}
                                      >
                                          <h3
                                              className={`moi-task-group-head${bucket === "overdue" ? " late" : ""}`}
                                          >
                                              {t(DUE_BUCKET_LABELS[bucket])} ·{" "}
                                              {in_bucket.length}
                                          </h3>
                                          {tasks
                                              .sort_tasks(in_bucket)
                                              .map((task) =>
                                                  card(task, loaded.columns),
                                              )}
                                      </section>
                                  );
                              })}
                    </div>
                )}
            {creating && boards !== undefined && boards.length > 0 && (
                <CreateTaskDialog
                    boards={boards}
                    on_close={() => {
                        setCreating(false);
                    }}
                />
            )}
        </section>
    );
}
