import {useEffect, useState} from "react";

import {ChatHeader} from "./ChatHeader.tsx";
import {ConversationRow} from "./ConversationRow.tsx";
import {count_unread, useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import type {Conversation, Message} from "./store.ts";
import * as store from "./store.ts";

// The old web app's recent conversations view also starts from the
// newest few hundred messages.
const RECENT_MESSAGE_COUNT = 400;

export function RecentConversations() {
    const state = useAppState();
    const [messages, setMessages] = useState<Message[] | undefined>();
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        void (async () => {
            try {
                setMessages(
                    await store.fetch_messages([], RECENT_MESSAGE_COUNT),
                );
            } catch {
                setFailed(true);
            }
        })();
        return store.on_new_message((message) => {
            setMessages((current) => current && [...current, message]);
        });
    }, []);

    const messages_or_empty = messages ?? [];
    const latest = new Map<
        string,
        {conversation: Conversation; message: Message}
    >();
    for (const message of messages_or_empty) {
        const conversation = store.message_conversation(message, state.user_id);
        latest.set(store.conversation_key(conversation), {
            conversation,
            message,
        });
    }
    const rows = latest
        .entries()
        .filter(
            ([, {conversation}]) =>
                !store.is_dm_with_only_muted_users(state, conversation),
        )
        .toArray()
        .toSorted(([, a], [, b]) => b.message.id - a.message.id);

    return (
        <section className="moi-panel">
            <ChatHeader title={t("recent_conversations")} />
            {failed && <div className="moi-empty">{t("load_error")}</div>}
            {!failed && messages === undefined && (
                <div className="moi-empty">{t("loading")}</div>
            )}
            {messages?.length === 0 && (
                <div className="moi-empty">{t("no_messages")}</div>
            )}
            {rows.length > 0 && (
                <div className="moi-convs">
                    {rows.map(([key, {conversation, message}]) => (
                        <ConversationRow
                            key={key}
                            conversation={conversation}
                            latest={message}
                            unread={count_unread(
                                state,
                                (c) => store.conversation_key(c) === key,
                            )}
                        />
                    ))}
                </div>
            )}
        </section>
    );
}
