import {Avatar, initials} from "./Avatar.tsx";
import {Icon} from "./Icon.tsx";
import {channel_name, conversation_route, topic_name} from "./conversation.ts";
import {format_date_time} from "./format.ts";
import {display_names, useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {channel_icon} from "./permissions.ts";
import * as read_flags from "./read_flags.ts";
import {is_resolved} from "./resolved_topic.ts";
import {route_hash} from "./route.ts";
import type {Conversation, Message} from "./store.ts";
import {message_text} from "./task_from_message.ts";

// The task app names a task's topic "#17 Title".
const TASK_TOPIC_RE = /^#\d+ /;

type ConversationRowProps = {
    conversation: Conversation;
    unread: number;
    latest?: Message;
    // Names a channel's conversation by its topic alone, in a list of
    // that channel's topics.
    in_channel?: boolean;
};

export function ConversationRow({
    conversation,
    unread,
    latest,
    in_channel = false,
}: ConversationRowProps) {
    const state = useAppState();

    let avatar;
    let name;
    if (conversation.type === "channel") {
        const channel = channel_name(state, conversation.stream_id);
        if (in_channel) {
            // As in the mockup, a task's topic, named like "#17 …",
            // shows the task icon, and a resolved topic a check mark.
            const is_task = TASK_TOPIC_RE.test(conversation.topic);
            avatar = (
                <span
                    className={
                        is_task ? "moi-topic-icon is-task" : "moi-topic-icon"
                    }
                >
                    <Icon
                        name={
                            is_task || is_resolved(conversation.topic)
                                ? "check"
                                : channel_icon(state, conversation.stream_id)
                        }
                        size={18}
                    />
                </span>
            );
        } else {
            avatar = (
                <span className="moi-av md moi-av-group">
                    {initials(channel)}
                </span>
            );
        }
        name = in_channel
            ? topic_name(conversation.topic)
            : `#${channel} › ${topic_name(conversation.topic)}`;
    } else {
        const user = state.users.get(conversation.user_ids[0] ?? 0);
        avatar =
            user && state.muted_users.has(user.user_id) ? (
                <span className="moi-av md moi-av-group">
                    <Icon name="eye-off" size={18} />
                </span>
            ) : (
                user && (
                    <Avatar
                        user_id={user.user_id}
                        name={user.full_name}
                        url={user.avatar_url}
                        size="md"
                    />
                )
            );
        name = display_names(state, conversation.user_ids);
    }

    // The name links to the conversation and stretches over the row, so
    // that the unread count can be a separate button.
    return (
        <div
            className={`moi-conv${in_channel ? " moi-topic-card" : ""}${unread > 0 ? " unread" : ""}`}
        >
            {avatar}
            <a
                className="moi-conv-name"
                href={route_hash(conversation_route(conversation))}
            >
                {name}
            </a>
            <span className="moi-conv-time">
                {latest !== undefined && format_date_time(latest.timestamp)}
            </span>
            <span className="moi-conv-preview">
                {latest !== undefined &&
                    (in_channel
                        ? `${display_names(state, [latest.sender_id])}: ${message_text(latest.content)}`
                        : display_names(state, [latest.sender_id]))}
            </span>
            {unread > 0 && (
                <button
                    className="moi-count"
                    type="button"
                    title={t("mark_as_read")}
                    aria-label={`${t("unread_count", {count: unread})}. ${t("mark_as_read")}`}
                    onClick={() => {
                        void (conversation.type === "channel"
                            ? read_flags.mark_topic_as_read(
                                  conversation.stream_id,
                                  conversation.topic,
                              )
                            : read_flags.mark_dm_as_read(
                                  state,
                                  conversation.user_ids,
                              ));
                    }}
                >
                    {unread}
                </button>
            )}
        </div>
    );
}
