import type {ReactNode} from "react";
import {Fragment, useEffect, useState} from "react";

import {Avatar, initials} from "./Avatar.tsx";
import {CreateChannelDialog} from "./CreateChannelDialog.tsx";
import {CreateTaskDialog, useOpenBoards} from "./CreateTaskDialog.tsx";
import {Emoji} from "./EmojiPicker.tsx";
import {Icon} from "./Icon.tsx";
import type {IconName} from "./Icon.tsx";
import {InviteDialog} from "./InviteDialog.tsx";
import {Menu} from "./Menu.tsx";
import {SearchBox} from "./SearchBox.tsx";
import {
    ChannelNav,
    RealmLogo,
    useCollapsedSections,
    useSettingsItems,
} from "./Sidebar.tsx";
import {StatusDialog} from "./StatusDialog.tsx";
import {channel_name} from "./conversation.ts";
import {format_date_time} from "./format.ts";
import {count_unread, display_names, useAppState} from "./hooks.ts";
import type {MessageKey} from "./i18n.ts";
import {t} from "./i18n.ts";
import {all_unread_count} from "./notifications.ts";
import {
    can_create_multiuse_invite,
    can_create_private_channel,
    can_create_public_channel,
    can_invite_users,
} from "./permissions.ts";
import type {PhoneTab} from "./phone.ts";
import {phone_tab} from "./phone.ts";
import type {Route} from "./route.ts";
import {route_hash} from "./route.ts";
import type {Conversation, Message, State} from "./store.ts";
import * as store from "./store.ts";
import {message_text} from "./task_from_message.ts";
import {status_emoji, status_text} from "./user_status.ts";

const tabs: {tab: PhoneTab; icon: IconName | "me"; label: MessageKey}[] = [
    {tab: "messages", icon: "chat", label: "messages_tab"},
    {tab: "channels", icon: "hash", label: "channels"},
    {tab: "people", icon: "users", label: "people"},
    {tab: "my-tasks", icon: "check", label: "tasks_tab"},
    {tab: "me", icon: "me", label: "phone_me"},
];

export function PhoneTabBar({route}: {route: Route}) {
    const state = useAppState();
    const me = state.users.get(state.user_id);
    const active = phone_tab(route);
    const unread = all_unread_count(state);
    return (
        <nav className="moi-tabbar" aria-label={t("phone_tabs")}>
            {tabs.map(({tab, icon, label}) => (
                <a
                    key={tab}
                    className="moi-tabbar-item"
                    href={route_hash({view: tab})}
                    aria-current={tab === active ? "page" : undefined}
                >
                    {icon === "me" ? (
                        me && (
                            <Avatar
                                user_id={me.user_id}
                                name={me.full_name}
                                url={me.avatar_url}
                                size="xs"
                            />
                        )
                    ) : (
                        <Icon name={icon} size={24} />
                    )}
                    {t(label)}
                    {tab === "messages" && unread > 0 && (
                        <span className="moi-tabbar-count">{unread}</span>
                    )}
                </a>
            ))}
        </nav>
    );
}

// The "+" button at the top of the phone's tabs: everything the user
// may create, then inviting people, as in the phone design.
function NewMenu() {
    const state = useAppState();
    const boards = useOpenBoards();
    const [dialog, setDialog] = useState<"channel" | "task" | "invite">();
    const items: {
        key: string;
        icon: IconName;
        label: MessageKey;
        href?: string;
        open?: "channel" | "task" | "invite";
    }[] = [
        {key: "message", icon: "chat", label: "new_message", href: "#people"},
    ];
    if (can_create_public_channel(state) || can_create_private_channel(state)) {
        items.push({
            key: "channel",
            icon: "hash",
            label: "create_channel",
            open: "channel",
        });
    }
    if (boards !== undefined && boards.length > 0) {
        items.push({
            key: "task",
            icon: "check",
            label: "phone_new_task",
            open: "task",
        });
    }
    if (can_invite_users(state) || can_create_multiuse_invite(state)) {
        items.push({
            key: "invite",
            icon: "user-plus",
            label: "invite_people",
            open: "invite",
        });
    }
    return (
        <>
            <Menu label={t("phone_new")} icon="plus" className="moi-phone-new">
                {items.map((item) =>
                    item.href === undefined ? (
                        <Fragment key={item.key}>
                            {item.key === "invite" && (
                                <hr className="moi-popover-separator" />
                            )}
                            <button
                                className="moi-srow moi-menu-item"
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                    setDialog(item.open);
                                }}
                            >
                                <Icon name={item.icon} />
                                <span className="moi-srow-name">
                                    {t(item.label)}
                                </span>
                            </button>
                        </Fragment>
                    ) : (
                        <a
                            key={item.key}
                            className="moi-srow moi-menu-item"
                            href={item.href}
                            role="menuitem"
                        >
                            <Icon name={item.icon} />
                            <span className="moi-srow-name">
                                {t(item.label)}
                            </span>
                        </a>
                    ),
                )}
            </Menu>
            {dialog === "channel" && (
                <CreateChannelDialog
                    on_close={() => {
                        setDialog(undefined);
                    }}
                />
            )}
            {dialog === "task" && boards !== undefined && boards.length > 0 && (
                <CreateTaskDialog
                    boards={boards}
                    on_close={() => {
                        setDialog(undefined);
                    }}
                />
            )}
            {dialog === "invite" && (
                <InviteDialog
                    on_close={() => {
                        setDialog(undefined);
                    }}
                />
            )}
        </>
    );
}

function PhoneTop({title, logo = false}: {title: string; logo?: boolean}) {
    return (
        <header className="moi-phone-top">
            {logo && <RealmLogo />}
            <h1>{title}</h1>
            <NewMenu />
        </header>
    );
}

// Channels and direct message conversations are each one row on the
// phone's "Tin nhắn" tab, whatever the topic.
function chat_of(conversation: Conversation): Conversation & {key: string} {
    if (conversation.type === "channel") {
        return {...conversation, key: `channel:${conversation.stream_id}`};
    }
    return {...conversation, key: store.conversation_key(conversation)};
}

function in_chat(chat: Conversation, conversation: Conversation): boolean {
    return chat.type === "channel"
        ? conversation.type === "channel" &&
              conversation.stream_id === chat.stream_id
        : store.conversation_key(conversation) === store.conversation_key(chat);
}

type Filter = "all" | "unread" | "mentions" | "starred";

// The old web app's recent conversations view also starts from the
// newest few hundred messages.
const RECENT_MESSAGE_COUNT = 400;

function ChatRow({
    chat,
    latest,
    unread,
}: {
    chat: Conversation;
    latest: Message;
    unread: number;
}) {
    const state = useAppState();
    let avatar: ReactNode;
    let name: string;
    let href: string;
    if (chat.type === "channel") {
        name = `# ${channel_name(state, chat.stream_id)}`;
        avatar = (
            <span className="moi-av md moi-av-group">
                {initials(channel_name(state, chat.stream_id))}
            </span>
        );
        href = route_hash({view: "channel", stream_id: chat.stream_id});
    } else {
        const user = state.users.get(chat.user_ids[0] ?? 0);
        name = display_names(state, chat.user_ids);
        avatar = user && (
            <Avatar
                user_id={user.user_id}
                name={user.full_name}
                url={user.avatar_url}
                size="md"
            />
        );
        href = route_hash({view: "dm", user_ids: chat.user_ids});
    }
    const sender =
        latest.sender_id === state.user_id
            ? t("you")
            : display_names(state, [latest.sender_id]);
    return (
        <a
            className={`moi-conv moi-phone-chat${unread > 0 ? " unread" : ""}`}
            href={href}
        >
            {avatar}
            <span className="moi-conv-name">{name}</span>
            <span className="moi-conv-time">
                {format_date_time(latest.timestamp)}
            </span>
            <span className="moi-conv-preview">
                {sender}: {message_text(latest.content)}
            </span>
            {unread > 0 && <span className="moi-count">{unread}</span>}
        </a>
    );
}

function mention_chats(state: State): Conversation[] {
    return [...state.unread_mentions].flatMap((message_id) => {
        const conversation = state.unread.get(message_id);
        return conversation === undefined ? [] : [conversation];
    });
}

// The phone's first screen: every channel and direct message
// conversation, newest first, as in the phone design.
export function PhoneConversations({route}: {route: Route}) {
    const state = useAppState();
    const [messages, setMessages] = useState<Message[]>();
    const [starred, setStarred] = useState<Message[]>();
    const [failed, setFailed] = useState(false);
    const [filter, setFilter] = useState<Filter>("all");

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

    useEffect(() => {
        if (filter !== "starred" || starred !== undefined) {
            return;
        }
        void (async () => {
            try {
                setStarred(
                    await store.fetch_messages(
                        [{operator: "is", operand: "starred"}],
                        RECENT_MESSAGE_COUNT,
                    ),
                );
            } catch {
                setStarred([]);
            }
        })();
    }, [filter, starred]);

    const latest = new Map<string, {chat: Conversation; message: Message}>();
    const loaded = messages ?? [];
    for (const message of loaded) {
        const chat = chat_of(
            store.message_conversation(message, state.user_id),
        );
        if (
            chat.type === "channel" &&
            state.subscriptions.every(
                ({stream_id}) => stream_id !== chat.stream_id,
            )
        ) {
            continue;
        }
        latest.set(chat.key, {chat, message});
    }
    const mentions = mention_chats(state);
    const starred_chats = (starred ?? []).map((message) =>
        store.message_conversation(message, state.user_id),
    );
    const rows = latest
        .entries()
        .filter(([, {chat}]) => !store.is_dm_with_only_muted_users(state, chat))
        .map(([key, entry]) => ({
            key,
            ...entry,
            unread: count_unread(state, (conversation) =>
                in_chat(entry.chat, conversation),
            ),
        }))
        .toArray();
    const unread_total = rows.reduce((total, {unread}) => total + unread, 0);
    const shown = rows
        .filter(
            ({chat, unread}) =>
                filter === "all" ||
                (filter === "unread" && unread > 0) ||
                (filter === "mentions" &&
                    mentions.some((conversation) =>
                        in_chat(chat, conversation),
                    )) ||
                (filter === "starred" &&
                    starred_chats.some((conversation) =>
                        in_chat(chat, conversation),
                    )),
        )
        .toSorted((a, b) => b.message.id - a.message.id);

    const filters: {id: Filter; label: string}[] = [
        {id: "all", label: t("files_filter_all")},
        {
            id: "unread",
            label: t("phone_filter_unread", {count: unread_total}),
        },
        {
            id: "mentions",
            label: t("phone_filter_mentions", {
                count: state.unread_mentions.size,
            }),
        },
        {id: "starred", label: t("phone_filter_starred")},
    ];

    return (
        <section className="moi-panel moi-phone-screen">
            <PhoneTop title={t("messages_tab")} logo />
            <SearchBox route={route} />
            <div className="moi-phone-filters" role="group">
                {filters.map(({id, label}) => (
                    <button
                        key={id}
                        type="button"
                        className="moi-filter"
                        aria-pressed={filter === id}
                        onClick={() => {
                            setFilter(id);
                        }}
                    >
                        {label}
                    </button>
                ))}
            </div>
            {failed && <div className="moi-empty">{t("load_error")}</div>}
            {!failed && messages === undefined && (
                <div className="moi-empty">{t("loading")}</div>
            )}
            {messages !== undefined && shown.length === 0 && (
                <div className="moi-empty">{t("no_messages")}</div>
            )}
            {shown.length > 0 && (
                <div className="moi-convs">
                    {shown.map(({key, chat, message, unread}) => (
                        <ChatRow
                            key={key}
                            chat={chat}
                            latest={message}
                            unread={unread}
                        />
                    ))}
                </div>
            )}
        </section>
    );
}

// The phone's "Nhóm" tab: the sidebar's channels, where a channel
// opens its topics below it.
export function PhoneChannels({route}: {route: Route}) {
    const [collapsed, toggle_section] = useCollapsedSections();
    const [expanded, setExpanded] = useState<number>();
    const [query, setQuery] = useState("");
    return (
        <section className="moi-panel moi-phone-screen">
            <PhoneTop title={t("channels")} />
            <input
                className="moi-phone-filter"
                type="search"
                value={query}
                placeholder={t("search_channels")}
                aria-label={t("search_channels")}
                onChange={(event) => {
                    setQuery(event.target.value);
                }}
            />
            <nav className="moi-nav">
                <ChannelNav
                    route={route}
                    query={query}
                    collapsed={collapsed}
                    toggle_section={toggle_section}
                    expansion={{
                        stream_id: expanded,
                        toggle(stream_id) {
                            setExpanded(
                                expanded === stream_id ? undefined : stream_id,
                            );
                        },
                    }}
                />
            </nav>
        </section>
    );
}

// The phone's "Tôi" tab: the user's status, and the settings menu's
// items.
export function PhoneMe() {
    const state = useAppState();
    const me = state.users.get(state.user_id);
    const [setting_status, setSettingStatus] = useState(false);
    const {items, dialogs} = useSettingsItems();
    const my_emoji = status_emoji(state, state.user_id);
    const my_status = status_text(state, state.user_id);
    return (
        <section className="moi-panel moi-phone-screen">
            <PhoneTop title={t("phone_me")} />
            {me && (
                <button
                    type="button"
                    className="moi-phone-me"
                    onClick={() => {
                        setSettingStatus(true);
                    }}
                >
                    <Avatar
                        user_id={me.user_id}
                        name={me.full_name}
                        url={me.avatar_url}
                        size="md"
                        presence={store.presence_status(state, me.user_id)}
                    />
                    <span className="moi-me-text">
                        <span className="moi-me-name">{me.full_name}</span>
                        <small>
                            {my_emoji !== undefined && (
                                <Emoji emoji={my_emoji} />
                            )}{" "}
                            {my_status !== ""
                                ? my_status
                                : t(
                                      state.presence_enabled
                                          ? "presence_active"
                                          : "presence_offline",
                                  )}
                        </small>
                    </span>
                    <span className="moi-phone-me-action">
                        {t("set_status")}
                    </span>
                </button>
            )}
            <div className="moi-phone-list">{items}</div>
            {dialogs}
            {setting_status && (
                <StatusDialog
                    on_close={() => {
                        setSettingStatus(false);
                    }}
                />
            )}
        </section>
    );
}
