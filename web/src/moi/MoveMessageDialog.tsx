import {useState} from "react";

import {Dialog} from "./Dialog.tsx";
import {api_error_message, api_patch} from "./api.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {can_move_to_channel, can_move_to_topic} from "./permissions.ts";
import type {Message} from "./store.ts";

const propagate_modes = ["change_one", "change_later", "change_all"] as const;
export type PropagateMode = (typeof propagate_modes)[number];

// Like the old web app, the notice choices are remembered until the
// page is reloaded.
let notify_new_thread_default = true;
let notify_old_thread_default = false;

// Moves a message, and optionally the rest of its topic, to another
// topic or channel, as the old web app's "Move messages" dialog does.
export function MoveMessageDialog({
    message,
    default_mode,
    on_close,
}: {
    message: Message;
    default_mode: PropagateMode;
    on_close: () => void;
}) {
    const state = useAppState();
    const topic_editable = can_move_to_topic(state, message);
    const channel_editable = can_move_to_channel(state, message);
    const [stream_id, setStreamId] = useState(message.stream_id!);
    const [topic, setTopic] = useState(message.subject);
    const [mode, setMode] = useState<PropagateMode>(default_mode);
    const [notify_new, setNotifyNew] = useState(notify_new_thread_default);
    const [notify_old, setNotifyOld] = useState(notify_old_thread_default);
    const [moving, setMoving] = useState(false);
    const [error, setError] = useState<string>();
    const channels = state.subscriptions
        .filter((subscription) => !subscription.is_archived)
        .toSorted((a, b) => a.name.localeCompare(b.name));
    const changed =
        stream_id !== message.stream_id || topic.trim() !== message.subject;

    async function move(): Promise<void> {
        setMoving(true);
        setError(undefined);
        notify_new_thread_default = notify_new;
        notify_old_thread_default = notify_old;
        try {
            await api_patch(`messages/${message.id}`, {
                propagate_mode: mode,
                send_notification_to_new_thread: notify_new,
                send_notification_to_old_thread: notify_old,
                ...(topic.trim() !== message.subject && {topic: topic.trim()}),
                ...(stream_id !== message.stream_id && {stream_id}),
            });
            on_close();
        } catch (move_error) {
            setError(api_error_message(move_error) ?? t("move_error"));
            setMoving(false);
        }
    }

    return (
        <Dialog title={t("move_messages")} on_close={on_close}>
            <form
                className="moi-dialog-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    void move();
                }}
            >
                <label className="moi-dialog-field">
                    {t("channel")}
                    <select
                        value={stream_id}
                        disabled={!channel_editable}
                        onChange={(event) => {
                            setStreamId(Number(event.target.value));
                        }}
                    >
                        {channels.map((subscription) => (
                            <option
                                key={subscription.stream_id}
                                value={subscription.stream_id}
                            >
                                # {subscription.name}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="moi-dialog-field">
                    {t("topic")}
                    <input
                        value={topic}
                        disabled={!topic_editable}
                        maxLength={state.max_topic_length}
                        placeholder={t("no_topic")}
                        onChange={(event) => {
                            setTopic(event.target.value);
                        }}
                    />
                </label>
                <label className="moi-dialog-field">
                    {t("which_messages")}
                    <select
                        value={mode}
                        onChange={(event) => {
                            const value = propagate_modes.find(
                                (propagate_mode) =>
                                    propagate_mode === event.target.value,
                            );
                            if (value !== undefined) {
                                setMode(value);
                            }
                        }}
                    >
                        <option value="change_one">
                            {t("move_only_this")}
                        </option>
                        <option value="change_later">
                            {t("move_this_and_later")}
                        </option>
                        <option value="change_all">{t("move_all")}</option>
                    </select>
                </label>
                <label className="moi-dialog-check">
                    <input
                        type="checkbox"
                        checked={notify_new}
                        onChange={(event) => {
                            setNotifyNew(event.target.checked);
                        }}
                    />
                    {t("notify_new_topic")}
                </label>
                <label className="moi-dialog-check">
                    <input
                        type="checkbox"
                        checked={notify_old}
                        onChange={(event) => {
                            setNotifyOld(event.target.checked);
                        }}
                    />
                    {t("notify_old_topic")}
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
                        disabled={moving || !changed}
                    >
                        {t("confirm")}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}
