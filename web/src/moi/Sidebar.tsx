import type {ReactNode} from "react";
import {useEffect, useRef, useState} from "react";

import {AISettingsDialog} from "./AISettingsDialog.tsx";
import {Avatar, initials} from "./Avatar.tsx";
import {
    BrowseChannelsDialog,
    ChannelPropertyMenuItems,
    LeaveChannelDialog,
    leave_channel,
} from "./ChannelMembership.tsx";
import {ChannelSettingsDialog} from "./ChannelSettingsDialog.tsx";
import {CreateChannelDialog} from "./CreateChannelDialog.tsx";
import {DeleteTopicDialog, can_delete_topic} from "./DeleteTopicDialog.tsx";
import {Dialog} from "./Dialog.tsx";
import type {IconName} from "./Icon.tsx";
import {Icon} from "./Icon.tsx";
import {CopyLinkMenuItem, Menu, useDismiss} from "./Menu.tsx";
import {MoveMessageDialog} from "./MoveMessageDialog.tsx";
import {SnippetsPanel} from "./SavedSnippets.tsx";
import {SearchBox} from "./SearchBox.tsx";
import {StatusDialog} from "./StatusDialog.tsx";
import {TaskNotificationsDialog} from "./TaskNotificationsDialog.tsx";
import {TopicPolicyMenuItems} from "./TopicPolicy.tsx";
import {get_csrf_token} from "./api.ts";
import {is_assistant} from "./assistant.ts";
import type {ChannelSection} from "./channel_sections.ts";
import {
    COLLAPSED_SECTIONS_KEY,
    channel_sections,
    load_collapsed_sections,
} from "./channel_sections.ts";
import {topic_name} from "./conversation.ts";
import {count_unread, useAppState, user_names} from "./hooks.ts";
import {t} from "./i18n.ts";
import {
    ROLE_GUEST,
    can_create_private_channel,
    can_create_public_channel,
    can_move_topics_in_channel,
    is_admin,
} from "./permissions.ts";
import {conversation_url} from "./quote.ts";
import * as read_flags from "./read_flags.ts";
import type {Route} from "./route.ts";
import {route_hash} from "./route.ts";
import {
    channels_url,
    organization_settings_url,
    settings_url,
    user_groups_url,
    users_url,
} from "./settings_link.ts";
import type {Message, State, Subscription, Topic} from "./store.ts";
import * as store from "./store.ts";
import * as tasks from "./tasks.ts";

// The open channel lists only its newest few topics in the sidebar.
const SIDEBAR_TOPIC_COUNT = 3;

function UnreadCount({
    count,
    quiet = false,
    masked = false,
}: {
    count: number;
    quiet?: boolean;
    masked?: boolean;
}) {
    if (count === 0) {
        return null;
    }
    if (masked) {
        return <span className="moi-dot" />;
    }
    return <span className={`moi-count${quiet ? " quiet" : ""}`}>{count}</span>;
}

// The old web app shows the newest 8 direct message conversations,
// then older ones with unread messages up to 15 in all; the rest are
// behind "More conversations".
const DM_COUNT = 8;
const DM_COUNT_WITH_UNREAD = 15;

// Values of the user's settings, as in the API.
const UNREAD_COUNTS_UNMUTED_CHANNELS = 2;
const UNREAD_COUNTS_NO_CHANNELS = 3;

// Sections with only muted or inactive channels start collapsed, and
// show those channels when expanded.
function has_only_hidden_channels(section: ChannelSection): boolean {
    return section.id !== "pinned" && section.visible.length === 0;
}

type ChannelUnread = {
    count: number;
    // Shown faded: unread messages only in muted topics.
    faded: boolean;
    masked: boolean;
    mention: "none" | "unmuted" | "muted";
};

// Follows the old web app's rules for the unread count and mention
// marker of a channel in the left sidebar.
function channel_unread(
    state: State,
    subscription: Subscription,
): ChannelUnread {
    let unmuted_count = 0;
    let muted_count = 0;
    let unmuted_mention = false;
    let muted_mention = false;
    for (const [message_id, conversation] of state.unread) {
        if (
            conversation.type !== "channel" ||
            conversation.stream_id !== subscription.stream_id
        ) {
            continue;
        }
        const is_unmuted = store.is_unmuted_conversation(state, conversation);
        const is_mention = state.unread_mentions.has(message_id);
        if (is_unmuted) {
            unmuted_count += 1;
            unmuted_mention ||= is_mention;
        } else {
            muted_count += 1;
            muted_mention ||= is_mention;
        }
    }
    let count = 0;
    let faded = false;
    if (unmuted_count > 0) {
        count = unmuted_count;
    } else if (muted_count > 0 && (subscription.is_muted || muted_mention)) {
        count = muted_count;
        faded = !subscription.is_muted;
    }
    const policy = state.web_stream_unreads_count_display_policy;
    const masked =
        policy === UNREAD_COUNTS_NO_CHANNELS ||
        (policy === UNREAD_COUNTS_UNMUTED_CHANNELS &&
            subscription.is_muted &&
            unmuted_count === 0);
    let mention: ChannelUnread["mention"] = "none";
    if (unmuted_mention) {
        mention = "unmuted";
    } else if (muted_mention) {
        mention = "muted";
    }
    return {count, faded, masked, mention};
}

export function useCollapsedSections(): [Set<string>, (id: string) => void] {
    const [collapsed, setCollapsed] = useState(load_collapsed_sections);
    function toggle(id: string): void {
        const next = new Set(collapsed);
        if (!next.delete(id)) {
            next.add(id);
        }
        setCollapsed(next);
        try {
            localStorage.setItem(
                COLLAPSED_SECTIONS_KEY,
                JSON.stringify([...next]),
            );
        } catch {
            // The sidebar still works; the state is just not remembered.
        }
    }
    return [collapsed, toggle];
}

function SectionHeader({
    title,
    collapsed,
    onToggle,
    action,
}: {
    title: string;
    collapsed: boolean;
    onToggle: () => void;
    // A button at the header's end.
    action?: ReactNode;
}) {
    const header = (
        <button
            className={`moi-section${collapsed ? " collapsed" : ""}`}
            type="button"
            aria-expanded={!collapsed}
            onClick={onToggle}
        >
            <Icon name="chevron" size={14} />
            <span className="moi-section-title">{title}</span>
        </button>
    );
    if (action === undefined) {
        return header;
    }
    return (
        <div className="moi-section-row">
            {header}
            {action}
        </div>
    );
}

// Opens the dialog to create a channel, for users who may.
function CreateChannelButton() {
    const state = useAppState();
    const [open, setOpen] = useState(false);
    if (
        !can_create_public_channel(state) &&
        !can_create_private_channel(state)
    ) {
        return null;
    }
    return (
        <>
            <button
                type="button"
                className="moi-iconbtn moi-section-add"
                aria-label={t("create_channel")}
                title={t("create_channel")}
                onClick={() => {
                    setOpen(true);
                }}
            >
                <Icon name="plus" size={16} />
            </button>
            {open && (
                <CreateChannelDialog
                    on_close={() => {
                        setOpen(false);
                    }}
                />
            )}
        </>
    );
}

// Like the old web app's channel and topic menus, offers to mark the
// messages as read when some are unread, and as unread otherwise.
function ReadFlagsMenuItem({
    has_unread,
    mark_as_read,
    mark_as_unread,
}: {
    has_unread: boolean;
    mark_as_read: () => Promise<void>;
    mark_as_unread: () => Promise<void>;
}) {
    return (
        <button
            className="moi-srow moi-menu-item"
            type="button"
            role="menuitem"
            onClick={() => {
                void (has_unread ? mark_as_read() : mark_as_unread());
            }}
        >
            <Icon name={has_unread ? "checks" : "mail"} />
            <span className="moi-srow-name">
                {t(has_unread ? "mark_all_read" : "mark_all_unread")}
            </span>
        </button>
    );
}

function ChannelRowContent({
    subscription,
    unread,
}: {
    subscription: Subscription;
    unread: ReturnType<typeof channel_unread>;
}) {
    return (
        <>
            {subscription.invite_only ? (
                <span className="moi-hash">
                    <Icon name="lock" size={16} />
                </span>
            ) : (
                <span className="moi-hash" style={{color: subscription.color}}>
                    #
                </span>
            )}
            <span className="moi-srow-name">{subscription.name}</span>
            <span className="moi-srow-end">
                {unread.mention !== "none" && (
                    <span
                        className={`moi-at${unread.mention === "muted" ? " faded" : ""}`}
                        aria-label={t("has_mentions")}
                    >
                        @
                    </span>
                )}
                <span className={unread.faded ? "faded" : undefined}>
                    <UnreadCount count={unread.count} masked={unread.masked} />
                </span>
            </span>
        </>
    );
}

// On the phone's "Nhóm" tab, a channel's row opens its topics below
// it instead of opening the channel.
type ChannelExpansion = {
    stream_id: number | undefined;
    toggle: (stream_id: number) => void;
};

function ChannelRow({
    subscription,
    route,
    expansion,
}: {
    subscription: Subscription;
    route: Route;
    expansion: ChannelExpansion | undefined;
}) {
    const state = useAppState();
    const [leaving, setLeaving] = useState(false);
    const [configuring, setConfiguring] = useState(false);
    const is_open =
        expansion === undefined
            ? (route.view === "channel" ||
                  route.view === "topics" ||
                  route.view === "files" ||
                  route.view === "tasks") &&
              route.stream_id === subscription.stream_id
            : expansion.stream_id === subscription.stream_id;
    const unread = channel_unread(state, subscription);
    const classes = [
        "moi-srow",
        is_open && (route.view !== "channel" || route.topic === undefined)
            ? "active"
            : "",
        unread.count > 0 && !unread.faded ? "unread" : "",
        subscription.is_muted ? "muted" : "",
    ];
    const has_unread = state.unread
        .values()
        .some(
            (c) =>
                c.type === "channel" && c.stream_id === subscription.stream_id,
        );
    return (
        <div>
            <div className="moi-row-wrap">
                {expansion === undefined ? (
                    <a
                        className={classes.join(" ").trim()}
                        href={route_hash({
                            view: "channel",
                            stream_id: subscription.stream_id,
                        })}
                    >
                        <ChannelRowContent
                            subscription={subscription}
                            unread={unread}
                        />
                    </a>
                ) : (
                    <button
                        className={`${classes.join(" ").trim()} moi-srow-expand`}
                        type="button"
                        aria-expanded={is_open}
                        onClick={() => {
                            expansion.toggle(subscription.stream_id);
                        }}
                    >
                        <Icon name="chevron" size={16} />
                        <ChannelRowContent
                            subscription={subscription}
                            unread={unread}
                        />
                    </button>
                )}
                <Menu label={t("channel_actions")} className="moi-row-menu">
                    <ReadFlagsMenuItem
                        has_unread={has_unread}
                        mark_as_read={async () =>
                            read_flags.mark_channel_as_read(
                                subscription.stream_id,
                            )
                        }
                        mark_as_unread={async () =>
                            read_flags.mark_channel_as_unread(
                                subscription.stream_id,
                            )
                        }
                    />
                    <ChannelPropertyMenuItems subscription={subscription} />
                    <CopyLinkMenuItem
                        label={t("copy_channel_link")}
                        url={conversation_url(state, subscription.stream_id)}
                    />
                    <button
                        className="moi-srow moi-menu-item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            setConfiguring(true);
                        }}
                    >
                        <Icon name="bell" />
                        <span className="moi-srow-name">
                            {t("channel_settings_menu")}
                        </span>
                    </button>
                    <button
                        className="moi-srow moi-menu-item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            if (subscription.invite_only) {
                                setLeaving(true);
                            } else {
                                void leave_channel(
                                    subscription.stream_id,
                                    subscription.name,
                                );
                            }
                        }}
                    >
                        <Icon name="x" />
                        <span className="moi-srow-name">
                            {t("leave_channel")}
                        </span>
                    </button>
                </Menu>
            </div>
            {configuring && (
                <ChannelSettingsDialog
                    subscription={subscription}
                    on_close={() => {
                        setConfiguring(false);
                    }}
                />
            )}
            {leaving && (
                <LeaveChannelDialog
                    stream_id={subscription.stream_id}
                    name={subscription.name}
                    on_close={() => {
                        setLeaving(false);
                    }}
                />
            )}
            {is_open && (
                <ChannelTopics
                    stream_id={subscription.stream_id}
                    {...(route.view === "channel" &&
                        route.topic !== undefined && {
                            active_topic: route.topic,
                        })}
                />
            )}
        </div>
    );
}

function hidden_channels_label(section: ChannelSection): string {
    const count = section.muted.length + section.inactive.length;
    if (section.muted.length > 0 && section.inactive.length > 0) {
        return t("inactive_or_muted_channels", {count});
    }
    if (section.muted.length > 0) {
        return t("muted_channels", {count});
    }
    return t("inactive_channels", {count});
}

function ChannelSectionList({
    section,
    route,
    expansion,
    collapsed,
    onToggle,
    action,
}: {
    section: ChannelSection;
    route: Route;
    expansion: ChannelExpansion | undefined;
    collapsed: boolean;
    onToggle: () => void;
    action?: ReactNode;
}) {
    const state = useAppState();
    const [showing_hidden, setShowingHidden] = useState(
        has_only_hidden_channels(section),
    );
    // Muted and inactive channels sit behind a toggle, except in the
    // pinned section, and except the open channel.
    const hidden =
        section.id === "pinned" ? [] : [...section.muted, ...section.inactive];
    const shown =
        section.id === "pinned"
            ? [...section.visible, ...section.muted]
            : section.visible;
    const open_stream_id =
        expansion !== undefined
            ? expansion.stream_id
            : route.view === "channel" ||
                route.view === "topics" ||
                route.view === "files" ||
                route.view === "tasks"
              ? route.stream_id
              : undefined;
    const is_open = (subscription: Subscription): boolean =>
        subscription.stream_id === open_stream_id;
    const hidden_unread = hidden.reduce(
        (total, subscription) =>
            total + channel_unread(state, subscription).count,
        0,
    );
    return (
        <>
            <SectionHeader
                title={section.title}
                collapsed={collapsed}
                onToggle={onToggle}
                {...(action !== undefined && {action})}
            />
            {collapsed &&
                [...shown, ...hidden]
                    .filter((subscription) => is_open(subscription))
                    .map((subscription) => (
                        <ChannelRow
                            key={subscription.stream_id}
                            subscription={subscription}
                            route={route}
                            expansion={expansion}
                        />
                    ))}
            {!collapsed && (
                <>
                    {shown.map((subscription) => (
                        <ChannelRow
                            key={subscription.stream_id}
                            subscription={subscription}
                            route={route}
                            expansion={expansion}
                        />
                    ))}
                    {hidden.length > 0 && (
                        <button
                            className="moi-more"
                            type="button"
                            aria-expanded={showing_hidden}
                            onClick={() => {
                                setShowingHidden(!showing_hidden);
                            }}
                        >
                            {hidden_channels_label(section)}
                            {!showing_hidden && (
                                <UnreadCount count={hidden_unread} quiet />
                            )}
                        </button>
                    )}
                    {(showing_hidden
                        ? hidden
                        : hidden.filter((subscription) => is_open(subscription))
                    ).map((subscription) => (
                        <ChannelRow
                            key={subscription.stream_id}
                            subscription={subscription}
                            route={route}
                            expansion={expansion}
                        />
                    ))}
                </>
            )}
        </>
    );
}

// The Trợ lý's own conversation has its button on the rail.
function is_assistant_dm(state: State, user_ids: number[]): boolean {
    return (
        user_ids.length === 1 && is_assistant(state.users.get(user_ids[0]!))
    );
}

function DirectMessageList({
    route,
    collapsed,
}: {
    route: Route;
    collapsed: boolean;
}) {
    const state = useAppState();
    const [showing_all, setShowingAll] = useState(false);
    if (collapsed) {
        return null;
    }

    const open_key =
        route.view === "dm"
            ? store.conversation_key({
                  type: "dm",
                  user_ids: store.dm_user_ids(route.user_ids, state.user_id),
              })
            : undefined;
    const conversations = state.recent_dms
        .entries()
        .filter(
            ([key, {user_ids}]) =>
                !is_assistant_dm(state, user_ids) &&
                (key === open_key ||
                !store.is_dm_with_only_muted_users(state, {
                    type: "dm",
                    user_ids,
                })),
        )
        .toArray()
        .toSorted(([, a], [, b]) => b.max_message_id - a.max_message_id)
        .map(([key, {user_ids}]) => ({
            key,
            user_ids,
            unread: count_unread(
                state,
                (c) => store.conversation_key(c) === key,
            ),
        }));

    const shown = [];
    let hidden_unread = 0;
    for (const conversation of conversations) {
        if (
            showing_all ||
            conversation.key === open_key ||
            shown.length < DM_COUNT ||
            (conversation.unread > 0 && shown.length < DM_COUNT_WITH_UNREAD)
        ) {
            shown.push(conversation);
        } else {
            hidden_unread += conversation.unread;
        }
    }

    return (
        <>
            {shown.map(({key, user_ids, unread}) => {
                const first_user = state.users.get(user_ids[0] ?? 0);
                const classes = [
                    "moi-srow",
                    key === open_key ? "active" : "",
                    unread > 0 ? "unread" : "",
                ];
                return (
                    <a
                        key={key}
                        className={classes.join(" ").trim()}
                        href={route_hash({view: "dm", user_ids})}
                    >
                        {first_user && (
                            <Avatar
                                user_id={first_user.user_id}
                                name={first_user.full_name}
                                url={first_user.avatar_url}
                                size="sm"
                                {...(user_ids.length === 1 && {
                                    presence: store.presence_status(
                                        state,
                                        first_user.user_id,
                                    ),
                                })}
                            />
                        )}
                        <span className="moi-srow-name">
                            {user_names(state, user_ids)}
                        </span>
                        <UnreadCount count={unread} />
                    </a>
                );
            })}
            {(showing_all || shown.length < conversations.length) && (
                <button
                    className="moi-more"
                    type="button"
                    aria-expanded={showing_all}
                    onClick={() => {
                        setShowingAll(!showing_all);
                    }}
                >
                    {showing_all
                        ? t("fewer_conversations")
                        : t("more_conversations")}
                    <UnreadCount count={hidden_unread} quiet />
                </button>
            )}
        </>
    );
}

function ChannelTopics({
    stream_id,
    active_topic,
}: {
    stream_id: number;
    active_topic?: string;
}) {
    const state = useAppState();
    const [topics, setTopics] = useState<Topic[]>([]);
    const [deleting_topic, setDeletingTopic] = useState<string>();
    const [moving_message, setMovingMessage] = useState<Message>();
    const subscription = state.subscriptions.find(
        (s) => s.stream_id === stream_id,
    );

    useEffect(() => {
        void (async () => {
            try {
                setTopics(await store.fetch_topics(stream_id));
            } catch {
                setTopics([]);
            }
        })();
        return store.on_new_message((message) => {
            if (message.stream_id === stream_id) {
                setTopics((current) => [
                    {name: message.subject, max_id: message.id},
                    ...current.filter(
                        (topic) => topic.name !== message.subject,
                    ),
                ]);
            }
        });
    }, [stream_id]);

    // Muted topics stay out of the list, except the open one, which
    // is always shown.
    const listed = topics.filter(
        (topic) =>
            topic.name === active_topic ||
            store.topic_visibility_policy(state, stream_id, topic.name) !==
                store.TOPIC_MUTED,
    );
    const shown = listed.slice(0, SIDEBAR_TOPIC_COUNT);
    const open_topic = listed.find((topic) => topic.name === active_topic);
    if (open_topic !== undefined && !shown.includes(open_topic)) {
        shown.push(open_topic);
    }

    return (
        <div className="moi-subs">
            {shown.map((topic) => {
                const unread = count_unread(
                    state,
                    (c) =>
                        c.type === "channel" &&
                        c.stream_id === stream_id &&
                        c.topic === topic.name,
                );
                const classes = [
                    "moi-sub",
                    topic.name === active_topic ? "on" : "",
                    unread > 0 ? "unread" : "",
                ];
                return (
                    <div key={topic.name} className="moi-row-wrap">
                        <a
                            className={classes.join(" ").trim()}
                            href={route_hash({
                                view: "channel",
                                stream_id,
                                topic: topic.name,
                            })}
                        >
                            <span className="moi-sub-name">
                                {topic_name(topic.name)}
                            </span>
                            {store.topic_visibility_policy(
                                state,
                                stream_id,
                                topic.name,
                            ) === store.TOPIC_FOLLOWED && (
                                <Icon name="bell" size={13} />
                            )}
                            <UnreadCount count={unread} />
                        </a>
                        <Menu
                            label={t("topic_actions")}
                            className="moi-row-menu"
                        >
                            <TopicPolicyMenuItems
                                stream_id={stream_id}
                                topic={topic.name}
                            />
                            <CopyLinkMenuItem
                                label={t("copy_topic_link")}
                                url={conversation_url(
                                    state,
                                    stream_id,
                                    topic.name,
                                )}
                            />
                            {can_move_topics_in_channel(
                                state,
                                subscription,
                            ) && (
                                <button
                                    className="moi-srow moi-menu-item"
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                        void (async () => {
                                            const [latest] =
                                                await store.fetch_messages(
                                                    [
                                                        {
                                                            operator: "channel",
                                                            operand: stream_id,
                                                        },
                                                        {
                                                            operator: "topic",
                                                            operand: topic.name,
                                                        },
                                                    ],
                                                    1,
                                                );
                                            setMovingMessage(latest);
                                        })();
                                    }}
                                >
                                    <Icon name="move" />
                                    <span className="moi-srow-name">
                                        {t("move_topic")}
                                    </span>
                                </button>
                            )}
                            {can_delete_topic(state, stream_id) && (
                                <button
                                    className="moi-srow moi-menu-item"
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                        setDeletingTopic(topic.name);
                                    }}
                                >
                                    <Icon name="trash" />
                                    <span className="moi-srow-name">
                                        {t("delete_topic")}
                                    </span>
                                </button>
                            )}
                            <ReadFlagsMenuItem
                                has_unread={unread > 0}
                                mark_as_read={async () =>
                                    read_flags.mark_topic_as_read(
                                        stream_id,
                                        topic.name,
                                    )
                                }
                                mark_as_unread={async () =>
                                    read_flags.mark_topic_as_unread(
                                        stream_id,
                                        topic.name,
                                    )
                                }
                            />
                        </Menu>
                    </div>
                );
            })}
            {listed.length > shown.length && (
                <a
                    className="moi-sub more"
                    href={route_hash({view: "topics", stream_id})}
                >
                    {t("see_all_topics", {count: listed.length})}
                </a>
            )}
            {moving_message !== undefined && (
                <MoveMessageDialog
                    message={moving_message}
                    default_mode="change_all"
                    on_close={() => {
                        setMovingMessage(undefined);
                        void (async () => {
                            try {
                                setTopics(await store.fetch_topics(stream_id));
                            } catch {
                                setTopics([]);
                            }
                        })();
                    }}
                />
            )}
            {deleting_topic !== undefined && (
                <DeleteTopicDialog
                    stream_id={stream_id}
                    topic={deleting_topic}
                    on_close={(deleted) => {
                        if (deleted) {
                            setTopics((current) =>
                                current.filter(
                                    (topic) => topic.name !== deleting_topic,
                                ),
                            );
                        }
                        setDeletingTopic(undefined);
                    }}
                />
            )}
        </div>
    );
}

type NavigationView = {
    view: "inbox" | "recent" | "feed" | "scheduled" | "reminders" | "my-tasks";
    icon: IconName;
    name: string;
    count: number;
    quiet: boolean;
    // The condensed views show these as icons; the rest are in the
    // "Other views" menu, as in the old web app.
    in_condensed: boolean;
};

function navigation_views(state: State): NavigationView[] {
    return [
        {
            view: "feed",
            icon: "feed",
            name: t("combined_feed"),
            count: 0,
            quiet: false,
            in_condensed: true,
        },
        // Tasks live in the Việc app; this lists the user's open ones.
        {
            view: "my-tasks",
            icon: "check",
            name: t("my_tasks"),
            count: 0,
            quiet: false,
            in_condensed: true,
        },
        // As in the old web app, only shown while there are some.
        ...(state.scheduled_messages.size > 0
            ? [
                  {
                      view: "scheduled" as const,
                      icon: "clock" as const,
                      name: t("scheduled_messages"),
                      count: state.scheduled_messages.size,
                      quiet: true,
                      in_condensed: false,
                  },
              ]
            : []),
        ...(state.reminders.size > 0
            ? [
                  {
                      view: "reminders" as const,
                      icon: "bell" as const,
                      name: t("reminders"),
                      count: state.reminders.size,
                      quiet: true,
                      in_condensed: false,
                  },
              ]
            : []),
    ];
}

function NavigationViewRow({
    item,
    active,
}: {
    item: NavigationView;
    active: boolean;
}) {
    const classes = [
        "moi-srow",
        active ? "active" : "",
        item.count > 0 && !item.quiet ? "unread" : "",
    ];
    return (
        <a className={classes.join(" ").trim()} href={`#${item.view}`}>
            <Icon name={item.icon} />
            <span className="moi-srow-name">{item.name}</span>
            <UnreadCount count={item.count} quiet={item.quiet} />
        </a>
    );
}

function OtherViewsMenu({items}: {items: NavigationView[]}) {
    return (
        <Menu label={t("other_views")}>
            {items.map((item) => (
                <NavigationViewRow key={item.view} item={item} active={false} />
            ))}
        </Menu>
    );
}

// The views at the top of the sidebar, which can be condensed into a
// row of icons like in the old web app.
function NavigationViews({
    route,
    condensed,
    onToggle,
}: {
    route: Route;
    condensed: boolean;
    onToggle: () => void;
}) {
    const state = useAppState();
    const items = navigation_views(state);
    if (!condensed) {
        return (
            <>
                <SectionHeader
                    title={t("views")}
                    collapsed={false}
                    onToggle={onToggle}
                />
                {items.map((item) => (
                    <NavigationViewRow
                        key={item.view}
                        item={item}
                        active={route.view === item.view}
                    />
                ))}
            </>
        );
    }
    // The active view keeps its row below the icons.
    const active_item = items.find((item) => item.view === route.view);
    return (
        <>
            <div className="moi-views-condensed">
                <SectionHeader
                    title={t("views")}
                    collapsed
                    onToggle={onToggle}
                />
                <div className="moi-views-icons">
                    {items
                        .filter((item) => item.in_condensed)
                        .map((item) => (
                            <a
                                key={item.view}
                                className={`moi-view-icon${route.view === item.view ? " active" : ""}`}
                                href={`#${item.view}`}
                                aria-label={item.name}
                                title={item.name}
                            >
                                <Icon name={item.icon} size={18} />
                                {item.count > 0 && (
                                    <span
                                        className={`moi-view-count${item.quiet ? " quiet" : ""}`}
                                    >
                                        {item.count}
                                    </span>
                                )}
                            </a>
                        ))}
                    <OtherViewsMenu
                        items={items.filter((item) => !item.in_condensed)}
                    />
                </div>
            </div>
            {active_item !== undefined && (
                <NavigationViewRow item={active_item} active />
            )}
        </>
    );
}

// Logging out needs a POST with the CSRF token, as in the old web app.
export function LogOutMenuItem() {
    return (
        <form action="/accounts/logout/" method="post">
            <input
                type="hidden"
                name="csrfmiddlewaretoken"
                value={get_csrf_token()}
            />
            <button
                className="moi-srow moi-menu-item"
                type="submit"
                role="menuitem"
            >
                <Icon name="back" />
                <span className="moi-srow-name">{t("log_out")}</span>
            </button>
        </form>
    );
}

// The settings menu's items: links to the settings pages at
// /cai-dat/ and the Việc app's settings, the organization's pages and
// AI settings only for administrators, who may change them. The
// dialogs they open stay open after the menu closes.
export function useSettingsItems(): {items: ReactNode; dialogs: ReactNode} {
    const state = useAppState();
    const [dialog, setDialog] = useState<
        "task_notifications" | "ai_settings"
    >();
    const links: {href: string; icon: IconName; label: string}[] = [
        {
            href: settings_url("profile"),
            icon: "settings",
            label: t("personal_settings"),
        },
    ];
    if (state.users.get(state.user_id)?.role !== ROLE_GUEST) {
        links.push(
            {href: channels_url(), icon: "hash", label: t("manage_channels")},
            {
                href: user_groups_url(),
                icon: "users",
                label: t("manage_user_groups"),
            },
        );
    }
    if (is_admin(state)) {
        links.push(
            {href: users_url(), icon: "users", label: t("manage_users")},
            {
                href: organization_settings_url(),
                icon: "settings",
                label: t("organization_settings"),
            },
        );
    }
    return {
        items: (
            <>
                {links.map((link) => (
                    <a
                        key={link.href}
                        className="moi-srow moi-menu-item"
                        href={link.href}
                        role="menuitem"
                    >
                        <Icon name={link.icon} />
                        <span className="moi-srow-name">{link.label}</span>
                    </a>
                ))}
                <button
                    className="moi-srow moi-menu-item"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                        setDialog("task_notifications");
                    }}
                >
                    <Icon name="bell" />
                    <span className="moi-srow-name">
                        {t("task_notifications")}
                    </span>
                </button>
                {is_admin(state) && (
                    <button
                        className="moi-srow moi-menu-item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            setDialog("ai_settings");
                        }}
                    >
                        <Icon name="settings" />
                        <span className="moi-srow-name">
                            {t("ai_settings")}
                        </span>
                    </button>
                )}
                <div className="moi-menu-sep" role="separator" />
                <a
                    className="moi-srow moi-menu-item"
                    href="/huong-dan"
                    target="_blank"
                    rel="noopener"
                    role="menuitem"
                >
                    <Icon name="list" />
                    <span className="moi-srow-name">{t("user_guide")}</span>
                </a>
                <a
                    className="moi-srow moi-menu-item"
                    href="https://uway.asia"
                    target="_blank"
                    rel="noopener noreferrer"
                    role="menuitem"
                >
                    <Icon name="external" />
                    <span className="moi-srow-name">
                        {t("about_uway_chat")}
                    </span>
                </a>
                <LogOutMenuItem />
            </>
        ),
        dialogs: (
            <>
                {dialog === "task_notifications" && (
                    <TaskNotificationsDialog
                        on_close={() => {
                            setDialog(undefined);
                        }}
                    />
                )}
                {dialog === "ai_settings" && (
                    <AISettingsDialog
                        on_close={() => {
                            setDialog(undefined);
                        }}
                    />
                )}
            </>
        ),
    };
}

function SettingsMenu() {
    const {items, dialogs} = useSettingsItems();
    return (
        <>
            <Menu
                label={t("settings")}
                icon="settings"
                className="moi-rail-settings"
            >
                {items}
            </Menu>
            {dialogs}
        </>
    );
}

// The rail's menu of the views and tools used now and then: saved
// snippets, starred messages, reactions and mentions.
function ToolsMenu({route}: {route: Route}) {
    const state = useAppState();
    const [open, setOpen] = useState(false);
    const [showing_snippets, setShowingSnippets] = useState(false);
    const menu_ref = useRef<HTMLDivElement>(null);
    useDismiss(open, menu_ref, () => {
        setOpen(false);
    });
    const on_tool =
        route.view === "starred" ||
        route.view === "reactions" ||
        route.view === "mentions";
    const views: {view: string; icon: IconName; name: string}[] = [
        {view: "starred", icon: "star", name: t("starred_messages")},
        {view: "reactions", icon: "smile", name: t("reactions")},
        {view: "mentions", icon: "at", name: t("mentions")},
    ];
    const starred_count = state.starred_message_counts ? state.starred.size : 0;
    return (
        <div className="moi-menu moi-rail-tools" ref={menu_ref}>
            <button
                type="button"
                className={`moi-iconbtn${on_tool ? " active" : ""}`}
                aria-label={t("tools")}
                title={t("tools")}
                aria-expanded={open}
                onClick={() => {
                    setOpen(!open);
                }}
            >
                <Icon name="tools" size={22} />
            </button>
            {open && (
                <div className="moi-popover moi-tools" role="menu">
                    <div className="moi-tools-title">{t("tools")}</div>
                    <div className="moi-tools-grid">
                        <button
                            type="button"
                            role="menuitem"
                            className="moi-tool"
                            onClick={() => {
                                setOpen(false);
                                setShowingSnippets(true);
                            }}
                        >
                            <Icon name="snippet" size={26} />
                            {t("saved_snippets")}
                        </button>
                        {views.map((item) => (
                            <a
                                key={item.view}
                                role="menuitem"
                                className={`moi-tool${route.view === item.view ? " active" : ""}`}
                                href={`#${item.view}`}
                                onClick={() => {
                                    setOpen(false);
                                }}
                            >
                                <Icon name={item.icon} size={26} />
                                {item.name}
                                {item.view === "starred" &&
                                    starred_count > 0 && (
                                        <span className="moi-view-count quiet">
                                            {starred_count}
                                        </span>
                                    )}
                                {item.view === "mentions" &&
                                    state.unread_mentions.size > 0 && (
                                        <span className="moi-view-count">
                                            {state.unread_mentions.size}
                                        </span>
                                    )}
                            </a>
                        ))}
                    </div>
                </div>
            )}
            {showing_snippets && (
                <Dialog
                    title={t("saved_snippets")}
                    on_close={() => {
                        setShowingSnippets(false);
                    }}
                >
                    <SnippetsPanel className="moi-snippets-dialog" />
                </Dialog>
            )}
        </div>
    );
}

// The channels, by section, with the buttons to create and browse
// channels; in the sidebar, and on the phone's "Nhóm" tab.
export function ChannelNav({
    route,
    collapsed,
    toggle_section,
    expansion,
    query = "",
}: {
    route: Route;
    collapsed: Set<string>;
    toggle_section: (id: string) => void;
    expansion?: ChannelExpansion;
    // Shows only the channels whose names contain it.
    query?: string;
}) {
    const state = useAppState();
    const me = state.users.get(state.user_id);
    const [browsing, setBrowsing] = useState(false);
    const needle = query.trim().toLowerCase();
    const matches = (subscription: Subscription): boolean =>
        subscription.name.toLowerCase().includes(needle);
    const sections =
        needle === ""
            ? channel_sections(state)
            : channel_sections(state)
                  .map((section) => ({
                      ...section,
                      visible: section.visible.filter((subscription) =>
                          matches(subscription),
                      ),
                      muted: section.muted.filter((subscription) =>
                          matches(subscription),
                      ),
                      inactive: section.inactive.filter((subscription) =>
                          matches(subscription),
                      ),
                  }))
                  .filter(
                      (section) =>
                          section.visible.length +
                              section.muted.length +
                              section.inactive.length >
                          0,
                  );
    return (
        <>
            {sections.map((section, index, sections) => {
                // Sections that start collapsed remember being
                // opened instead of being collapsed.
                const starts_collapsed = has_only_hidden_channels(section);
                const state_key = starts_collapsed
                    ? `open:${section.id}`
                    : section.id;
                return (
                    <ChannelSectionList
                        key={section.id}
                        section={section}
                        route={route}
                        expansion={expansion}
                        collapsed={
                            collapsed.has(state_key) !== starts_collapsed
                        }
                        onToggle={() => {
                            toggle_section(state_key);
                        }}
                        // The "Channels" section, or the last one
                        // when all channels are pinned or in folders.
                        {...((section.id === "channels" ||
                            (index === sections.length - 1 &&
                                sections.every(
                                    ({id}) => id !== "channels",
                                ))) && {
                            action: <CreateChannelButton />,
                        })}
                    />
                );
            })}

            {me?.role !== ROLE_GUEST && (
                <button
                    className="moi-more"
                    type="button"
                    onClick={() => {
                        setBrowsing(true);
                    }}
                >
                    {t("browse_channels")}
                </button>
            )}
            {browsing && (
                <BrowseChannelsDialog
                    on_close={() => {
                        setBrowsing(false);
                    }}
                />
            )}
        </>
    );
}

// The organization's uploaded icon, or its initial.
export function RealmLogo() {
    const state = useAppState();
    return state.realm_icon_url === undefined ? (
        <span className="moi-ws-logo">
            {initials(state.realm_name).charAt(0)}
        </span>
    ) : (
        <img className="moi-ws-logo" src={state.realm_icon_url} alt="" />
    );
}

export function Sidebar({route}: {route: Route}) {
    const state = useAppState();
    const [collapsed, toggle_section] = useCollapsedSections();
    const active_count = state.users
        .values()
        .filter(
            (user) =>
                !user.is_bot &&
                store.presence_status(state, user.user_id) === "active",
        )
        .toArray().length;

    return (
        <aside className="moi-side">
            <div className="moi-ws">
                <span className="moi-ws-text">
                    <span className="moi-ws-name">{state.realm_name}</span>
                    <a
                        className={`moi-ws-sub${route.view === "people" ? " active" : ""}`}
                        href="#people"
                    >
                        {t("active_count", {count: active_count})}
                    </a>
                </span>
            </div>
            <div className="moi-side-search">
                <SearchBox route={route} />
                <a
                    className="moi-newbtn"
                    href="#people"
                    title={t("new_message")}
                    aria-label={t("new_message")}
                >
                    <Icon name="edit" size={18} />
                </a>
            </div>
            <nav className="moi-nav">
                <NavigationViews
                    route={route}
                    condensed={collapsed.has("views")}
                    onToggle={() => {
                        toggle_section("views");
                    }}
                />

                <ChannelNav
                    route={route}
                    collapsed={collapsed}
                    toggle_section={toggle_section}
                />

                <SectionHeader
                    title={t("direct_messages")}
                    collapsed={collapsed.has("dms")}
                    onToggle={() => {
                        toggle_section("dms");
                    }}
                    action={
                        <a
                            className="moi-iconbtn moi-section-add"
                            href="#people"
                            aria-label={t("open_people")}
                            title={t("open_people")}
                        >
                            <Icon name="users" size={16} />
                        </a>
                    }
                />
                <DirectMessageList
                    route={route}
                    collapsed={collapsed.has("dms")}
                />
            </nav>
        </aside>
    );
}

// A rail link's name for screen readers, which don't read its badge.
function with_count(name: string, count: number): string {
    return count > 0 ? `${name} (${count})` : name;
}

// How often the rail's count of due tasks is fetched again, for tasks
// changed elsewhere and for the day changing.
const DUE_TASKS_REFRESH_MS = 5 * 60 * 1000;

// The user's tasks that are overdue or due today, for the rail.
function useDueTaskCount(): number {
    const [count, setCount] = useState(0);
    useEffect(() => {
        let current = true;
        async function load(): Promise<void> {
            try {
                const found = await tasks.get_my_tasks("assigned");
                const now = new Date();
                if (current) {
                    setCount(
                        found.filter(
                            (task) =>
                                !tasks.is_done(task) &&
                                ["overdue", "today"].includes(
                                    tasks.due_bucket(task, now),
                                ),
                        ).length,
                    );
                }
            } catch {
                // The rail keeps the last count.
            }
        }
        void load();
        const stop = tasks.on_task_saved(() => {
            void load();
        });
        const interval = setInterval(() => {
            void load();
        }, DUE_TASKS_REFRESH_MS);
        return () => {
            current = false;
            stop();
            clearInterval(interval);
        };
    }, []);
    return count;
}

// The narrow bar at the window's left edge: the organization's logo,
// links to the chat, the user's tasks and the Trợ lý, the settings
// menu, and the user's avatar, which sets their status.
export function Rail({route}: {route: Route}) {
    const state = useAppState();
    const on_tasks = route.view === "my-tasks";
    const on_inbox = route.view === "inbox";
    const on_chat = !on_tasks && !on_inbox && route.view !== "photos";
    const inbox_count = count_unread(state, (c) =>
        store.is_unmuted_conversation(state, c),
    );
    const me = state.users.get(state.user_id);
    const due_task_count = useDueTaskCount();
    const assistant = state.users.values().find((user) => is_assistant(user));
    const assistant_key =
        assistant &&
        store.conversation_key({type: "dm", user_ids: [assistant.user_id]});
    const on_assistant =
        assistant !== undefined &&
        route.view === "dm" &&
        route.user_ids.length === 1 &&
        route.user_ids[0] === assistant.user_id;
    const assistant_unread =
        assistant_key === undefined
            ? 0
            : count_unread(
                  state,
                  (c) => store.conversation_key(c) === assistant_key,
              );
    const [setting_status, setSettingStatus] = useState(false);
    return (
        <nav className="moi-rail" aria-label={t("apps")}>
            <span className="moi-rail-logo">
                <RealmLogo />
            </span>
            <a
                className={`moi-rail-link moi-rail-app${on_inbox ? " active" : ""}`}
                href="#inbox"
                {...(on_inbox && {"aria-current": "page"})}
                aria-label={with_count(t("inbox"), inbox_count)}
                title={t("inbox")}
            >
                <Icon name="home" size={22} />
                <span className="moi-rail-label">{t("inbox")}</span>
                {inbox_count > 0 && (
                    <span className="moi-view-count">{inbox_count}</span>
                )}
            </a>
            <a
                className={`moi-rail-link moi-rail-app${on_chat ? " active" : ""}`}
                href="#feed"
                {...(on_chat && {"aria-current": "page"})}
                aria-label={t("chat_app")}
                title={t("chat_app")}
            >
                <Icon name="chat" size={22} />
                <span className="moi-rail-label">{t("chat_app")}</span>
            </a>
            <a
                className={`moi-rail-link moi-rail-app${on_tasks ? " active" : ""}`}
                href="#my-tasks"
                {...(on_tasks && {"aria-current": "page"})}
                aria-label={with_count(t("tasks_app"), due_task_count)}
                title={t("tasks_app")}
            >
                <Icon name="list" size={22} />
                <span className="moi-rail-label">{t("rail_my_tasks")}</span>
                {due_task_count > 0 && (
                    <span className="moi-view-count">{due_task_count}</span>
                )}
            </a>
            <a
                className="moi-rail-link moi-rail-app"
                href="/viec/"
                aria-label={t("task_board_app")}
                title={t("task_board_app")}
            >
                <Icon name="kanban" size={22} />
                <span className="moi-rail-label">{t("rail_task_board")}</span>
            </a>
            {assistant && (
                <a
                    className={`moi-rail-link moi-rail-app moi-rail-assistant${on_assistant ? " active" : ""}`}
                    href={route_hash({view: "dm", user_ids: [assistant.user_id]})}
                    {...(on_assistant && {"aria-current": "page"})}
                    aria-label={with_count(
                        assistant.full_name,
                        assistant_unread,
                    )}
                    title={assistant.full_name}
                >
                    <Avatar
                        user_id={assistant.user_id}
                        name={assistant.full_name}
                        url={assistant.avatar_url}
                        size="sm"
                    />
                    <span className="moi-rail-label">{t("assistant")}</span>
                    {assistant_unread > 0 && (
                        <span className="moi-view-count">{assistant_unread}</span>
                    )}
                </a>
            )}
            <a
                className={`moi-rail-link moi-rail-photos${route.view === "photos" ? " active" : ""}`}
                href="#photos"
                {...(route.view === "photos" && {"aria-current": "page"})}
                aria-label={t("photos")}
                title={t("photos")}
            >
                <Icon name="image" size={22} />
            </a>
            <ToolsMenu route={route} />
            <SettingsMenu />
            {me && (
                <button
                    type="button"
                    className="moi-rail-me"
                    aria-label={t("set_status")}
                    title={`${me.full_name} · ${t("set_status")}`}
                    onClick={() => {
                        setSettingStatus(true);
                    }}
                >
                    <Avatar
                        user_id={me.user_id}
                        name={me.full_name}
                        url={me.avatar_url}
                        presence={store.presence_status(state, me.user_id)}
                    />
                </button>
            )}
            {setting_status && (
                <StatusDialog
                    on_close={() => {
                        setSettingStatus(false);
                    }}
                />
            )}
        </nav>
    );
}
