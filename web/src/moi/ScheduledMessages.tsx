import {useState} from "react";

import {ChatHeader} from "./ChatHeader.tsx";
import {Icon} from "./Icon.tsx";
import {channel_name, topic_name} from "./conversation.ts";
import {format_full_date_time} from "./format.ts";
import {useAppState, user_names} from "./hooks.ts";
import {t} from "./i18n.ts";
import {route_hash} from "./route.ts";
import {delete_scheduled_message, edit_scheduled_message} from "./scheduled.ts";
import type {ScheduledMessage} from "./store.ts";
import * as store from "./store.ts";

// The old web app's "Scheduled messages" view: the messages in the
// order they will be sent, each opened in its conversation's compose
// box to be edited.
export function ScheduledMessages() {
    const state = useAppState();
    const [error, setError] = useState<string>();
    const messages = state.scheduled_messages
        .values()
        .toArray()
        .toSorted(
            (a, b) =>
                a.scheduled_delivery_timestamp - b.scheduled_delivery_timestamp,
        );

    function recipient(message: ScheduledMessage): string {
        if (message.type === "stream") {
            return `# ${channel_name(state, message.to)} › ${topic_name(message.topic)}`;
        }
        return t("dm_with", {
            names: user_names(
                state,
                store.dm_user_ids(message.to, state.user_id),
            ),
        });
    }

    async function edit(message: ScheduledMessage): Promise<void> {
        try {
            const target = await edit_scheduled_message(state, message);
            window.location.hash = route_hash(
                target.type === "dm"
                    ? {view: "dm", user_ids: target.user_ids}
                    : {
                          view: "channel",
                          stream_id: target.stream_id,
                          ...(target.topic !== undefined && {
                              topic: target.topic,
                          }),
                      },
            );
        } catch {
            setError(t("load_error"));
        }
    }

    return (
        <section className="moi-panel">
            <ChatHeader title={t("scheduled_messages")} />
            <div className="moi-stream moi-scheduled-list">
                {error !== undefined && (
                    <div className="moi-compose-error" role="alert">
                        {error}
                    </div>
                )}
                {messages.length === 0 && (
                    <div className="moi-empty">{t("scheduled_empty")}</div>
                )}
                {messages.map((message) => (
                    <div
                        key={message.scheduled_message_id}
                        className="moi-scheduled"
                    >
                        <div className="moi-scheduled-head">
                            <span className="moi-scheduled-recipient">
                                {recipient(message)}
                            </span>
                            <span className="moi-scheduled-time">
                                {t("scheduled_for", {
                                    time: format_full_date_time(
                                        message.scheduled_delivery_timestamp,
                                    ),
                                })}
                            </span>
                            <button
                                type="button"
                                className="moi-iconbtn"
                                aria-label={t("edit")}
                                title={t("edit")}
                                onClick={() => {
                                    void edit(message);
                                }}
                            >
                                <Icon name="edit" size={18} />
                            </button>
                            <button
                                type="button"
                                className="moi-iconbtn moi-scheduled-delete"
                                aria-label={t("delete")}
                                title={t("delete")}
                                onClick={() => {
                                    void delete_scheduled_message(
                                        message.scheduled_message_id,
                                    );
                                }}
                            >
                                <Icon name="trash" size={18} />
                            </button>
                        </div>
                        {message.failed && (
                            <div className="moi-scheduled-failed">
                                {t("scheduled_failed")}
                            </div>
                        )}
                        <div
                            className="moi-bubble rendered_markdown"
                            dangerouslySetInnerHTML={{
                                __html: message.rendered_content,
                            }}
                        />
                    </div>
                ))}
            </div>
        </section>
    );
}
