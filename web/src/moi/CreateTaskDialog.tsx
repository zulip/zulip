import {useEffect, useState} from "react";

import {Dialog} from "./Dialog.tsx";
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

// "Việc mới": a task on the channel's board, which Trợ lý then posts
// in a new topic of the channel.
export function CreateTaskDialog({
    board,
    channel,
    on_close,
}: {
    board: Board;
    channel: string;
    on_close: () => void;
}) {
    const state = useAppState();
    const members = useBoardMembers(board.id);
    const [title, setTitle] = useState("");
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
            await tasks.create_task(board.id, {
                title: title.trim(),
                assignee_zulip_id: assignee === "" ? null : Number(assignee),
                priority,
                start_at: tasks.from_input_value(start),
                due_at: tasks.from_input_value(due),
            });
            on_close();
        } catch (error) {
            setSaving(false);
            setError(task_error_message(error, "task_create_failed"));
        }
    }

    return (
        <Dialog title={t("task_new")} on_close={on_close}>
            <form
                className="moi-dialog-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    void create();
                }}
            >
                <label className="moi-dialog-field">
                    {t("task_title")}
                    <input
                        type="text"
                        required
                        autoFocus
                        value={title}
                        placeholder={t("task_title_placeholder")}
                        onChange={(event) => {
                            setTitle(event.target.value);
                        }}
                    />
                </label>
                <div className="moi-dialog-field">
                    {t("task_board")}
                    <span className="moi-task-board-name"># {channel}</span>
                </div>
                <label className="moi-dialog-field">
                    {t("task_assignee")}
                    <select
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
                </label>
                <div className="moi-dialog-field">
                    {t("task_priority")}
                    <div className="moi-topic-filters" role="radiogroup">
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
                </div>
                <div className="moi-task-dates">
                    <label className="moi-dialog-field">
                        {t("task_start")}
                        <input
                            type="datetime-local"
                            value={start}
                            aria-invalid={dates_invalid}
                            onChange={(event) => {
                                setStart(event.target.value);
                            }}
                        />
                    </label>
                    <label className="moi-dialog-field">
                        {t("task_due")}
                        <input
                            type="datetime-local"
                            value={due}
                            aria-invalid={dates_invalid}
                            onChange={(event) => {
                                setDue(event.target.value);
                            }}
                        />
                    </label>
                </div>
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
                <div className="moi-dialog-buttons">
                    <button
                        type="button"
                        className="moi-compose-notice-button"
                        onClick={on_close}
                    >
                        {t("cancel")}
                    </button>
                    <button
                        type="submit"
                        className="moi-compose-notice-button primary"
                        disabled={
                            saving || dates_invalid || title.trim() === ""
                        }
                    >
                        {t("create_task")}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}
