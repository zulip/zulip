import {useEffect, useState} from "react";

import {api_error_message} from "./api.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {is_moderator} from "./permissions.ts";
import {task_error_message} from "./task_labels.ts";
import type {Status} from "./tasks.ts";
import * as tasks from "./tasks.ts";

// Dark enough for the white text of a status's label, in both themes.
const STATUS_COLORS = [
    "#b35900",
    "#a3361b",
    "#b4235b",
    "#7a3fb0",
    "#2357c6",
    "#0f7285",
    "#1f7a4d",
    "#5c6370",
];

const KIND_COLORS: Record<Status["kind"], string> = {
    todo: "#5c6370",
    doing: "#2357c6",
    review: "#7a3fb0",
    done: "#1f7a4d",
    custom: "#b35900",
};

function color_of(status: Status): string {
    return status.color ?? KIND_COLORS[status.kind];
}

function status_error_message(error: unknown): string {
    if (api_error_message(error)?.includes("already a status named")) {
        return t("status_duplicate");
    }
    return task_error_message(error, "task_save_failed");
}

function ColorPicker({
    value,
    on_change,
}: {
    value: string | null;
    on_change: (color: string) => void;
}) {
    return (
        <div
            className="moi-task-status-colors"
            role="radiogroup"
            aria-label={t("status_color")}
        >
            {STATUS_COLORS.map((color) => (
                <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={value === color}
                    aria-label={color}
                    className="moi-task-status-color"
                    style={{backgroundColor: color}}
                    onClick={() => {
                        on_change(color);
                    }}
                />
            ))}
        </div>
    );
}

// The organization's statuses, which every board has as columns: the
// four built-in ones, locked, and the ones administrators and
// moderators add before "Xong".
export function StatusSettingsSection() {
    const state = useAppState();
    const can_edit = is_moderator(state);
    const [statuses, setStatuses] = useState<Status[]>();
    const [error, setError] = useState<string>();
    const [editing, setEditing] = useState<number>();
    const [name, setName] = useState("");
    const [deleting, setDeleting] = useState<number>();
    const [move_to, setMoveTo] = useState<number>();
    const [new_name, setNewName] = useState("");
    const [new_position, setNewPosition] = useState(0);
    const [new_color, setNewColor] = useState(STATUS_COLORS[0]!);

    async function reload(): Promise<void> {
        const loaded = await tasks.get_statuses();
        setStatuses(loaded);
        // By default, a new status goes just before "Xong".
        setNewPosition(loaded.length - 1);
    }

    useEffect(() => {
        void (async () => {
            try {
                await reload();
            } catch {
                setError(t("load_error"));
            }
        })();
    }, []);

    async function run(action: () => Promise<void>): Promise<void> {
        setError(undefined);
        try {
            await action();
            await reload();
        } catch (error) {
            setError(status_error_message(error));
        }
    }

    if (statuses === undefined) {
        return (
            <p
                className={
                    error === undefined ? "moi-dialog-text" : "moi-dialog-error"
                }
            >
                {error ?? t("loading")}
            </p>
        );
    }
    const last = statuses.length - 1;

    return (
        <div className="moi-dialog-form">
            <p className="moi-dialog-text">{t("statuses_intro")}</p>
            {!can_edit && (
                <p className="moi-dialog-text">
                    {t("statuses_moderators_only")}
                </p>
            )}
            {error !== undefined && (
                <p className="moi-dialog-error" role="alert">
                    {error}
                </p>
            )}
            <ol className="moi-task-status-list">
                {statuses.map((status, index) => (
                    <li
                        key={status.id}
                        className="moi-task-status-item"
                        style={{borderLeftColor: color_of(status)}}
                    >
                        {editing === status.id ? (
                            <form
                                className="moi-task-status-edit"
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    void run(async () => {
                                        await tasks.update_status(status.id, {
                                            name,
                                        });
                                        setEditing(undefined);
                                    });
                                }}
                            >
                                <input
                                    className="moi-task-status-name"
                                    aria-label={t("status_name")}
                                    value={name}
                                    autoFocus
                                    onChange={(event) => {
                                        setName(event.target.value);
                                    }}
                                />
                                <button
                                    type="submit"
                                    className="moi-widget-button"
                                    disabled={name.trim() === ""}
                                >
                                    {t("save")}
                                </button>
                                <button
                                    type="button"
                                    className="moi-compose-notice-button"
                                    onClick={() => {
                                        setEditing(undefined);
                                    }}
                                >
                                    {t("cancel")}
                                </button>
                            </form>
                        ) : (
                            <span
                                className="moi-task-status-pill"
                                style={{backgroundColor: color_of(status)}}
                            >
                                {status.name}
                            </span>
                        )}
                        {status.locked ? (
                            <span className="moi-task-status-locked">
                                {t("status_locked")}
                            </span>
                        ) : (
                            can_edit &&
                            editing !== status.id && (
                                <span className="moi-task-status-actions">
                                    <ColorPicker
                                        value={status.color}
                                        on_change={(color) => {
                                            void run(async () =>
                                                tasks.update_status(status.id, {
                                                    color,
                                                }),
                                            );
                                        }}
                                    />
                                    <button
                                        type="button"
                                        className="moi-compose-notice-button"
                                        aria-label={t("status_move_up", {
                                            name: status.name,
                                        })}
                                        title={t("status_move_up", {
                                            name: status.name,
                                        })}
                                        disabled={index === 0}
                                        onClick={() => {
                                            void run(async () =>
                                                tasks.update_status(status.id, {
                                                    position: index - 1,
                                                }),
                                            );
                                        }}
                                    >
                                        ↑
                                    </button>
                                    <button
                                        type="button"
                                        className="moi-compose-notice-button"
                                        aria-label={t("status_move_down", {
                                            name: status.name,
                                        })}
                                        title={t("status_move_down", {
                                            name: status.name,
                                        })}
                                        // "Xong" stays last.
                                        disabled={index >= last - 1}
                                        onClick={() => {
                                            void run(async () =>
                                                tasks.update_status(status.id, {
                                                    position: index + 1,
                                                }),
                                            );
                                        }}
                                    >
                                        ↓
                                    </button>
                                    <button
                                        type="button"
                                        className="moi-compose-notice-button"
                                        onClick={() => {
                                            setName(status.name);
                                            setEditing(status.id);
                                        }}
                                    >
                                        {t("status_rename")}
                                    </button>
                                    <button
                                        type="button"
                                        className="moi-compose-notice-button danger"
                                        onClick={() => {
                                            setDeleting(status.id);
                                            setMoveTo(
                                                statuses.find(
                                                    (other) =>
                                                        other.kind === "todo",
                                                )?.id,
                                            );
                                        }}
                                    >
                                        {t("delete")}
                                    </button>
                                </span>
                            )
                        )}
                        {deleting === status.id && (
                            <form
                                className="moi-task-status-delete"
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    if (move_to === undefined) {
                                        return;
                                    }
                                    void run(async () => {
                                        await tasks.delete_status(
                                            status.id,
                                            move_to,
                                        );
                                        setDeleting(undefined);
                                    });
                                }}
                            >
                                <label className="moi-dialog-field">
                                    {t("status_delete_move_to", {
                                        name: status.name,
                                    })}
                                    <select
                                        value={move_to ?? ""}
                                        onChange={(event) => {
                                            setMoveTo(
                                                Number(event.target.value),
                                            );
                                        }}
                                    >
                                        {statuses
                                            .filter(
                                                (other) =>
                                                    other.id !== status.id,
                                            )
                                            .map((other) => (
                                                <option
                                                    key={other.id}
                                                    value={other.id}
                                                >
                                                    {other.name}
                                                </option>
                                            ))}
                                    </select>
                                </label>
                                <div className="moi-dialog-buttons">
                                    <button
                                        type="button"
                                        className="moi-compose-notice-button"
                                        onClick={() => {
                                            setDeleting(undefined);
                                        }}
                                    >
                                        {t("cancel")}
                                    </button>
                                    <button
                                        type="submit"
                                        className="moi-compose-notice-button danger"
                                    >
                                        {t("status_delete")}
                                    </button>
                                </div>
                            </form>
                        )}
                    </li>
                ))}
            </ol>
            {can_edit && (
                <form
                    className="moi-dialog-form moi-task-status-add"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void run(async () => {
                            await tasks.add_status({
                                name: new_name,
                                position: new_position,
                                color: new_color,
                            });
                            setNewName("");
                        });
                    }}
                >
                    <h2 className="moi-task-status-add-title">
                        {t("status_add")}
                    </h2>
                    <label className="moi-dialog-field">
                        {t("status_add_name")}
                        <input
                            value={new_name}
                            placeholder={t("status_add_name_placeholder")}
                            onChange={(event) => {
                                setNewName(event.target.value);
                            }}
                        />
                    </label>
                    <label className="moi-dialog-field">
                        {t("status_position")}
                        <select
                            value={new_position}
                            onChange={(event) => {
                                setNewPosition(Number(event.target.value));
                            }}
                        >
                            {statuses.map((status, index) => (
                                <option key={status.id} value={index}>
                                    {t("status_before", {name: status.name})}
                                </option>
                            ))}
                        </select>
                    </label>
                    <div className="moi-dialog-field">
                        {t("status_color")}
                        <ColorPicker
                            value={new_color}
                            on_change={setNewColor}
                        />
                    </div>
                    <div className="moi-dialog-buttons">
                        <button
                            type="submit"
                            className="moi-widget-button"
                            disabled={new_name.trim() === ""}
                        >
                            {t("status_add")}
                        </button>
                    </div>
                </form>
            )}
        </div>
    );
}
