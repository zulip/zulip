import {useEffect, useState} from "react";

import {Dialog} from "./Dialog.tsx";
import type {IconName} from "./Icon.tsx";
import {Icon} from "./Icon.tsx";
import type {MessageKey} from "./i18n.ts";
import {t} from "./i18n.ts";
import {task_error_message} from "./task_labels.ts";
import type {NotificationLevel} from "./tasks.ts";
import * as tasks from "./tasks.ts";

const LEVELS: {
    id: NotificationLevel;
    icon: IconName;
    label: MessageKey;
    hint: MessageKey;
}[] = [
    {
        id: "all",
        icon: "eye",
        label: "task_notify_all",
        hint: "task_notify_all_hint",
    },
    {
        id: "assigned",
        icon: "check",
        label: "task_notify_assigned",
        hint: "task_notify_assigned_hint",
    },
    {
        id: "none",
        icon: "eye-off",
        label: "task_notify_none",
        hint: "task_notify_none_hint",
    },
];

// Which task changes Trợ lý sums up for the user in direct messages,
// as in the Việc app's "Thông báo" panel.
export function TaskNotificationsDialog({on_close}: {on_close: () => void}) {
    const [level, setLevel] = useState<NotificationLevel>();
    const [status, setStatus] = useState<{ok: boolean; text: string}>();

    useEffect(() => {
        void (async () => {
            try {
                setLevel(await tasks.get_notification_level());
            } catch {
                setStatus({ok: false, text: t("load_error")});
            }
        })();
    }, []);

    async function choose(value: NotificationLevel): Promise<void> {
        const previous = level;
        setLevel(value);
        try {
            await tasks.set_notification_level(value);
            setStatus({ok: true, text: t("saved")});
        } catch (error) {
            setLevel(previous);
            setStatus({
                ok: false,
                text: task_error_message(error, "task_save_failed"),
            });
        }
    }

    return (
        <Dialog title={t("task_notifications")} on_close={on_close}>
            <div className="moi-dialog-form">
                <p className="moi-dialog-text">
                    {t("task_notifications_intro")}
                </p>
                {level === undefined ? (
                    status === undefined && (
                        <p className="moi-dialog-text">{t("loading")}</p>
                    )
                ) : (
                    <div
                        className="moi-choices"
                        role="radiogroup"
                        aria-label={t("task_notifications")}
                    >
                        {LEVELS.map((option) => (
                            <button
                                key={option.id}
                                type="button"
                                role="radio"
                                className="moi-choice"
                                aria-checked={level === option.id}
                                onClick={() => {
                                    void choose(option.id);
                                }}
                            >
                                <Icon name={option.icon} size={18} />
                                <b>{t(option.label)}</b>
                                <small>{t(option.hint)}</small>
                            </button>
                        ))}
                    </div>
                )}
                <p
                    className={
                        status?.ok === false
                            ? "moi-dialog-error"
                            : "moi-dialog-text"
                    }
                    role="status"
                >
                    {status?.text}
                </p>
                <div className="moi-dialog-buttons">
                    <button
                        type="button"
                        className="moi-compose-notice-button"
                        onClick={on_close}
                    >
                        {t("close")}
                    </button>
                </div>
            </div>
        </Dialog>
    );
}
