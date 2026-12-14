import type {ReactNode} from "react";
import {useEffect, useRef, useState} from "react";

import {Avatar} from "./Avatar.tsx";
import {useBoardMembers} from "./CreateTaskDialog.tsx";
import {Icon} from "./Icon.tsx";
import {MessageView} from "./MessageView.tsx";
import {channel_name} from "./conversation.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {route_hash} from "./route.ts";
import {can_complete, describe_group, group_history} from "./task_history.ts";
import {
    PRIORITY_LABELS,
    RECURRENCE_LABELS,
    REMINDER_LABELS,
    task_error_message,
} from "./task_labels.ts";
import type {
    Board,
    Column,
    HistoryEntry,
    Reminder,
    Task,
    TaskChanges,
} from "./tasks.ts";
import * as tasks from "./tasks.ts";

type Loaded =
    | {kind: "loading"}
    | {kind: "missing"}
    | {kind: "failed"}
    | {kind: "task"; task: Task; board: Board; columns: Column[]};

type Field =
    | "column"
    | "assignee"
    | "watchers"
    | "priority"
    | "start"
    | "due"
    | "recurrence"
    | "description";

type Extras = {
    history: HistoryEntry[];
    watchers: number[];
    reminders: Reminder[];
};

function reminder_status(reminder: Reminder, now: Date): string {
    if (reminder.sent_at !== null) {
        return t("task_reminder_sent", {
            time: tasks.format_due(reminder.sent_at, now),
        });
    }
    if (new Date(reminder.send_at) > now) {
        return t("task_reminder_planned", {
            time: tasks.format_due(reminder.send_at, now),
        });
    }
    return t("task_reminder_sending");
}

// A task's details beside its list, where its fields can be changed;
// its topic, where people discuss it, opens in a second tab.
export function TaskDetail({
    task_id,
    close_href,
}: {
    task_id: number;
    close_href: string;
}) {
    const state = useAppState();
    const [loaded, setLoaded] = useState<Loaded>({kind: "loading"});
    const [notice, setNotice] = useState<string>();
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [start, setStart] = useState("");
    const [due, setDue] = useState("");
    const [extras, setExtras] = useState<Extras>({
        history: [],
        watchers: [],
        reminders: [],
    });
    const [tab, setTab] = useState<"comments" | "history">("comments");
    // The field shown as its control; the others show as text.
    const [editing, setEditing] = useState<Field>();
    const version = useRef(0);
    const board_id = loaded.kind === "task" ? loaded.board.id : undefined;
    const members = useBoardMembers(board_id);

    function show(task: Task): void {
        version.current = task.version;
        setTitle(task.title);
        setDescription(task.description);
        setStart(tasks.to_input_value(task.start_at));
        setDue(tasks.to_input_value(task.due_at));
    }

    async function load_extras(): Promise<void> {
        const [history, watchers, reminders] = await Promise.all([
            tasks.get_history(task_id),
            tasks.get_watchers(task_id),
            tasks.get_reminders(task_id),
        ]);
        setExtras({history, watchers, reminders});
    }

    async function load(): Promise<void> {
        try {
            const task = await tasks.get_task(task_id);
            const {board, columns} = await tasks.get_board(task.board_id);
            show(task);
            setLoaded({kind: "task", task, board, columns});
            await load_extras();
        } catch (error) {
            setLoaded({
                kind:
                    tasks.error_code(error) === "NOT_FOUND"
                        ? "missing"
                        : "failed",
            });
        }
    }

    useEffect(() => {
        setLoaded({kind: "loading"});
        setNotice(undefined);
        void load();
        // A change by someone else, which the board's events announce.
        return tasks.on_task_saved((task) => {
            if (task.id !== task_id || task.version <= version.current) {
                return;
            }
            show(task);
            setLoaded((previous) =>
                previous.kind === "task" ? {...previous, task} : previous,
            );
            void load_extras();
        });
    }, [task_id]);

    useEffect(() => {
        if (board_id === undefined) {
            return undefined;
        }
        return tasks.watch_board(board_id, (changed_id, changed_version) => {
            if (changed_id === task_id && changed_version > version.current) {
                void tasks.refresh_task(task_id);
            }
        });
    }, [board_id, task_id]);

    useEffect(() => {
        function on_key(event: KeyboardEvent): void {
            if (event.key === "Escape" && !event.defaultPrevented) {
                window.location.hash = close_href;
            }
        }
        window.addEventListener("keydown", on_key);
        return () => {
            window.removeEventListener("keydown", on_key);
        };
    }, [close_href]);

    const head = (label: string) => (
        <div className="moi-thread-head">
            <a
                className="moi-iconbtn moi-task-back"
                href={close_href}
                aria-label={t("close")}
            >
                <Icon name="back" />
            </a>
            <Icon name="check" />
            <h2>{label}</h2>
            <a
                className="moi-iconbtn"
                href={close_href}
                aria-label={t("close")}
            >
                <Icon name="x" />
            </a>
        </div>
    );

    if (loaded.kind !== "task") {
        return (
            <div className="moi-task-detail">
                {head(t("task_details"))}
                <div className="moi-empty">
                    {loaded.kind === "loading" && t("loading")}
                    {loaded.kind === "missing" && t("task_error_not_found")}
                    {loaded.kind === "failed" && t("load_error")}
                </div>
            </div>
        );
    }

    const {task, board, columns} = loaded;
    const read_only = board.archived;
    const dates_invalid = start !== "" && due !== "" && start > due;
    const assignee_ids = [
        ...new Set([
            ...members,
            ...(task.assignee_zulip_id === null
                ? []
                : [task.assignee_zulip_id]),
        ]),
    ];
    const assignee =
        task.assignee_zulip_id === null
            ? undefined
            : state.users.get(task.assignee_zulip_id);
    const overdue = tasks.is_overdue(task, new Date());

    async function save(
        action: (current: Task) => Promise<Task>,
    ): Promise<void> {
        try {
            const saved = await action(task);
            setNotice(undefined);
            show(saved);
            setLoaded({kind: "task", task: saved, board, columns});
            setExtras({...extras, history: await tasks.get_history(task.id)});
        } catch (error) {
            if (tasks.error_code(error) === "VERSION_CONFLICT") {
                // Never overwrite someone else's change.
                await load();
                setNotice(t("task_reloaded_after_conflict"));
            } else {
                show(task);
                setNotice(task_error_message(error, "task_save_failed"));
            }
        }
    }

    function change(changes: TaskChanges): void {
        void save(async (current) => tasks.update_task(current, changes));
    }

    async function watch(user_id: number, watching: boolean): Promise<void> {
        try {
            const watchers = await tasks.set_watching(
                task_id,
                user_id,
                watching,
            );
            setExtras({...extras, watchers});
            setNotice(undefined);
        } catch (error) {
            setNotice(task_error_message(error, "task_save_failed"));
        }
    }

    const user_name = (user_id: number): string | undefined =>
        state.users.get(user_id)?.full_name;
    const by_name = (a: number, b: number): number =>
        (user_name(a) ?? "").localeCompare(user_name(b) ?? "", "vi");
    // The assignee hears about the task anyway.
    const watcher_options = members
        .filter(
            (id) =>
                !extras.watchers.includes(id) && id !== task.assignee_zulip_id,
        )
        .toSorted(by_name);
    const watching = extras.watchers.includes(state.user_id);
    const may_complete = can_complete(task, state);
    const now = new Date();
    const column = columns.find((c) => c.id === task.column_id);

    function stop_editing(): void {
        setEditing(undefined);
    }

    // A field's value as text, which turns into its control when clicked.
    const field_text = (field: Field, label: string, value: ReactNode) => (
        <button
            type="button"
            className="moi-task-field-text"
            disabled={read_only}
            aria-label={t("task_edit_field", {field: label})}
            onClick={() => {
                setEditing(field);
            }}
        >
            {value}
        </button>
    );

    return (
        <div className="moi-task-detail">
            {head(
                t("task_detail_heading", {
                    channel: channel_name(state, task.home_stream_id),
                    number: task.number,
                }),
            )}
            <div className="moi-task-detail-body">
                {notice !== undefined && (
                    <p className="moi-dialog-error" role="alert">
                        {notice}
                    </p>
                )}
                {read_only && (
                    <p className="moi-dialog-text">
                        {t("task_error_read_only")}
                    </p>
                )}
                <textarea
                    className="moi-task-detail-title"
                    aria-label={t("task_title")}
                    rows={2}
                    value={title}
                    disabled={read_only}
                    onChange={(event) => {
                        setTitle(event.target.value);
                    }}
                    onKeyDown={(event) => {
                        if (event.key === "Enter") {
                            event.preventDefault();
                            event.currentTarget.blur();
                        }
                    }}
                    onBlur={() => {
                        if (
                            title.trim() !== "" &&
                            title.trim() !== task.title
                        ) {
                            change({title: title.trim()});
                        } else {
                            setTitle(task.title);
                        }
                    }}
                />
                <div className="moi-task-detail-actions">
                    {!read_only && tasks.is_done(task) && (
                        <span className="moi-task-chip done">
                            <Icon name="check" size={16} />
                            {t("task_stage_done")}
                        </span>
                    )}
                    {!read_only && may_complete && (
                        <button
                            type="button"
                            className={`moi-compose-notice-button${tasks.is_done(task) ? "" : " primary"}`}
                            onClick={() => {
                                void save(
                                    tasks.is_done(task)
                                        ? tasks.reopen_task
                                        : tasks.complete_task,
                                );
                            }}
                        >
                            {tasks.is_done(task) ? (
                                t("task_reopen")
                            ) : (
                                <>
                                    <Icon name="check" size={16} />
                                    {t("task_complete")}
                                </>
                            )}
                        </button>
                    )}
                    <a
                        className="moi-compose-notice-button"
                        href={route_hash({
                            view: "channel",
                            stream_id: task.home_stream_id,
                            topic: task.topic_name,
                        })}
                    >
                        <Icon name="chat" size={18} />
                        {t("task_discuss")}
                    </a>
                </div>
                <dl className="moi-task-fields">
                    <dt>{t("task_column")}</dt>
                    <dd>
                        {editing === "column" ? (
                            <select
                                aria-label={t("task_column")}
                                autoFocus
                                value={task.column_id}
                                onBlur={stop_editing}
                                onChange={(event) => {
                                    const column_id = Number(
                                        event.target.value,
                                    );
                                    setEditing(undefined);
                                    // To the end of the column, as in the Việc app.
                                    void save(async (current) =>
                                        tasks.move_task(
                                            current,
                                            column_id,
                                            1e9,
                                        ),
                                    );
                                }}
                            >
                                {columns.map((column) => (
                                    <option key={column.id} value={column.id}>
                                        {column.name}
                                    </option>
                                ))}
                            </select>
                        ) : (
                            field_text(
                                "column",
                                t("task_column"),
                                <span
                                    className={`moi-task-chip ${tasks.task_stage(task, columns)}`}
                                >
                                    {column?.name}
                                </span>,
                            )
                        )}
                    </dd>
                    <dt>{t("task_assignee")}</dt>
                    <dd>
                        {editing === "assignee" ? (
                            <select
                                aria-label={t("task_assignee")}
                                autoFocus
                                value={task.assignee_zulip_id ?? ""}
                                onBlur={stop_editing}
                                onChange={(event) => {
                                    const value = event.target.value;
                                    setEditing(undefined);
                                    void save(async (current) =>
                                        tasks.assign_task(
                                            current,
                                            value === "" ? null : Number(value),
                                        ),
                                    );
                                }}
                            >
                                <option value="">{t("task_unassigned")}</option>
                                {assignee_ids.map((id) => (
                                    <option key={id} value={id}>
                                        {state.users.get(id)?.full_name ?? id}
                                    </option>
                                ))}
                            </select>
                        ) : (
                            field_text(
                                "assignee",
                                t("task_assignee"),
                                assignee === undefined ? (
                                    <span className="moi-task-unset">
                                        {t("task_unassigned")}
                                    </span>
                                ) : (
                                    <>
                                        <Avatar
                                            user_id={assignee.user_id}
                                            name={assignee.full_name}
                                            url={assignee.avatar_url}
                                            size="xs"
                                        />
                                        {assignee.full_name}
                                    </>
                                ),
                            )
                        )}
                    </dd>
                    <dt>{t("task_priority")}</dt>
                    <dd>
                        {editing === "priority" ? (
                            <select
                                aria-label={t("task_priority")}
                                autoFocus
                                value={task.priority}
                                onBlur={stop_editing}
                                onChange={(event) => {
                                    const priority = tasks.PRIORITIES.find(
                                        (id) => id === event.target.value,
                                    );
                                    setEditing(undefined);
                                    if (priority !== undefined) {
                                        change({priority});
                                    }
                                }}
                            >
                                {tasks.PRIORITIES.map((id) => (
                                    <option key={id} value={id}>
                                        {t(PRIORITY_LABELS[id])}
                                    </option>
                                ))}
                            </select>
                        ) : (
                            field_text(
                                "priority",
                                t("task_priority"),
                                <span
                                    className={
                                        task.priority === "urgent" ||
                                        task.priority === "high"
                                            ? "moi-task-priority"
                                            : undefined
                                    }
                                >
                                    {t(PRIORITY_LABELS[task.priority])}
                                </span>,
                            )
                        )}
                    </dd>
                    <dt>{t("task_start")}</dt>
                    <dd>
                        {editing === "start" ? (
                            <input
                                aria-label={t("task_start")}
                                type="datetime-local"
                                autoFocus
                                value={start}
                                aria-invalid={dates_invalid}
                                onChange={(event) => {
                                    setStart(event.target.value);
                                }}
                                onBlur={() => {
                                    if (dates_invalid) {
                                        return;
                                    }
                                    setEditing(undefined);
                                    if (
                                        start !==
                                        tasks.to_input_value(task.start_at)
                                    ) {
                                        change({
                                            start_at:
                                                tasks.from_input_value(start),
                                        });
                                    }
                                }}
                            />
                        ) : (
                            field_text(
                                "start",
                                t("task_start"),
                                task.start_at === null ? (
                                    <span className="moi-task-unset">
                                        {t("task_not_set")}
                                    </span>
                                ) : (
                                    tasks.format_due(task.start_at, now)
                                ),
                            )
                        )}
                    </dd>
                    <dt>{t("task_due")}</dt>
                    <dd>
                        {editing === "due" ? (
                            <input
                                aria-label={t("task_due")}
                                type="datetime-local"
                                autoFocus
                                value={due}
                                aria-invalid={dates_invalid}
                                onChange={(event) => {
                                    setDue(event.target.value);
                                }}
                                onBlur={() => {
                                    if (dates_invalid) {
                                        return;
                                    }
                                    setEditing(undefined);
                                    if (
                                        due !==
                                        tasks.to_input_value(task.due_at)
                                    ) {
                                        change({
                                            due_at: tasks.from_input_value(due),
                                        });
                                    }
                                }}
                            />
                        ) : (
                            field_text(
                                "due",
                                t("task_due"),
                                task.due_at === null ? (
                                    <span className="moi-task-unset">
                                        {t("task_not_set")}
                                    </span>
                                ) : (
                                    <span
                                        className={
                                            overdue
                                                ? "moi-task-late"
                                                : undefined
                                        }
                                    >
                                        {overdue
                                            ? t("task_overdue_at", {
                                                  time: tasks.format_due(
                                                      task.due_at,
                                                      now,
                                                  ),
                                              })
                                            : tasks.format_due(
                                                  task.due_at,
                                                  now,
                                              )}
                                    </span>
                                ),
                            )
                        )}
                        {dates_invalid && (
                            <p className="moi-dialog-error" role="alert">
                                {t("task_dates_invalid")}
                            </p>
                        )}
                    </dd>
                    <dt>{t("task_recurrence")}</dt>
                    <dd>
                        {editing === "recurrence" ? (
                            <select
                                aria-label={t("task_recurrence")}
                                autoFocus
                                value={task.recurrence_rule ?? ""}
                                onBlur={stop_editing}
                                onChange={(event) => {
                                    setEditing(undefined);
                                    change({
                                        recurrence_rule:
                                            tasks.RECURRENCES.find(
                                                (id) =>
                                                    id === event.target.value,
                                            ) ?? null,
                                    });
                                }}
                            >
                                <option value="">
                                    {t("task_no_recurrence")}
                                </option>
                                {tasks.RECURRENCES.map((id) => (
                                    <option key={id} value={id}>
                                        {t(RECURRENCE_LABELS[id])}
                                    </option>
                                ))}
                            </select>
                        ) : (
                            field_text(
                                "recurrence",
                                t("task_recurrence"),
                                task.recurrence_rule === null
                                    ? t("task_no_recurrence")
                                    : t(
                                          RECURRENCE_LABELS[
                                              task.recurrence_rule
                                          ],
                                      ),
                            )
                        )}
                        {task.recurrence_rule !== null && (
                            <small>{t("task_recurrence_hint")}</small>
                        )}
                    </dd>
                    {extras.reminders.length > 0 && (
                        <>
                            <dt>{t("task_reminders")}</dt>
                            <dd className="moi-task-reminders">
                                <ul>
                                    {extras.reminders.map((reminder) => (
                                        <li key={reminder.kind}>
                                            <span>
                                                {t(
                                                    REMINDER_LABELS[
                                                        reminder.kind
                                                    ],
                                                )}
                                            </span>
                                            <small>
                                                {reminder_status(reminder, now)}
                                            </small>
                                        </li>
                                    ))}
                                </ul>
                                <small>{t("task_reminders_hint")}</small>
                            </dd>
                        </>
                    )}
                    <dt>{t("task_watchers")}</dt>
                    <dd className="moi-task-watchers">
                        {editing === "watchers" ? (
                            <>
                                {extras.watchers.length > 0 && (
                                    <ul>
                                        {extras.watchers.map((id) => {
                                            const user = state.users.get(id);
                                            const name =
                                                user?.full_name ?? `#${id}`;
                                            return (
                                                <li key={id}>
                                                    <Avatar
                                                        user_id={id}
                                                        name={name}
                                                        url={
                                                            user?.avatar_url ??
                                                            null
                                                        }
                                                        size="xs"
                                                    />
                                                    <span>{name}</span>
                                                    <button
                                                        type="button"
                                                        className="moi-iconbtn"
                                                        aria-label={t(
                                                            "task_remove_watcher",
                                                            {name},
                                                        )}
                                                        onClick={() => {
                                                            void watch(
                                                                id,
                                                                false,
                                                            );
                                                        }}
                                                    >
                                                        <Icon
                                                            name="x"
                                                            size={14}
                                                        />
                                                    </button>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                )}
                                <div className="moi-task-watcher-actions">
                                    <button
                                        type="button"
                                        className="moi-filter"
                                        aria-pressed={watching}
                                        onClick={() => {
                                            void watch(
                                                state.user_id,
                                                !watching,
                                            );
                                        }}
                                    >
                                        {watching
                                            ? t("task_unwatch")
                                            : t("task_watch")}
                                    </button>
                                    {watcher_options.length > 0 && (
                                        <select
                                            aria-label={t("task_add_watcher")}
                                            value=""
                                            onChange={(event) => {
                                                void watch(
                                                    Number(event.target.value),
                                                    true,
                                                );
                                            }}
                                        >
                                            <option value="">
                                                {t("task_add_watcher")}
                                            </option>
                                            {watcher_options.map((id) => (
                                                <option key={id} value={id}>
                                                    {user_name(id) ?? id}
                                                </option>
                                            ))}
                                        </select>
                                    )}
                                    <button
                                        type="button"
                                        className="moi-link-button"
                                        onClick={stop_editing}
                                    >
                                        {t("task_done_editing")}
                                    </button>
                                </div>
                            </>
                        ) : (
                            field_text(
                                "watchers",
                                t("task_watchers"),
                                <>
                                    {extras.watchers.length > 0 && (
                                        <span className="moi-task-watcher-stack">
                                            {extras.watchers.map((id) => {
                                                const user =
                                                    state.users.get(id);
                                                return (
                                                    <Avatar
                                                        key={id}
                                                        user_id={id}
                                                        name={
                                                            user?.full_name ??
                                                            `#${id}`
                                                        }
                                                        url={
                                                            user?.avatar_url ??
                                                            null
                                                        }
                                                        size="xs"
                                                    />
                                                );
                                            })}
                                        </span>
                                    )}
                                    {!read_only && (
                                        <span className="moi-task-add">
                                            {t("task_add_watcher")}
                                        </span>
                                    )}
                                    {read_only &&
                                        extras.watchers.length === 0 && (
                                            <span className="moi-task-unset">
                                                {t("task_no_watchers")}
                                            </span>
                                        )}
                                </>,
                            )
                        )}
                    </dd>
                </dl>
                <section className="moi-task-description-field">
                    <h3>{t("task_description")}</h3>
                    {editing === "description" ? (
                        <textarea
                            className="moi-task-description"
                            aria-label={t("task_description")}
                            rows={5}
                            autoFocus
                            value={description}
                            placeholder={t("task_description_placeholder")}
                            onChange={(event) => {
                                setDescription(event.target.value);
                            }}
                            onBlur={() => {
                                setEditing(undefined);
                                if (description !== task.description) {
                                    change({description});
                                }
                            }}
                        />
                    ) : (
                        <button
                            type="button"
                            className="moi-task-field-text moi-task-description-text"
                            disabled={read_only}
                            aria-label={t("task_edit_field", {
                                field: t("task_description"),
                            })}
                            onClick={() => {
                                setEditing("description");
                            }}
                        >
                            {task.description === "" ? (
                                <span className="moi-task-unset">
                                    {t("task_description_placeholder")}
                                </span>
                            ) : (
                                task.description
                            )}
                        </button>
                    )}
                </section>
                <div className="moi-task-detail-tabs" role="tablist">
                    {(["comments", "history"] as const).map((id) => (
                        <button
                            key={id}
                            type="button"
                            role="tab"
                            aria-selected={tab === id}
                            onClick={() => {
                                setTab(id);
                            }}
                        >
                            {t(
                                id === "comments"
                                    ? "task_comments"
                                    : "task_history",
                            )}
                        </button>
                    ))}
                </div>
                {tab === "comments" && (
                    <div className="moi-task-discussion">
                        <MessageView
                            key={`${task.home_stream_id}/${task.topic_name}`}
                            route={{
                                view: "channel",
                                stream_id: task.home_stream_id,
                                topic: task.topic_name,
                            }}
                            panel
                        />
                    </div>
                )}
                {tab === "history" && (
                    <ol className="moi-task-history">
                        {group_history(extras.history)
                            .toReversed()
                            .map((group) => {
                                const actor = state.users.get(
                                    group.actor_zulip_id,
                                );
                                const name =
                                    actor?.full_name ?? t("task_someone");
                                return (
                                    <li key={group.key}>
                                        <Avatar
                                            user_id={group.actor_zulip_id}
                                            name={name}
                                            url={actor?.avatar_url ?? null}
                                            size="xs"
                                        />
                                        <div>
                                            <strong>{name}</strong>{" "}
                                            {describe_group(
                                                group,
                                                user_name,
                                                columns,
                                            ).join("; ")}
                                            <time dateTime={group.created_at}>
                                                {tasks.format_date_time(
                                                    group.created_at,
                                                )}
                                            </time>
                                        </div>
                                    </li>
                                );
                            })}
                    </ol>
                )}
            </div>
        </div>
    );
}
