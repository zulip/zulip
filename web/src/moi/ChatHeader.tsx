import type {ReactNode} from "react";
import {useEffect, useState} from "react";

import {ChannelMembersDialog} from "./ChannelMembersDialog.tsx";
import {Icon} from "./Icon.tsx";
import {prefill_search} from "./SearchBox.tsx";
import {show_video_call_button} from "./calls.ts";
import {request_video_call} from "./compose_actions.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {compose_blocked_reason} from "./permissions.ts";
import {go_back, phone_tab} from "./phone.ts";
import {route_hash, useRoute} from "./route.ts";
import * as tasks from "./tasks.ts";

type ChatHeaderProps = {
    avatar?: ReactNode;
    title: ReactNode;
    // A channel's header without one shows its member count, which
    // opens its member list, and its description.
    subtitle?: ReactNode;
    // Buttons at the header's end.
    actions?: ReactNode;
    // The tabs of a channel, or of a direct message conversation, which
    // has only its messages.
    tabs?: {
        stream_id: number | undefined;
        active: "messages" | "topics" | "tasks" | "files";
    };
};

export function ChatHeader({
    avatar,
    title,
    subtitle,
    actions,
    tabs,
}: ChatHeaderProps) {
    const route = useRoute();
    const state = useAppState();
    const subscription =
        tabs?.stream_id === undefined
            ? undefined
            : state.subscriptions.find((s) => s.stream_id === tabs.stream_id);
    const [showing_members, setShowingMembers] = useState(false);
    const open_task_count = useOpenTaskCount(tabs?.stream_id);
    // As in the mockup, the topics tab counts the topics with unread
    // messages.
    const unread_topics = new Set<string>();
    for (const conversation of state.unread.values()) {
        if (
            conversation.type === "channel" &&
            conversation.stream_id === tabs?.stream_id
        ) {
            unread_topics.add(conversation.topic);
        }
    }
    const shown_subtitle =
        subtitle ??
        (subscription && (
            <>
                <button
                    type="button"
                    className="moi-head-members"
                    onClick={() => {
                        setShowingMembers(true);
                    }}
                >
                    {t("channel_member_count", {
                        count: subscription.subscriber_count,
                    })}
                </button>
                {subscription.description !== "" &&
                    ` · ${subscription.description}`}
            </>
        ));
    return (
        <>
            <header className="moi-head">
                {phone_tab(route) === undefined && (
                    // Shown only in the phone layout, where screens
                    // open one at a time.
                    <button
                        type="button"
                        className="moi-iconbtn moi-head-back"
                        aria-label={t("back")}
                        onClick={() => {
                            go_back(route);
                        }}
                    >
                        <Icon name="back" size={24} />
                    </button>
                )}
                {avatar}
                <div className="moi-head-text">
                    <h1>{title}</h1>
                    {shown_subtitle !== undefined && (
                        <div className="moi-head-sub">{shown_subtitle}</div>
                    )}
                </div>
                {(subscription !== undefined ||
                    (actions !== undefined && actions !== false)) && (
                    <div className="moi-head-actions">
                        {actions}
                        {subscription !== undefined && (
                            <ChannelHeaderButtons
                                stream_id={subscription.stream_id}
                                name={subscription.name}
                                on_info={() => {
                                    setShowingMembers(true);
                                }}
                            />
                        )}
                    </div>
                )}
            </header>
            {tabs !== undefined && (
                <div className="moi-tabs" role="tablist">
                    <a
                        className="moi-tab"
                        role="tab"
                        aria-selected={tabs.active === "messages"}
                        href={
                            tabs.stream_id === undefined
                                ? undefined
                                : route_hash({
                                      view: "channel",
                                      stream_id: tabs.stream_id,
                                  })
                        }
                    >
                        <Icon name="chat" size={17} />
                        {t("messages_tab")}
                    </a>
                    {tabs.stream_id !== undefined && (
                        <a
                            className="moi-tab"
                            role="tab"
                            aria-selected={tabs.active === "topics"}
                            href={route_hash({
                                view: "topics",
                                stream_id: tabs.stream_id,
                            })}
                        >
                            <Icon name="hash" size={17} />
                            {t("topics_tab")}
                            <TabCount count={unread_topics.size} />
                        </a>
                    )}
                    {tabs.stream_id !== undefined && (
                        <a
                            className="moi-tab"
                            role="tab"
                            aria-selected={tabs.active === "tasks"}
                            href={route_hash({
                                view: "tasks",
                                stream_id: tabs.stream_id,
                            })}
                        >
                            <Icon name="list" size={17} />
                            {t("tasks_tab")}
                            <TabCount count={open_task_count} />
                        </a>
                    )}
                    {tabs.stream_id !== undefined && (
                        <a
                            className="moi-tab"
                            role="tab"
                            aria-selected={tabs.active === "files"}
                            href={route_hash({
                                view: "files",
                                stream_id: tabs.stream_id,
                            })}
                        >
                            <Icon name="clip" size={17} />
                            {t("files_tab")}
                        </a>
                    )}
                </div>
            )}
            {showing_members && subscription && (
                <ChannelMembersDialog
                    stream_id={subscription.stream_id}
                    on_close={() => {
                        setShowingMembers(false);
                    }}
                />
            )}
        </>
    );
}

function TabCount({count}: {count: number | undefined}) {
    if (count === undefined || count === 0) {
        return null;
    }
    return <span className="moi-tab-count">{count}</span>;
}

// The number of the channel's tasks not done yet, kept current as
// tasks are saved; undefined for a channel without a task board.
function useOpenTaskCount(stream_id: number | undefined): number | undefined {
    const [count, setCount] = useState<number>();
    useEffect(() => {
        if (stream_id === undefined) {
            return undefined;
        }
        async function load(): Promise<void> {
            try {
                const board = await tasks.get_channel_board(stream_id!);
                setCount(
                    board === undefined
                        ? undefined
                        : (await tasks.get_board_tasks(board.id)).filter(
                              (task) => !tasks.is_done(task),
                          ).length,
                );
            } catch {
                setCount(undefined);
            }
        }
        void load();
        return tasks.on_task_saved(() => {
            void load();
        });
    }, [stream_id]);
    return count;
}

// Starts a search of a direct message conversation's messages, like
// the channel header's search button.
export function DmSearchButton({user_ids}: {user_ids: number[]}) {
    const state = useAppState();
    const emails = user_ids.map((user_id) => state.users.get(user_id)?.email);
    if (emails.includes(undefined)) {
        return null;
    }
    return (
        <button
            type="button"
            className="moi-iconbtn moi-head-search"
            aria-label={t("search_in_conversation")}
            title={t("search_in_conversation")}
            onClick={() => {
                prefill_search(`dm:${emails.join(",")}`);
            }}
        >
            <Icon name="search" size={18} />
        </button>
    );
}

// The mockup's buttons at the end of a channel's header.
function ChannelHeaderButtons({
    stream_id,
    name,
    on_info,
}: {
    stream_id: number;
    name: string;
    on_info: () => void;
}) {
    const state = useAppState();
    const can_call =
        show_video_call_button(state.video_calls) &&
        compose_blocked_reason(state, {type: "channel", stream_id}) ===
            undefined;
    return (
        <>
            <button
                type="button"
                className="moi-iconbtn moi-head-search"
                aria-label={t("search_in_channel")}
                title={t("search_in_channel")}
                onClick={() => {
                    prefill_search(`channel:${name.replaceAll(" ", "+")}`);
                }}
            >
                <Icon name="search" size={18} />
            </button>
            {can_call && (
                <button
                    type="button"
                    className="moi-iconbtn moi-head-call"
                    aria-label={t("add_video_call")}
                    title={t("add_video_call")}
                    onClick={() => {
                        request_video_call(stream_id);
                    }}
                >
                    <Icon name="video" size={18} />
                </button>
            )}
            <button
                type="button"
                className="moi-iconbtn"
                aria-label={t("channel_info")}
                title={t("channel_info")}
                onClick={on_info}
            >
                <Icon name="info" size={18} />
            </button>
        </>
    );
}
