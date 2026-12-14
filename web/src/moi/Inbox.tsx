import {ChatHeader} from "./ChatHeader.tsx";
import {ConversationRow} from "./ConversationRow.tsx";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import type {Conversation} from "./store.ts";
import {conversation_key, is_unmuted_conversation} from "./store.ts";

type InboxRow = {conversation: Conversation; count: number; newest_id: number};

export function Inbox() {
    const state = useAppState();

    const rows = new Map<string, InboxRow>();
    for (const [message_id, conversation] of state.unread) {
        // As in the old web app's default filter, conversations that
        // are muted (directly or through their channel) are left out.
        if (!is_unmuted_conversation(state, conversation)) {
            continue;
        }
        const key = conversation_key(conversation);
        const row = rows.get(key) ?? {conversation, count: 0, newest_id: 0};
        row.count += 1;
        row.newest_id = Math.max(row.newest_id, message_id);
        rows.set(key, row);
    }
    const sorted_rows = rows
        .entries()
        .toArray()
        .toSorted(([, a], [, b]) => b.newest_id - a.newest_id);

    return (
        <section className="moi-panel">
            <ChatHeader title={t("inbox")} />
            {sorted_rows.length === 0 ? (
                <div className="moi-empty">{t("inbox_empty")}</div>
            ) : (
                <div className="moi-convs">
                    {sorted_rows.map(([key, row]) => (
                        <ConversationRow
                            key={key}
                            conversation={row.conversation}
                            unread={row.count}
                        />
                    ))}
                </div>
            )}
        </section>
    );
}
