import {useEffect, useState} from "react";

import type {Status} from "./api";
import {
    ApiError,
    add_status,
    delete_status,
    get_statuses,
    update_status,
} from "./api";
import {status_color} from "./ui";

// Dark enough for the white text of a status's label.
export const STATUS_COLORS = [
    "#b35900",
    "#a3361b",
    "#b4235b",
    "#7a3fb0",
    "#2357c6",
    "#0f7285",
    "#1f7a4d",
    "#5c6370",
];

function error_message(error: unknown): string {
    if (error instanceof ApiError) {
        if (error.status === 403) {
            return "Chỉ quản trị viên và điều phối viên được đổi trạng thái.";
        }
        if (error.message.includes("already a status named")) {
            return "Đã có trạng thái trùng tên.";
        }
        return error.msg_vi();
    }
    return "Không lưu được. Hãy thử lại.";
}

function ColorPicker({
    value,
    on_change,
}: {
    value: string | null;
    on_change: (color: string) => void;
}) {
    return (
        <div className="color-picker" role="radiogroup" aria-label="Màu">
            {STATUS_COLORS.map((color) => (
                <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={value === color}
                    aria-label={color}
                    className="color-swatch"
                    style={{background: color}}
                    onClick={() => {
                        on_change(color);
                    }}
                />
            ))}
        </div>
    );
}

/**
 * The organization's statuses, which every board has as columns: the
 * four built-in ones, locked, and the ones administrators and
 * moderators add before "Xong".
 */
export function StatusSettingsPage({can_edit}: {can_edit: boolean}) {
    const [statuses, set_statuses] = useState<Status[] | null>(null);
    const [error, set_error] = useState("");
    const [editing, set_editing] = useState<number | null>(null);
    const [name, set_name] = useState("");
    const [deleting, set_deleting] = useState<number | null>(null);
    const [move_to, set_move_to] = useState<number | null>(null);
    const [new_name, set_new_name] = useState("");
    const [new_position, set_new_position] = useState(0);
    const [new_color, set_new_color] = useState(STATUS_COLORS[0]!);

    async function reload(): Promise<void> {
        const loaded = await get_statuses();
        set_statuses(loaded);
        // By default, a new status goes just before "Xong".
        set_new_position(loaded.length - 1);
    }

    useEffect(() => {
        reload().catch((error: unknown) => {
            set_error(error_message(error));
        });
    }, []);

    async function run(action: () => Promise<unknown>): Promise<void> {
        set_error("");
        try {
            await action();
            await reload();
        } catch (error) {
            set_error(error_message(error));
        }
    }

    if (statuses === null) {
        return error ? (
            <p className="page-error">{error}</p>
        ) : (
            <p className="loading">Đang tải…</p>
        );
    }
    const last = statuses.length - 1;

    return (
        <div className="status-settings">
            <h1>Trạng thái công việc</h1>
            <p className="hint">
                Mọi bảng việc dùng chung các trạng thái này, theo thứ tự từ trái
                sang phải. Bốn trạng thái gốc không đổi được; việc mới luôn vào
                "Cần làm".
            </p>
            {!can_edit && (
                <p className="notice">
                    Chỉ quản trị viên và điều phối viên được thêm hoặc sửa trạng
                    thái.
                </p>
            )}
            {error && (
                <p className="notice notice-error" role="alert">
                    {error}
                </p>
            )}
            <ol className="status-list">
                {statuses.map((status, index) => (
                    <li
                        key={status.id}
                        className="status-item"
                        style={{["--status" as string]: status_color(status)}}
                    >
                        {editing === status.id ? (
                            <form
                                className="status-edit"
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    void run(async () => {
                                        await update_status(status.id, {
                                            name,
                                        });
                                        set_editing(null);
                                    });
                                }}
                            >
                                <input
                                    aria-label="Tên trạng thái"
                                    value={name}
                                    autoFocus
                                    onChange={(event) => {
                                        set_name(event.target.value);
                                    }}
                                />
                                <button type="submit" className="primary">
                                    Lưu
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        set_editing(null);
                                    }}
                                >
                                    Hủy
                                </button>
                            </form>
                        ) : (
                            <span className="status-pill">{status.name}</span>
                        )}
                        {status.locked ? (
                            <span className="status-locked">
                                <svg
                                    viewBox="0 0 24 24"
                                    aria-hidden="true"
                                    className="lock-icon"
                                >
                                    <rect
                                        x="5"
                                        y="11"
                                        width="14"
                                        height="10"
                                        rx="2"
                                    />
                                    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                                </svg>
                                Trạng thái gốc
                            </span>
                        ) : (
                            can_edit &&
                            editing !== status.id && (
                                <span className="status-actions">
                                    <ColorPicker
                                        value={status.color}
                                        on_change={(color) => {
                                            void run(async () =>
                                                update_status(status.id, {
                                                    color,
                                                }),
                                            );
                                        }}
                                    />
                                    <button
                                        type="button"
                                        aria-label={`Chuyển ${status.name} lên`}
                                        title="Chuyển lên"
                                        disabled={index === 0}
                                        onClick={() => {
                                            void run(async () =>
                                                update_status(status.id, {
                                                    position: index - 1,
                                                }),
                                            );
                                        }}
                                    >
                                        ↑
                                    </button>
                                    <button
                                        type="button"
                                        aria-label={`Chuyển ${status.name} xuống`}
                                        title="Chuyển xuống"
                                        // "Xong" stays last.
                                        disabled={index >= last - 1}
                                        onClick={() => {
                                            void run(async () =>
                                                update_status(status.id, {
                                                    position: index + 1,
                                                }),
                                            );
                                        }}
                                    >
                                        ↓
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            set_name(status.name);
                                            set_editing(status.id);
                                        }}
                                    >
                                        Đổi tên
                                    </button>
                                    <button
                                        type="button"
                                        className="danger"
                                        onClick={() => {
                                            set_deleting(status.id);
                                            set_move_to(
                                                statuses.find(
                                                    (other) =>
                                                        other.kind === "todo",
                                                )?.id ?? null,
                                            );
                                        }}
                                    >
                                        Xóa
                                    </button>
                                </span>
                            )
                        )}
                        {deleting === status.id && (
                            <form
                                className="status-delete"
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    if (move_to === null) return;
                                    void run(async () => {
                                        await delete_status(status.id, move_to);
                                        set_deleting(null);
                                    });
                                }}
                            >
                                <label>
                                    Chuyển các việc đang ở "{status.name}" sang{" "}
                                    <select
                                        value={move_to ?? ""}
                                        onChange={(event) => {
                                            set_move_to(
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
                                <button type="submit" className="danger">
                                    Xóa trạng thái
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        set_deleting(null);
                                    }}
                                >
                                    Hủy
                                </button>
                            </form>
                        )}
                    </li>
                ))}
            </ol>
            {can_edit && (
                <form
                    className="status-add"
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (new_name.trim() === "") return;
                        void run(async () => {
                            await add_status({
                                name: new_name,
                                position: new_position,
                                color: new_color,
                            });
                            set_new_name("");
                        });
                    }}
                >
                    <h2>Thêm trạng thái</h2>
                    <label className="field">
                        Tên
                        <input
                            value={new_name}
                            placeholder="Ví dụ: Đang test"
                            onChange={(event) => {
                                set_new_name(event.target.value);
                            }}
                        />
                    </label>
                    <label className="field">
                        Vị trí
                        <select
                            value={new_position}
                            onChange={(event) => {
                                set_new_position(Number(event.target.value));
                            }}
                        >
                            {statuses.map((status, index) => (
                                <option key={status.id} value={index}>
                                    Trước "{status.name}"
                                </option>
                            ))}
                        </select>
                    </label>
                    <div className="field">
                        Màu
                        <ColorPicker
                            value={new_color}
                            on_change={set_new_color}
                        />
                    </div>
                    <button
                        type="submit"
                        className="primary"
                        disabled={new_name.trim() === ""}
                    >
                        Thêm trạng thái
                    </button>
                </form>
            )}
        </div>
    );
}
