import {useEffect, useState} from "react";

import {AddSubscribersButton} from "./AddSubscribersDialog.tsx";
import {initials} from "./Avatar.tsx";
import {ChatHeader} from "./ChatHeader.tsx";
import {ConversationRow} from "./ConversationRow.tsx";
import {channel_name} from "./conversation.ts";
import {count_unread, useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {is_resolved} from "./resolved_topic.ts";
import type {Message, Topic} from "./store.ts";
import * as store from "./store.ts";

// The newest messages of the channel, for each topic's latest message.
const MESSAGE_COUNT = 400;

const FILTERS = [
    {id: "latest", label: "filter_latest"},
    {id: "unread", label: "filter_unread"},
    {id: "following", label: "filter_following"},
    {id: "resolved", label: "filter_resolved"},
] as const;
type FilterId = (typeof FILTERS)[number]["id"];

// The "Topics" tab of a channel: every topic, newest first, which can
// be narrowed to the unread, followed or resolved ones.
export function TopicsView({stream_id}: {stream_id: number}) {
    const state = useAppState();
    const [topics, setTopics] = useState<Topic[] | undefined>();
    const [latest, setLatest] = useState(new Map<string, Message>());
    const [failed, setFailed] = useState(false);
    const [filter, setFilter] = useState<FilterId>("latest");

    useEffect(() => {
        void (async () => {
            try {
                const [fetched_topics, messages] = await Promise.all([
                    store.fetch_topics(stream_id),
                    store.fetch_messages(
                        [{operator: "channel", operand: stream_id}],
                        MESSAGE_COUNT,
                    ),
                ]);
                setTopics(fetched_topics);
                setLatest((current) => {
                    const next = new Map(current);
                    for (const message of messages) {
                        next.set(message.subject, message);
                    }
                    return next;
                });
            } catch {
                setFailed(true);
            }
        })();
        return store.on_new_message((message) => {
            if (message.stream_id !== stream_id) {
                return;
            }
            setTopics((current) => [
                {name: message.subject, max_id: message.id},
                ...(current ?? []).filter(
                    (topic) => topic.name !== message.subject,
                ),
            ]);
            setLatest((current) =>
                new Map(current).set(message.subject, message),
            );
        });
    }, [stream_id]);

    const rows = (topics ?? [])
        .map((topic) => ({
            topic,
            unread: count_unread(
                state,
                (c) =>
                    c.type === "channel" &&
                    c.stream_id === stream_id &&
                    c.topic === topic.name,
            ),
        }))
        .filter(({topic, unread}) => {
            if (filter === "unread") {
                return unread > 0;
            }
            if (filter === "following") {
                return (
                    store.topic_visibility_policy(
                        state,
                        stream_id,
                        topic.name,
                    ) === store.TOPIC_FOLLOWED
                );
            }
            if (filter === "resolved") {
                return is_resolved(topic.name);
            }
            return true;
        });
    const channel = channel_name(state, stream_id);

    return (
        <section className="moi-panel">
            <ChatHeader
                avatar={
                    <span className="moi-av sm moi-av-group">
                        {initials(channel)}
                    </span>
                }
                title={`# ${channel}`}
                actions={<AddSubscribersButton stream_id={stream_id} />}
                tabs={{stream_id, active: "topics"}}
            />
            <div className="moi-topic-filters" role="group">
                {FILTERS.map(({id, label}) => (
                    <button
                        key={id}
                        type="button"
                        className="moi-filter"
                        aria-pressed={filter === id}
                        onClick={() => {
                            setFilter(id);
                        }}
                    >
                        {t(label)}
                    </button>
                ))}
            </div>
            {failed && <div className="moi-empty">{t("load_error")}</div>}
            {!failed && topics === undefined && (
                <div className="moi-empty">{t("loading")}</div>
            )}
            {topics !== undefined && rows.length === 0 && (
                <div className="moi-empty">{t("no_topics")}</div>
            )}
            {rows.length > 0 && (
                <div className="moi-convs moi-topic-cards">
                    {rows.map(({topic, unread}) => {
                        const message = latest.get(topic.name);
                        return (
                            <ConversationRow
                                key={topic.name}
                                conversation={{
                                    type: "channel",
                                    stream_id,
                                    topic: topic.name,
                                }}
                                unread={unread}
                                in_channel
                                {...(message !== undefined && {
                                    latest: message,
                                })}
                            />
                        );
                    })}
                </div>
            )}
        </section>
    );
}
