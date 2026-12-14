import {useEffect, useState} from "react";
import * as z from "zod/mini";

import {Dialog} from "./Dialog.tsx";
import {api_get} from "./api.ts";
import {channel_name, topic_name} from "./conversation.ts";
import {format_full_date_time} from "./format.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import type {Message, State} from "./store.ts";

const history_schema = z.object({
    message_history: z.array(
        z.object({
            rendered_content: z.optional(z.string()),
            timestamp: z.number(),
            topic: z.string(),
            user_id: z.nullable(z.number()),
            prev_topic: z.optional(z.string()),
            stream: z.optional(z.number()),
            prev_stream: z.optional(z.number()),
            prev_content: z.optional(z.string()),
            content_html_diff: z.optional(z.string()),
        }),
    ),
});

type HistoryEntry = z.infer<typeof history_schema>["message_history"][number];

// Whether the organization lets users see the message's history, as
// the old web app decides when its "Edited" or "Moved" label is clicked.
export function can_view_edit_history(state: State, message: Message): boolean {
    const policy =
        state.message_permissions.message_edit_history_visibility_policy;
    return (
        policy === "all" ||
        (policy === "moves" && message.last_moved_timestamp !== undefined)
    );
}

function HistoryItem({
    state,
    entry,
    index,
    moves_only,
}: {
    state: State;
    entry: HistoryEntry;
    index: number;
    moves_only: boolean;
}) {
    const full_name = state.users.get(entry.user_id ?? 0)?.full_name ?? "?";
    const moved =
        entry.prev_topic !== undefined || entry.prev_stream !== undefined;
    let notice;
    if (index === 0) {
        notice = t("posted_by", {name: full_name});
    } else if (moved && entry.prev_content === undefined) {
        notice = t("moved_by", {name: full_name});
    } else {
        notice = t("edited_by", {name: full_name});
    }
    let body;
    if (index === 0) {
        body = moves_only ? undefined : entry.rendered_content;
    } else if (!moved || entry.prev_content !== undefined) {
        body = entry.content_html_diff;
    }
    return (
        <li className="moi-history-item">
            <div className="moi-history-head">
                <strong>{notice}</strong>
                <span>{format_full_date_time(entry.timestamp)}</span>
            </div>
            {index === 0 && moves_only && (
                <div className="moi-history-move">
                    {t("history_topic", {topic: topic_name(entry.topic)})}
                </div>
            )}
            {entry.prev_stream !== undefined && entry.stream !== undefined && (
                <div className="moi-history-move">
                    {t("history_channel_change", {
                        from: channel_name(state, entry.prev_stream),
                        to: channel_name(state, entry.stream),
                    })}
                </div>
            )}
            {entry.prev_topic !== undefined &&
                entry.prev_topic !== entry.topic && (
                    <div className="moi-history-move">
                        {t("history_topic_change", {
                            from: topic_name(entry.prev_topic),
                            to: topic_name(entry.topic),
                        })}
                    </div>
                )}
            {body !== undefined && (
                <div
                    className="rendered_markdown moi-history-content"
                    dangerouslySetInnerHTML={{__html: body}}
                />
            )}
        </li>
    );
}

// The message's versions and moves, as in the old web app's message
// edit history overlay, with changes highlighted by the server's diff.
export function EditHistoryDialog({
    message,
    on_close,
}: {
    message: Message;
    on_close: () => void;
}) {
    const state = useAppState();
    const [entries, setEntries] = useState<HistoryEntry[]>();
    const [failed, setFailed] = useState(false);
    const moves_only =
        state.message_permissions.message_edit_history_visibility_policy ===
        "moves";

    useEffect(() => {
        void (async () => {
            try {
                const data = history_schema.parse(
                    await api_get(`messages/${message.id}/history`, {
                        allow_empty_topic_name: true,
                    }),
                );
                setEntries(data.message_history);
            } catch {
                setFailed(true);
            }
        })();
    }, []);

    return (
        <Dialog title={t("edit_history")} on_close={on_close}>
            {failed && <p className="moi-dialog-error">{t("load_error")}</p>}
            {!failed && entries === undefined && (
                <p className="moi-dialog-text">{t("loading")}</p>
            )}
            {entries !== undefined && (
                <ul className="moi-history">
                    {entries.map((entry, index) =>
                        // Like the old web app, entries without a user,
                        // from imports, are skipped.
                        entry.user_id === null ? null : (
                            <HistoryItem
                                key={entry.timestamp + index}
                                state={state}
                                entry={entry}
                                index={index}
                                moves_only={moves_only}
                            />
                        ),
                    )}
                </ul>
            )}
            <div className="moi-dialog-buttons">
                <button
                    type="button"
                    className="moi-compose-notice-button"
                    onClick={on_close}
                >
                    {t("close")}
                </button>
            </div>
        </Dialog>
    );
}
