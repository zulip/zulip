import {useState} from "react";

import {Dialog} from "./Dialog.tsx";
import {api_error_message} from "./api.ts";
import {show_feedback} from "./feedback.ts";
import {format_full_date_time, format_time} from "./format.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {create_reminder} from "./reminders.ts";
import {earliest_timestamp, send_later_options} from "./scheduled.ts";

const day_labels = {
    today: "send_later_today",
    tomorrow: "send_later_tomorrow",
    monday: "send_later_monday",
} as const;

const CUSTOM = "custom";

// The value of a datetime-local input for `timestamp`, in local time.
function local_input_value(timestamp: number): string {
    const date = new Date(timestamp * 1000);
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 16);
}

// Asks when to remind the user about a message, with the same choices
// as for scheduling a message, and an optional note.
export function RemindDialog({
    message_id,
    on_close,
}: {
    message_id: number;
    on_close: () => void;
}) {
    const state = useAppState();
    const [options] = useState(() => send_later_options(new Date()));
    const [choice, setChoice] = useState(
        String(options[0]?.timestamp ?? CUSTOM),
    );
    const [custom_value, setCustomValue] = useState(() =>
        local_input_value(Date.now() / 1000 + 60 * 60),
    );
    const [note, setNote] = useState("");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();

    async function remind(): Promise<void> {
        const timestamp =
            choice === CUSTOM
                ? new Date(custom_value).getTime() / 1000
                : Number(choice);
        if (Number.isNaN(timestamp)) {
            return;
        }
        setSaving(true);
        setError(undefined);
        try {
            await create_reminder(
                message_id,
                Math.floor(timestamp),
                note.trim(),
            );
            show_feedback({
                title: t("remind_me"),
                text: t("reminder_scheduled", {
                    time: format_full_date_time(timestamp),
                }),
            });
            on_close();
        } catch (remind_error) {
            setError(api_error_message(remind_error) ?? t("remind_error"));
            setSaving(false);
        }
    }

    return (
        <Dialog title={t("remind_me")} on_close={on_close}>
            <form
                className="moi-dialog-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    void remind();
                }}
            >
                <label className="moi-dialog-field">
                    {t("remind_when")}
                    <select
                        value={choice}
                        onChange={(event) => {
                            setChoice(event.target.value);
                        }}
                    >
                        {options.map((option) => (
                            <option
                                key={option.timestamp}
                                value={option.timestamp}
                            >
                                {t(day_labels[option.day], {
                                    time: format_time(option.timestamp),
                                })}
                            </option>
                        ))}
                        <option value={CUSTOM}>{t("custom_time")}</option>
                    </select>
                </label>
                {choice === CUSTOM && (
                    <div className="moi-dialog-field">
                        <input
                            type="datetime-local"
                            aria-label={t("custom_time")}
                            value={custom_value}
                            min={local_input_value(
                                earliest_timestamp(new Date()),
                            )}
                            onChange={(event) => {
                                setCustomValue(event.target.value);
                            }}
                        />
                    </div>
                )}
                <label className="moi-dialog-field">
                    {t("remind_note")}
                    <textarea
                        rows={2}
                        value={note}
                        maxLength={state.max_reminder_note_length}
                        onChange={(event) => {
                            setNote(event.target.value);
                        }}
                    />
                </label>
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
                        className="moi-widget-button"
                        disabled={saving}
                    >
                        {t("remind_set")}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}
