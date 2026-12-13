import type {ReactNode} from "react";
import {Fragment, useEffect, useState} from "react";

import * as emojisets from "../emojisets.ts";

import {FilesView} from "./FilesView.tsx";
import {Inbox} from "./Inbox.tsx";
import {Lightbox} from "./Lightbox.tsx";
import {MessageView} from "./MessageView.tsx";
import {MyTasks} from "./MyTasks.tsx";
import {People} from "./People.tsx";
import {RecentConversations} from "./RecentConversations.tsx";
import {Reminders} from "./Reminders.tsx";
import {ScheduledMessages} from "./ScheduledMessages.tsx";
import {Sidebar} from "./Sidebar.tsx";
import {TaskDetail} from "./TaskDetail.tsx";
import {TasksView} from "./TasksView.tsx";
import {TopicsView} from "./TopicsView.tsx";
import {UserCard} from "./UserCard.tsx";
import {topic_name} from "./conversation.ts";
import {apply_display_settings} from "./display_settings.ts";
import {useFeedback} from "./feedback.ts";
import {useAppState} from "./hooks.ts";
import {set_language, t} from "./i18n.ts";
import {
    notify_about_message,
    request_permission_on_first_click,
    tab_title,
} from "./notifications.ts";
import * as presence from "./presence.ts";
import {route_hash, useRoute} from "./route.ts";
import {useKeyboardShortcuts} from "./shortcuts.ts";
import * as store from "./store.ts";
import {useOpenUserCard} from "./user_card.ts";

type LoadStatus = "loading" | "ready" | "error";

// Applies the user's display settings whenever they change.
function DisplaySettings() {
    const {display} = useAppState();
    useEffect(() => {
        apply_display_settings(display);
    }, [display]);
    return null;
}

// Notifies about new messages, and counts the unread ones in the
// browser tab's title.
function Notifications() {
    const state = useAppState();
    const title = tab_title(state);
    useEffect(() => {
        document.title = title;
    }, [title]);
    useEffect(
        () =>
            store.on_new_message((message) => {
                const current = store.get_state();
                if (current !== undefined) {
                    notify_about_message(current, message);
                }
            }),
        [],
    );
    useEffect(() => {
        request_permission_on_first_click(store.get_state);
    }, []);
    return null;
}

// t() reads the language set here, so changing the language in the
// settings renders the whole app again from scratch.
function Language({children}: {children: ReactNode}) {
    const {language} = useAppState();
    set_language(language);
    useEffect(() => {
        document.documentElement.lang = language;
    }, [language]);
    return <Fragment key={language}>{children}</Fragment>;
}

export function App() {
    const [status, setStatus] = useState<LoadStatus>("loading");
    useKeyboardShortcuts();

    useEffect(() => {
        void (async () => {
            try {
                const state = await store.load();
                set_language(state.language);
                // Without the sprite sheet, emoji show as their
                // ":name:" text, which is what the "text" emoji set asks for.
                if (state.emojiset !== "text") {
                    emojisets.initialize(state.emojiset);
                }
                presence.initialize(state.presence_ping_interval_seconds);
                if (state.sidebar_recent_first) {
                    void store.load_channel_activity();
                }
                document.title = `${state.realm_name} - Uway Chat`;
                setStatus("ready");
            } catch {
                setStatus("error");
            }
        })();
    }, []);

    if (status !== "ready") {
        return (
            <div className="moi-status">
                {status === "loading" ? t("loading") : t("load_error")}
            </div>
        );
    }

    return (
        <Language>
            <LoadedApp />
        </Language>
    );
}

function LoadedApp() {
    const route = useRoute();
    const feedback = useFeedback();
    const open_user_id = useOpenUserCard();

    // A topic opens beside its channel's messages, as a thread.
    const thread_route =
        route.view === "channel" && route.topic !== undefined
            ? route
            : undefined;
    const main_route =
        route.view === "channel" && route.topic !== undefined
            ? {view: "channel" as const, stream_id: route.stream_id}
            : route;
    // A task's details open beside the tasks, like a thread.
    const open_task =
        (route.view === "tasks" || route.view === "my-tasks") &&
        route.task_id !== undefined
            ? {
                  task_id: route.task_id,
                  close_href: route_hash(
                      route.view === "tasks"
                          ? {view: "tasks", stream_id: route.stream_id}
                          : {view: "my-tasks"},
                  ),
              }
            : undefined;
    const side_panel_open =
        thread_route !== undefined || open_task !== undefined;

    return (
        <div className={`moi-app${side_panel_open ? " thread-open" : ""}`}>
            <DisplaySettings />
            <Notifications />
            <Sidebar route={route} />
            <main className="moi-chat">
                {route.view === "inbox" && <Inbox />}
                {route.view === "recent" && <RecentConversations />}
                {route.view === "people" && <People />}
                {route.view === "scheduled" && <ScheduledMessages />}
                {route.view === "reminders" && <Reminders />}
                {route.view === "topics" && (
                    <TopicsView
                        key={route.stream_id}
                        stream_id={route.stream_id}
                    />
                )}
                {route.view === "files" && (
                    <FilesView
                        key={route.stream_id}
                        stream_id={route.stream_id}
                    />
                )}
                {route.view === "my-tasks" && <MyTasks />}
                {route.view === "tasks" && (
                    <TasksView
                        key={route.stream_id}
                        stream_id={route.stream_id}
                    />
                )}
                {main_route.view !== "inbox" &&
                    main_route.view !== "recent" &&
                    main_route.view !== "people" &&
                    main_route.view !== "scheduled" &&
                    main_route.view !== "reminders" &&
                    main_route.view !== "topics" &&
                    main_route.view !== "files" &&
                    main_route.view !== "tasks" &&
                    main_route.view !== "my-tasks" && (
                        <MessageView
                            key={JSON.stringify(main_route)}
                            route={main_route}
                        />
                    )}
                {open_user_id !== undefined && (
                    <UserCard user_id={open_user_id} />
                )}
                {feedback !== undefined && (
                    <div className="moi-feedback" role="status">
                        <strong>{feedback.title}</strong> {feedback.text}
                    </div>
                )}
            </main>
            {thread_route !== undefined && (
                <aside
                    className="moi-thread"
                    aria-label={topic_name(thread_route.topic ?? "")}
                >
                    <MessageView
                        key={JSON.stringify(thread_route)}
                        route={thread_route}
                        panel
                    />
                </aside>
            )}
            {open_task !== undefined && (
                <aside className="moi-thread" aria-label={t("task_details")}>
                    <TaskDetail
                        key={open_task.task_id}
                        task_id={open_task.task_id}
                        close_href={open_task.close_href}
                    />
                </aside>
            )}
            <Lightbox />
        </div>
    );
}
