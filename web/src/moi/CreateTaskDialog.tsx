import {useEffect, useLayoutEffect, useRef, useState} from "react";

import {Dialog} from "./Dialog.tsx";
import {Icon} from "./Icon.tsx";
import {channel_name} from "./conversation.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {PRIORITY_LABELS, task_error_message} from "./task_labels.ts";
import type {Board, Priority} from "./tasks.ts";
import * as tasks from "./tasks.ts";

// Members sorted by name, for the assignee menus.
export function useBoardMembers(board_id: number | undefined): number[] {
    const state = useAppState();
    const [members, setMembers] = useState<number[]>([]);
    useEffect(() => {
        if (board_id === undefined) {
            return undefined;
        }
        let current = true;
        void (async () => {
            try {
                const ids = await tasks.get_board_members(board_id);
                if (current) {
                    setMembers(ids);
                }
            } catch {
                // The menus then offer only the task's assignee.
            }
        })();
        return () => {
            current = false;
        };
    }, [board_id]);
    return members
        .filter((id) => state.users.has(id))
        .toSorted((a, b) =>
            state.users
                .get(a)!
                .full_name.localeCompare(state.users.get(b)!.full_name, "vi"),
        );
}

// The channel's board, once known; undefined while loading, for
// channels without a board, and when the Việc app does not answer.
export function useChannelBoard(
    stream_id: number | undefined,
): Board | undefined {
    const [board, setBoard] = useState<Board>();
    useEffect(() => {
        setBoard(undefined);
        if (stream_id === undefined) {
            return undefined;
        }
        let current = true;
        void (async () => {
            try {
                const found = await tasks.get_channel_board(stream_id);
                if (current) {
                    setBoard(found);
                }
            } catch {
                // The button stays hidden.
            }
        })();
        return () => {
            current = false;
        };
    }, [stream_id]);
    return board;
}

// The boards new tasks can go on, for "Tạo việc từ tin này" in
// direct messages; undefined while loading.
export function useOpenBoards(): Board[] | undefined {
    const [boards, setBoards] = useState<Board[]>();
    useEffect(() => {
        let current = true;
        void (async () => {
            try {
                const all = await tasks.get_boards();
                if (current) {
                    setBoards(
                        all.filter(
                            (board) =>
                                !board.archived && board.stream_id !== null,
                        ),
                    );
                }
            } catch {
                if (current) {
                    setBoards([]);
                }
            }
        })();
        return () => {
            current = false;
        };
    }, []);
    return boards;
}

// "Việc mới": a task on a channel's board, which Trợ lý then posts
// in a new topic of the channel. With several boards, the user picks
// one; `description` is saved on the task once it is created.
export function CreateTaskDialog({
    boards,
    initial_title = "",
    description,
    on_close,
}: {
    boards: Board[];
    initial_title?: string;
    description?: string;
    on_close: () => void;
}) {
    const state = useAppState();
    const [board_id, setBoardId] = useState(boards[0]!.id);
    const board = boards.find((b) => b.id === board_id) ?? boards[0]!;
    const board_channel = (b: Board): string =>
        b.stream_id === null ? b.name : channel_name(state, b.stream_id);
    const channel = board_channel(board);
    const members = useBoardMembers(board.id);
    const [title, setTitle] = useState(initial_title);
    const title_ref = useRef<HTMLInputElement>(null);
    // A title taken from a message reads from its start.
    useLayoutEffect(() => {
        title_ref.current?.setSelectionRange(0, 0);
    }, []);
    const [assignee, setAssignee] = useState(String(state.user_id));
    const [priority, setPriority] = useState<Priority>("medium");
    const [start, setStart] = useState("");
    const [due, setDue] = useState("");
    const [error, setError] = useState<string>();
    const [saving, setSaving] = useState(false);
    const dates_invalid = start !== "" && due !== "" && start > due;
    const assignee_ids = members.includes(state.user_id)
        ? members
        : [state.user_id, ...members];

    async function create(): Promise<void> {
        setSaving(true);
        try {
            const task = await tasks.create_task(board.id, {
                title: title.trim(),
                assignee_zulip_id: assignee === "" ? null : Number(assignee),
                priority,
                start_at: tasks.from_input_value(start),
                due_at: tasks.from_input_value(due),
            });
            // The Việc app takes a description only on existing tasks.
            if (description !== undefined) {
                await tasks.update_task(task, {description});
            }
            on_close();
        } catch (error) {
            setSaving(false);
            setError(task_error_message(error, "task_create_failed"));
        }
    }

    return (
        <Dialog title={t("task_new")} on_close={on_close} own_head>
            <form
                className="moi-dialog-form moi-create-task"
                onSubmit={(event) => {
                    event.preventDefault();
                    void create();
                }}
            >
                <div className="moi-create-task-head">
                    <button
                        type="button"
                        className="moi-link-button moi-create-task-cancel"
                        onClick={on_close}
                    >
                        {t("cancel")}
                    </button>
                    <h2 className="moi-dialog-title">{t("task_new")}</h2>
                    <button
                        type="submit"
                        className="moi-link-button"
                        disabled={
                            saving || dates_invalid || title.trim() === ""
                        }
                    >
                        {t("create_task")}
                    </button>
                </div>
                <input
                    ref={title_ref}
                    className="moi-create-task-title"
                    type="text"
                    required
                    autoFocus
                    aria-label={t("task_title")}
                    value={title}
                    placeholder={t("task_title_placeholder")}
                    onChange={(event) => {
                        setTitle(event.target.value);
                    }}
                />
                <dl className="moi-task-fields">
                    <dt>{t("task_board")}</dt>
                    <dd>
                        {boards.length === 1 ? (
                            <span className="moi-task-board-name">
                                # {channel}
                            </span>
                        ) : (
                            <label className="moi-create-task-choice">
                                <select
                                    aria-label={t("task_board")}
                                    value={board.id}
                                    onChange={(event) => {
                                        setBoardId(Number(event.target.value));
                                    }}
                                >
                                    {boards.map((b) => (
                                        <option key={b.id} value={b.id}>
                                            # {board_channel(b)}
                                        </option>
                                    ))}
                                </select>
                                <Icon name="forward" size={16} />
                            </label>
                        )}
                    </dd>
                    <dt>{t("task_assignee")}</dt>
                    <dd>
                        <label className="moi-create-task-choice">
                            <select
                                aria-label={t("task_assignee")}
                                value={assignee}
                                onChange={(event) => {
                                    setAssignee(event.target.value);
                                }}
                            >
                                <option value="">{t("task_unassigned")}</option>
                                {assignee_ids.map((id) => (
                                    <option key={id} value={id}>
                                        {state.users.get(id)?.full_name}
                                    </option>
                                ))}
                            </select>
                            <Icon name="forward" size={16} />
                        </label>
                    </dd>
                    <dt>{t("task_priority")}</dt>
                    <dd>
                        <div
                            className="moi-topic-filters"
                            role="radiogroup"
                            aria-label={t("task_priority")}
                        >
                            {tasks.PRIORITIES.map((id) => (
                                <button
                                    key={id}
                                    type="button"
                                    role="radio"
                                    className="moi-filter"
                                    aria-pressed={priority === id}
                                    aria-checked={priority === id}
                                    onClick={() => {
                                        setPriority(id);
                                    }}
                                >
                                    {t(PRIORITY_LABELS[id])}
                                </button>
                            ))}
                        </div>
                    </dd>
                    <dt>{t("task_start")}</dt>
                    <dd>
                        <input
                            type="datetime-local"
                            aria-label={t("task_start")}
                            value={start}
                            aria-invalid={dates_invalid}
                            onChange={(event) => {
                                setStart(event.target.value);
                            }}
                        />
                    </dd>
                    <dt>{t("task_due")}</dt>
                    <dd>
                        <input
                            type="datetime-local"
                            aria-label={t("task_due")}
                            value={due}
                            aria-invalid={dates_invalid}
                            onChange={(event) => {
                                setDue(event.target.value);
                            }}
                        />
                    </dd>
                </dl>
                {dates_invalid && (
                    <p className="moi-dialog-error" role="alert">
                        {t("task_dates_invalid")}
                    </p>
                )}
                <p className="moi-dialog-text">
                    {t("task_create_hint", {channel})}
                </p>
                {error !== undefined && (
                    <p className="moi-dialog-error" role="alert">
                        {error}
                    </p>
                )}
            </form>
        </Dialog>
    );
}
