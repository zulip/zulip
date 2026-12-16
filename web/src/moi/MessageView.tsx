import {Fragment, useEffect, useLayoutEffect, useRef, useState} from "react";

import {AddSubscribersButton} from "./AddSubscribersDialog.tsx";
import {AssistantShortcuts} from "./AssistantShortcuts.tsx";
import {Avatar, initials} from "./Avatar.tsx";
import {ChatHeader, DmSearchButton} from "./ChatHeader.tsx";
import {Composer} from "./Composer.tsx";
import type {ComposeTarget} from "./Composer.tsx";
import {
    EditHistoryDialog,
    can_view_edit_history,
} from "./EditHistoryDialog.tsx";
import {Icon} from "./Icon.tsx";
import {MessageActions} from "./MessageActions.tsx";
import {MessageEditor} from "./MessageEditor.tsx";
import {MessageContent} from "./MessageWidget.tsx";
import type {PropagateMode} from "./MoveMessageDialog.tsx";
import {Reactions} from "./Reactions.tsx";
import {ScrollToDateDialog} from "./ScrollToDateDialog.tsx";
import {split_search_scope} from "./SearchBox.tsx";
import {FollowTopicButton} from "./TopicPolicy.tsx";
import {ApiError, api_error_message} from "./api.ts";
import {is_assistant} from "./assistant.ts";
import {channel_name, conversation_route, topic_name} from "./conversation.ts";
import {show_feedback} from "./feedback.ts";
import {day_key, format_day, format_exact_time, format_time} from "./format.ts";
import {display_names, useAppState, user_names} from "./hooks.ts";
import {t} from "./i18n.ts";
import {
    can_resolve_topics,
    channel_icon,
    compose_blocked_reason,
} from "./permissions.ts";
import {media_preview_size_em} from "./postprocess_content.ts";
import {apply_reaction_event} from "./reactions.ts";
import * as read_flags from "./read_flags.ts";
import {is_resolved, toggle_resolved} from "./resolved_topic.ts";
import type {Route} from "./route.ts";
import {route_hash} from "./route.ts";
import {parse_search} from "./search.ts";
import type {Conversation, Message, State} from "./store.ts";
import * as store from "./store.ts";
import {MAX_TYPISTS_SHOWN, useTypists} from "./typing.ts";
import {open_user_card} from "./user_card.ts";

const MESSAGE_COUNT = 100;

export type MessageListRoute = Exclude<
    Route,
    {
        view:
            | "inbox"
            | "messages"
            | "channels"
            | "me"
            | "recent"
            | "people"
            | "photos"
            | "scheduled"
            | "reminders"
            | "settings"
            | "topics"
            | "files"
            | "tasks"
            | "my-tasks";
    }
>;

function api_narrow(route: MessageListRoute, my_user_id: number): object[] {
    switch (route.view) {
        case "feed":
            return [{operator: "in", operand: "home"}];
        case "mentions":
            return [{operator: "is", operand: "mentioned"}];
        case "starred":
            return [{operator: "is", operand: "starred"}];
        case "reactions":
            return [
                {operator: "has", operand: "reaction"},
                {operator: "sender", operand: my_user_id},
            ];
        case "dm":
            return [{operator: "dm", operand: route.user_ids}];
        case "search":
            return parse_search(route.query, my_user_id);
    }
    const narrow: object[] = [{operator: "channel", operand: route.stream_id}];
    if (route.topic !== undefined) {
        narrow.push({operator: "topic", operand: route.topic});
    }
    return narrow;
}

// Like the old web app's Filter.excludes_muted_users: views of a
// muted user's messages still show them.
function excludes_muted_users(
    route: MessageListRoute,
    my_user_id: number,
): boolean {
    if (route.view === "dm" || route.view === "starred") {
        return false;
    }
    if (route.view !== "search") {
        return true;
    }
    return parse_search(route.query, my_user_id).every(
        ({operator, operand, negated}) =>
            !(
                ["dm", "dm-including", "sender"].includes(operator) ||
                (!negated &&
                    operator === "is" &&
                    ["starred", "muted"].includes(String(operand))) ||
                (negated && operator === "in" && operand === "home")
            ),
    );
}

// Whether a newly sent message belongs at the bottom of the view. New
// messages have no reactions and are not starred yet.
function matches_route(
    message: Message,
    route: MessageListRoute,
    state: State,
): boolean {
    const conversation = store.message_conversation(message, state.user_id);
    if (route.view === "feed") {
        return store.is_unmuted_conversation(state, conversation);
    }
    if (route.view === "mentions") {
        return store.is_mention(message.flags ?? []);
    }
    // Like the old web app, search results are not updated live.
    if (
        route.view === "starred" ||
        route.view === "reactions" ||
        route.view === "search"
    ) {
        return false;
    }
    const my_user_id = state.user_id;
    if (route.view === "dm") {
        return (
            conversation.type === "dm" &&
            conversation.user_ids.join(",") ===
                store.dm_user_ids(route.user_ids, my_user_id).join(",")
        );
    }
    return (
        conversation.type === "channel" &&
        conversation.stream_id === route.stream_id &&
        (route.topic === undefined || conversation.topic === route.topic)
    );
}

// The move dialog first offers to move what the old web app offers:
// the whole topic from its first message, only the message if it is
// the last one, and otherwise the message and those after it.
function move_mode(
    route: MessageListRoute,
    messages: Message[],
    index: number,
): PropagateMode {
    if (route.view !== "channel" || route.topic === undefined) {
        return "change_one";
    }
    if (index === messages.length - 1) {
        return "change_one";
    }
    // Only the newest messages are loaded, so the first one shown is
    // the topic's first only if fewer than were asked for came back.
    if (index === 0 && messages.length < MESSAGE_COUNT) {
        return "change_all";
    }
    return "change_later";
}

function ResolveTopicButton({
    stream_id,
    topic,
    message_id,
}: {
    stream_id: number;
    topic: string;
    message_id: number | undefined;
}) {
    const state = useAppState();
    const [working, setWorking] = useState(false);
    const subscription = state.subscriptions.find(
        (s) => s.stream_id === stream_id,
    );
    if (
        subscription === undefined ||
        message_id === undefined ||
        !can_resolve_topics(state, subscription)
    ) {
        return null;
    }
    const resolved = is_resolved(topic);
    return (
        <button
            type="button"
            className="moi-filter"
            aria-pressed={resolved}
            disabled={working}
            onClick={() => {
                setWorking(true);
                void (async () => {
                    try {
                        await toggle_resolved(message_id, topic);
                    } catch (error) {
                        show_feedback({
                            title: t("resolve_error"),
                            text: api_error_message(error) ?? "",
                        });
                        setWorking(false);
                    }
                })();
            }}
        >
            {resolved ? t("mark_unresolved") : `✓ ${t("mark_resolved")}`}
        </button>
    );
}

// "Edited" or "Moved", which opens the message's history when the
// organization lets users see it, as in the old web app.
function EditedLabel({
    message,
    on_show_history,
}: {
    message: Message;
    on_show_history: () => void;
}) {
    const state = useAppState();
    const label =
        message.last_edit_timestamp === undefined ? t("moved") : t("edited");
    if (!can_view_edit_history(state, message)) {
        return <span className="moi-edited">{label}</span>;
    }
    return (
        <button
            type="button"
            className="moi-edited"
            title={t("edit_history")}
            onClick={on_show_history}
        >
            {label}
        </button>
    );
}

// Consecutive messages from one sender within five minutes share one
// avatar and name, as in the old web app.
const GROUP_SECONDS = 5 * 60;

const feed_view_headers = {
    feed: {icon: "feed", title: "combined_feed", empty: "no_messages"},
    mentions: {icon: "at", title: "mentions", empty: "mentions_empty"},
    reactions: {icon: "smile", title: "reactions", empty: "reactions_empty"},
    starred: {icon: "star", title: "starred_messages", empty: "starred_empty"},
} as const;

function ConversationLabel({
    state,
    conversation,
    show_channel,
}: {
    state: State;
    conversation: Conversation;
    show_channel: boolean;
}) {
    let label;
    if (conversation.type === "dm") {
        label = t("dm_with", {
            names: display_names(state, conversation.user_ids),
        });
    } else if (show_channel) {
        label = `# ${channel_name(state, conversation.stream_id)} › ${topic_name(conversation.topic)}`;
    } else {
        label = `# ${topic_name(conversation.topic)}`;
    }
    return (
        <a
            className="moi-topic-label"
            href={route_hash(conversation_route(conversation))}
        >
            {label}
        </a>
    );
}

export function MessageView({
    route,
    panel = false,
}: {
    route: MessageListRoute;
    // Shown beside the channel's messages, as the thread of a topic.
    panel?: boolean;
}) {
    const state = useAppState();
    const [messages, setMessages] = useState<Message[] | undefined>();
    const [failed, setFailed] = useState(false);
    const list_ref = useRef<HTMLDivElement>(null);
    const typists = useTypists(route, state.user_id);
    const [editing, setEditing] = useState<{
        message_id: number;
        read_only: boolean;
    }>();
    const editing_id = editing?.message_id;
    const [history_message, setHistoryMessage] = useState<Message>();
    // Like the old web app, after "Mark as unread from here" the view
    // stops marking messages as read until the user leaves it.
    const [reading_prevented, setReadingPrevented] = useState(false);
    // Messages from muted users that the user chose to show.
    const [revealed_ids, setRevealedIds] = useState(new Set<number>());
    // The day, like "2026-12-03", that the user jumped to; the view then
    // shows the messages from that day on instead of the newest ones.
    const [anchor_date, setAnchorDate] = useState<string>();
    const [choosing_date, setChoosingDate] = useState<number>();
    const preview_size_em = media_preview_size_em(state.media);
    useEffect(() => {
        document.documentElement.style.setProperty(
            "--media-preview-max-height",
            `${preview_size_em}em`,
        );
    }, [preview_size_em]);

    useEffect(() => {
        void (async () => {
            try {
                setMessages(
                    anchor_date === undefined
                        ? await store.fetch_messages(
                              api_narrow(route, state.user_id),
                              MESSAGE_COUNT,
                          )
                        : await store.fetch_messages_from_date(
                              api_narrow(route, state.user_id),
                              anchor_date,
                              MESSAGE_COUNT,
                          ),
                );
            } catch (error) {
                // Like the old web app, a narrow the server rejects,
                // such as a search for an unknown user, shows as empty.
                if (error instanceof ApiError && error.status === 400) {
                    setMessages([]);
                } else {
                    setFailed(true);
                }
            }
        })();
        const stop_new_messages = store.on_new_message((message) => {
            // Viewing an earlier day, the newest messages aren't shown.
            if (
                anchor_date === undefined &&
                matches_route(message, route, state)
            ) {
                setMessages((current) => current && [...current, message]);
            }
        });
        const stop_submessages = store.on_submessage((submessage) => {
            setMessages((current) =>
                current?.map((message) =>
                    message.id === submessage.message_id &&
                    message.submessages.every(({id}) => id !== submessage.id)
                        ? {
                              ...message,
                              submessages: [...message.submessages, submessage],
                          }
                        : message,
                ),
            );
        });
        const stop_updates = store.on_message_update((update) => {
            const ids = new Set(update.message_ids);
            if (update.type === "delete") {
                setMessages((current) =>
                    current?.filter((message) => !ids.has(message.id)),
                );
                return;
            }
            if (update.type === "flag") {
                setMessages((current) =>
                    current?.map((message) => {
                        if (!ids.has(message.id)) {
                            return message;
                        }
                        const flags = (message.flags ?? []).filter(
                            (flag) => flag !== update.flag,
                        );
                        return {
                            ...message,
                            flags:
                                update.op === "add"
                                    ? [...flags, update.flag]
                                    : flags,
                        };
                    }),
                );
                return;
            }
            if (update.type === "reaction") {
                setMessages((current) =>
                    current?.map((message) =>
                        ids.has(message.id)
                            ? {
                                  ...message,
                                  reactions: apply_reaction_event(
                                      message.reactions,
                                      update.op,
                                      update.reaction,
                                  ),
                              }
                            : message,
                    ),
                );
                return;
            }
            // Like the old web app, the view of a topic whose messages
            // all move follows them.
            const {move} = update;
            if (
                move?.propagate_mode === "change_all" &&
                route.view === "channel" &&
                route.topic !== undefined &&
                route.stream_id === move.from.stream_id &&
                route.topic.toLowerCase() === move.from.topic.toLowerCase()
            ) {
                window.location.hash = route_hash({
                    view: "channel",
                    stream_id: move.to.stream_id,
                    topic: move.to.topic,
                });
                return;
            }
            setMessages((current) =>
                current
                    ?.map((message) =>
                        ids.has(message.id)
                            ? {...message, ...update.changes}
                            : message,
                    )
                    // Messages moved out of a channel or topic view
                    // leave it.
                    .filter(
                        (message) =>
                            !ids.has(message.id) ||
                            route.view !== "channel" ||
                            matches_route(message, route, state),
                    ),
            );
        });
        return () => {
            stop_new_messages();
            stop_submessages();
            stop_updates();
        };
        // The route is the component's key, so it never changes.
    }, [anchor_date]);

    const auto_read =
        !reading_prevented &&
        read_flags.can_mark_read_automatically(
            route,
            state.web_mark_read_on_scroll_policy,
        );
    // Like the old web app, the view's messages are marked as read once
    // the latest one is on screen while the window has focus.
    function mark_seen_as_read(): void {
        const list = list_ref.current;
        const last = list?.lastElementChild;
        if (
            !auto_read ||
            messages === undefined ||
            list === null ||
            last === null ||
            last === undefined ||
            !document.hasFocus() ||
            document.visibilityState !== "visible" ||
            last.getBoundingClientRect().top >=
                list.getBoundingClientRect().bottom
        ) {
            return;
        }
        const unread_ids = messages
            .filter((message) => state.unread.has(message.id))
            .map((message) => message.id);
        if (unread_ids.length > 0) {
            read_flags.mark_messages_as_read(unread_ids);
        }
    }
    // Listeners call the latest render's function.
    const mark_seen_as_read_ref = useRef(mark_seen_as_read);
    mark_seen_as_read_ref.current = mark_seen_as_read;

    useEffect(() => {
        function on_focus(): void {
            mark_seen_as_read_ref.current();
        }
        window.addEventListener("focus", on_focus);
        document.addEventListener("visibilitychange", on_focus);
        return () => {
            window.removeEventListener("focus", on_focus);
            document.removeEventListener("visibilitychange", on_focus);
        };
    }, []);

    useLayoutEffect(() => {
        const list = list_ref.current;
        if (list !== null) {
            list.scrollTop = anchor_date === undefined ? list.scrollHeight : 0;
        }
        mark_seen_as_read_ref.current();
    }, [messages]);

    const shown_messages =
        messages !== undefined && excludes_muted_users(route, state.user_id)
            ? messages.filter(
                  (message) =>
                      !store.is_dm_with_only_muted_users(
                          state,
                          store.message_conversation(message, state.user_id),
                      ),
              )
            : messages;

    // Each topic's first message shown here gets a button that opens
    // the topic's replies, counted among the messages loaded.
    const threads = new Map<
        string,
        {
            first_id: number;
            count: number;
            last_timestamp: number;
            user_ids: number[];
        }
    >();
    if (!panel && route.view !== "dm" && shown_messages !== undefined) {
        for (const message of shown_messages) {
            const conversation = store.message_conversation(
                message,
                state.user_id,
            );
            if (conversation.type !== "channel") {
                continue;
            }
            const key = store.conversation_key(conversation);
            const thread = threads.get(key) ?? {
                first_id: message.id,
                count: 0,
                last_timestamp: message.timestamp,
                user_ids: [],
            };
            thread.count += 1;
            thread.last_timestamp = message.timestamp;
            if (!thread.user_ids.includes(message.sender_id)) {
                thread.user_ids.push(message.sender_id);
            }
            threads.set(key, thread);
        }
    }

    let avatar;
    let title;
    let subtitle;
    let empty_text = t("no_messages");
    if (route.view === "search") {
        avatar = (
            <span className="moi-av sm moi-av-group">
                <Icon name="search" size={18} />
            </span>
        );
        const {scope, rest} = split_search_scope(route.query, state);
        title = rest === "" ? scope?.label : rest;
        subtitle =
            scope === undefined
                ? t("search_results")
                : t("search_results_in", {name: scope.label});
        empty_text = t("no_search_results");
    } else if (route.view !== "dm" && route.view !== "channel") {
        const header = feed_view_headers[route.view];
        avatar = (
            <span className="moi-av sm moi-av-group">
                <Icon name={header.icon} size={18} />
            </span>
        );
        title = t(header.title);
        empty_text = t(header.empty);
    } else if (route.view === "dm") {
        const user = state.users.get(route.user_ids[0] ?? 0);
        avatar =
            user && state.muted_users.has(user.user_id) ? (
                <span className="moi-av sm moi-av-group">
                    <Icon name="eye-off" size={16} />
                </span>
            ) : (
                user && (
                    <Avatar
                        user_id={user.user_id}
                        name={user.full_name}
                        url={user.avatar_url}
                    />
                )
            );
        title = display_names(state, route.user_ids);
        if (route.user_ids.length === 1 && user?.is_bot === true) {
            title = (
                <>
                    {title} <span className="moi-tag">BOT</span>
                </>
            );
            if (is_assistant(user)) {
                subtitle = t("assistant_description");
            }
        }
    } else {
        const channel = channel_name(state, route.stream_id);
        avatar = (
            <span className="moi-av sm moi-av-group">{initials(channel)}</span>
        );
        title = `# ${channel}`;
        if (route.topic !== undefined) {
            subtitle = topic_name(route.topic);
        }
    }

    const dm_user =
        route.view === "dm" && route.user_ids.length === 1
            ? state.users.get(route.user_ids[0]!)
            : undefined;
    const is_bot_chat = dm_user?.is_bot === true;
    const assistant_id = is_assistant(dm_user) ? dm_user!.user_id : undefined;

    let compose_target: ComposeTarget | undefined;
    if (route.view === "channel") {
        compose_target = {
            type: "channel",
            stream_id: route.stream_id,
            ...(route.topic !== undefined && {topic: route.topic}),
        };
    } else if (route.view === "dm") {
        compose_target = {type: "dm", user_ids: route.user_ids};
    }
    const compose_blocked =
        compose_target && compose_blocked_reason(state, compose_target);

    return (
        <section className="moi-panel">
            {panel && route.view === "channel" && route.topic !== undefined ? (
                <>
                    <header className="moi-thread-head">
                        <a
                            className="moi-iconbtn moi-topic-back"
                            href={route_hash({
                                view: "channel",
                                stream_id: route.stream_id,
                            })}
                            aria-label={t("close_topic")}
                            title={t("close_topic")}
                        >
                            <Icon name="back" size={18} />
                        </a>
                        <Icon
                            name={channel_icon(state, route.stream_id)}
                            size={20}
                        />
                        <div className="moi-head-text">
                            <h2>{topic_name(route.topic)}</h2>
                            <div className="moi-head-sub">
                                {`# ${channel_name(state, route.stream_id)}`}
                                {shown_messages !== undefined &&
                                    ` · ${t("topic_messages", {count: shown_messages.length})} · ${t(
                                        "topic_people",
                                        {
                                            count: new Set(
                                                shown_messages.map(
                                                    (message) =>
                                                        message.sender_id,
                                                ),
                                            ).size,
                                        },
                                    )}`}
                            </div>
                        </div>
                    </header>
                    <div className="moi-thread-meta">
                        <FollowTopicButton
                            stream_id={route.stream_id}
                            topic={route.topic}
                        />
                        <ResolveTopicButton
                            stream_id={route.stream_id}
                            topic={route.topic}
                            message_id={messages?.at(-1)?.id}
                        />
                    </div>
                </>
            ) : (
                <ChatHeader
                    avatar={avatar}
                    title={title}
                    actions={
                        route.view === "dm" ? (
                            <DmSearchButton user_ids={route.user_ids} />
                        ) : (
                            route.view === "channel" && (
                                <>
                                    {route.topic !== undefined && (
                                        <ResolveTopicButton
                                            stream_id={route.stream_id}
                                            topic={route.topic}
                                            message_id={messages?.at(-1)?.id}
                                        />
                                    )}
                                    <AddSubscribersButton
                                        stream_id={route.stream_id}
                                    />
                                </>
                            )
                        )
                    }
                    // A chat with a bot has only its messages, as the
                    // phone design's chat with Trợ lý shows.
                    {...((route.view === "channel" ||
                        (route.view === "dm" && !is_bot_chat)) && {
                        tabs: {
                            stream_id:
                                route.view === "channel"
                                    ? route.stream_id
                                    : undefined,
                            active: "messages" as const,
                        },
                    })}
                    {...(subtitle !== undefined && {subtitle})}
                />
            )}
            {anchor_date !== undefined && (
                <div className="moi-date-banner">
                    {t("viewing_from_date", {
                        date: format_day(Date.parse(anchor_date) / 1000),
                    })}
                    <button
                        type="button"
                        className="moi-compose-notice-button"
                        onClick={() => {
                            setMessages(undefined);
                            setAnchorDate(undefined);
                        }}
                    >
                        {t("back_to_newest")}
                    </button>
                </div>
            )}
            <div
                className="moi-stream"
                ref={list_ref}
                onScroll={() => {
                    mark_seen_as_read();
                }}
            >
                {failed && <div className="moi-empty">{t("load_error")}</div>}
                {!failed && messages === undefined && (
                    <div className="moi-empty">{t("loading")}</div>
                )}
                {shown_messages?.length === 0 && (
                    <div className="moi-empty">{empty_text}</div>
                )}
                {shown_messages?.map((message, index) => {
                    const previous = shown_messages[index - 1];
                    const conversation = store.message_conversation(
                        message,
                        state.user_id,
                    );
                    const new_day =
                        previous === undefined ||
                        day_key(previous.timestamp) !==
                            day_key(message.timestamp);
                    const continues_group =
                        !new_day &&
                        previous.sender_id === message.sender_id &&
                        store.conversation_key(
                            store.message_conversation(previous, state.user_id),
                        ) === store.conversation_key(conversation) &&
                        message.timestamp - previous.timestamp < GROUP_SECONDS;
                    const is_mine = message.sender_id === state.user_id;
                    // Like the old web app, a muted user's message shows
                    // no sender, content, reactions or mention highlight
                    // until revealed.
                    const is_hidden =
                        state.muted_users.has(message.sender_id) &&
                        !revealed_ids.has(message.id);
                    // Views of more than one conversation label each
                    // group of messages with its conversation.
                    const show_conversation =
                        !continues_group &&
                        route.view !== "dm" &&
                        (route.view !== "channel" || route.topic === undefined);
                    const row_classes = [
                        "moi-row",
                        is_mine ? "mine" : "",
                        message.reactions.length > 0 && !is_hidden
                            ? "has-react"
                            : "",
                        store.is_mention(message.flags ?? []) && !is_hidden
                            ? "mention"
                            : "",
                    ];
                    return (
                        <Fragment key={message.id}>
                            {new_day && (
                                <button
                                    type="button"
                                    className="moi-day"
                                    title={t("scroll_to_date")}
                                    onClick={() => {
                                        setChoosingDate(message.timestamp);
                                    }}
                                >
                                    {format_day(message.timestamp)}
                                </button>
                            )}
                            <div className={row_classes.join(" ").trim()}>
                                {!is_mine &&
                                    (continues_group ? (
                                        <span className="moi-row-spacer" />
                                    ) : is_hidden ? (
                                        <span className="moi-av sm moi-av-group">
                                            <Icon name="eye-off" size={16} />
                                        </span>
                                    ) : (
                                        <button
                                            type="button"
                                            className="moi-who-button"
                                            aria-label={t("view_profile", {
                                                name: message.sender_full_name,
                                            })}
                                            onClick={() => {
                                                open_user_card(
                                                    message.sender_id,
                                                );
                                            }}
                                        >
                                            <Avatar
                                                user_id={message.sender_id}
                                                name={message.sender_full_name}
                                                url={message.avatar_url}
                                            />
                                        </button>
                                    ))}
                                <div className="moi-bubble">
                                    {!is_mine && !continues_group && (
                                        <div className="moi-who">
                                            {is_hidden ? (
                                                t("muted_user")
                                            ) : (
                                                <button
                                                    type="button"
                                                    className="moi-who-button"
                                                    onClick={() => {
                                                        open_user_card(
                                                            message.sender_id,
                                                        );
                                                    }}
                                                >
                                                    {message.sender_full_name}
                                                </button>
                                            )}
                                            {!is_hidden &&
                                                state.users.get(
                                                    message.sender_id,
                                                )?.is_bot === true && (
                                                    <span className="moi-tag">
                                                        BOT
                                                    </span>
                                                )}
                                        </div>
                                    )}
                                    {show_conversation && (
                                        <ConversationLabel
                                            state={state}
                                            conversation={conversation}
                                            show_channel={
                                                route.view !== "channel"
                                            }
                                        />
                                    )}
                                    {is_hidden ? (
                                        <p className="moi-muted-notice">
                                            {t("muted_message_notice")}{" "}
                                            <button
                                                type="button"
                                                className="moi-expander"
                                                aria-label={t(
                                                    "reveal_muted_message",
                                                )}
                                                onClick={() => {
                                                    setRevealedIds((current) =>
                                                        new Set(current).add(
                                                            message.id,
                                                        ),
                                                    );
                                                }}
                                            >
                                                {t("reveal")}
                                            </button>
                                        </p>
                                    ) : editing_id === message.id ? (
                                        <MessageEditor
                                            message={message}
                                            read_only={
                                                editing?.read_only ?? false
                                            }
                                            on_done={() => {
                                                setEditing(undefined);
                                            }}
                                        />
                                    ) : message.flags?.includes("collapsed") ? (
                                        <button
                                            type="button"
                                            className="moi-expander"
                                            onClick={() => {
                                                void store.update_message_flag(
                                                    [message.id],
                                                    "collapsed",
                                                    "remove",
                                                );
                                            }}
                                        >
                                            {t("show_more")}
                                        </button>
                                    ) : (
                                        <MessageContent message={message} />
                                    )}
                                    {(() => {
                                        const thread = threads.get(
                                            store.conversation_key(
                                                conversation,
                                            ),
                                        );
                                        if (
                                            thread === undefined ||
                                            thread.first_id !== message.id ||
                                            thread.count < 2 ||
                                            is_hidden
                                        ) {
                                            return null;
                                        }
                                        const replies = thread.count - 1;
                                        return (
                                            <a
                                                className="moi-thread-chip"
                                                href={route_hash(
                                                    conversation_route(
                                                        conversation,
                                                    ),
                                                )}
                                            >
                                                <span className="moi-faces">
                                                    {thread.user_ids
                                                        .slice(0, 3)
                                                        .map((user_id) => {
                                                            const user =
                                                                state.users.get(
                                                                    user_id,
                                                                );
                                                            return (
                                                                user && (
                                                                    <Avatar
                                                                        key={
                                                                            user_id
                                                                        }
                                                                        user_id={
                                                                            user_id
                                                                        }
                                                                        name={
                                                                            user.full_name
                                                                        }
                                                                        url={
                                                                            user.avatar_url
                                                                        }
                                                                        size="xs"
                                                                    />
                                                                )
                                                            );
                                                        })}
                                                </span>
                                                {t(
                                                    replies === 1
                                                        ? "replies_one"
                                                        : "replies_other",
                                                    {count: replies},
                                                )}
                                                <span className="moi-thread-last">
                                                    {` · ${t("latest_reply_at", {time: format_time(thread.last_timestamp)})}`}
                                                </span>
                                            </a>
                                        );
                                    })()}
                                    <div className="moi-foot">
                                        {state.starred.has(message.id) && (
                                            <span
                                                className="moi-starred"
                                                role="img"
                                                aria-label={t("starred")}
                                                title={t("starred")}
                                            >
                                                <Icon name="star" size={12} />
                                            </span>
                                        )}
                                        {(message.last_edit_timestamp !==
                                            undefined ||
                                            message.last_moved_timestamp !==
                                                undefined) && (
                                            <EditedLabel
                                                message={message}
                                                on_show_history={() => {
                                                    setHistoryMessage(message);
                                                }}
                                            />
                                        )}
                                        <time
                                            dateTime={new Date(
                                                message.timestamp * 1000,
                                            ).toISOString()}
                                            title={format_exact_time(
                                                message.timestamp,
                                            )}
                                        >
                                            {format_time(message.timestamp)}
                                        </time>
                                    </div>
                                    {message.reactions.length > 0 &&
                                        !is_hidden && (
                                            <Reactions message={message} />
                                        )}
                                    {editing_id !== message.id &&
                                        !is_hidden && (
                                            <MessageActions
                                                message={message}
                                                move_mode={move_mode(
                                                    route,
                                                    shown_messages,
                                                    index,
                                                )}
                                                on_edit={(read_only) => {
                                                    setEditing({
                                                        message_id: message.id,
                                                        read_only,
                                                    });
                                                }}
                                                on_hide={
                                                    state.muted_users.has(
                                                        message.sender_id,
                                                    )
                                                        ? () => {
                                                              setRevealedIds(
                                                                  (current) => {
                                                                      const ids =
                                                                          new Set(
                                                                              current,
                                                                          );
                                                                      ids.delete(
                                                                          message.id,
                                                                      );
                                                                      return ids;
                                                                  },
                                                              );
                                                          }
                                                        : undefined
                                                }
                                                on_mark_unread={() => {
                                                    setReadingPrevented(true);
                                                    void read_flags.mark_as_unread_from_here(
                                                        api_narrow(
                                                            route,
                                                            state.user_id,
                                                        ),
                                                        shown_messages
                                                            .slice(index)
                                                            .map(({id}) => id),
                                                    );
                                                }}
                                            />
                                        )}
                                </div>
                            </div>
                        </Fragment>
                    );
                })}
            </div>
            {choosing_date !== undefined && (
                <ScrollToDateDialog
                    timestamp={choosing_date}
                    on_choose={(date) => {
                        setChoosingDate(undefined);
                        setMessages(undefined);
                        setAnchorDate(date);
                    }}
                    on_close={() => {
                        setChoosingDate(undefined);
                    }}
                />
            )}
            {history_message !== undefined && (
                <EditHistoryDialog
                    message={history_message}
                    on_close={() => {
                        setHistoryMessage(undefined);
                    }}
                />
            )}
            {typists.length > 0 && (
                <ul className="moi-typing" aria-live="polite">
                    {typists.length > MAX_TYPISTS_SHOWN ? (
                        <li>{t("several_typing")}</li>
                    ) : (
                        typists.map((user_id) => (
                            <li key={user_id}>
                                {t("user_typing", {
                                    name: user_names(state, [user_id]),
                                })}
                            </li>
                        ))
                    )}
                </ul>
            )}
            {assistant_id !== undefined && compose_blocked === undefined && (
                <AssistantShortcuts
                    assistant_id={assistant_id}
                    latest={messages?.at(-1)}
                />
            )}
            {compose_target !== undefined &&
                (compose_blocked === undefined ? (
                    <Composer target={compose_target} />
                ) : (
                    <div className="moi-compose-notice moi-compose-blocked">
                        <Icon name="lock" size={16} />
                        {t(compose_blocked)}
                    </div>
                ))}
        </section>
    );
}
