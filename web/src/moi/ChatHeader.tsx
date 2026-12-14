import type {ReactNode} from "react";
import {useState} from "react";

import {ChannelMembersDialog} from "./ChannelMembersDialog.tsx";
import {Icon} from "./Icon.tsx";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {go_back, phone_tab} from "./phone.ts";
import {route_hash, useRoute} from "./route.ts";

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
                {actions !== undefined && actions !== false && (
                    <div className="moi-head-actions">{actions}</div>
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
