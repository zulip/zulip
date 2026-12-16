import type {ReactNode} from "react";
import {Fragment, useEffect, useState} from "react";

import * as emojisets from "../emojisets.ts";

import {FilesView} from "./FilesView.tsx";
import {Inbox} from "./Inbox.tsx";
import {Lightbox} from "./Lightbox.tsx";
import {MessageView} from "./MessageView.tsx";
import {MyTasks} from "./MyTasks.tsx";
import {People} from "./People.tsx";
import {
    PhoneChannels,
    PhoneConversations,
    PhoneMe,
    PhoneTabBar,
} from "./Phone.tsx";
import {PhotosView} from "./PhotosView.tsx";
import {RecentConversations} from "./RecentConversations.tsx";
import {Reminders} from "./Reminders.tsx";
import {ScheduledMessages} from "./ScheduledMessages.tsx";
import {SettingsView} from "./SettingsView.tsx";
import {Rail, Sidebar} from "./Sidebar.tsx";
import {TaskDetail} from "./TaskDetail.tsx";
import {TaskPanel} from "./TaskPanel.tsx";
import {TasksView} from "./TasksView.tsx";
import {TopicsView} from "./TopicsView.tsx";
import {UserCard} from "./UserCard.tsx";
import {apply_display_settings} from "./display_settings.ts";
import {useFeedback} from "./feedback.ts";
import {useAppState} from "./hooks.ts";
import {set_language, t} from "./i18n.ts";
import {
    close_notifications_on_focus,
    close_read_notifications,
    notify_about_message,
    request_permission_on_first_click,
    tab_title,
} from "./notifications.ts";
import {go_back, phone_tab, remember_tab, useIsPhone} from "./phone.ts";
import * as presence from "./presence.ts";
import type {Route} from "./route.ts";
import {route_hash, useRoute} from "./route.ts";
import {home_view_route, useKeyboardShortcuts} from "./shortcuts.ts";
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
        close_notifications_on_focus();
    }, []);
    useEffect(() => {
        close_read_notifications(state);
    });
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

// Installed on a phone's home screen, swiping right from the screen's
// left edge goes back, like a phone app's back gesture. In the browser,
// that swipe already goes back through the browser's history.
const SWIPE_EDGE_PX = 24;
const SWIPE_DISTANCE_PX = 80;

function useSwipeBack(route: Route, enabled: boolean): void {
    useEffect(() => {
        if (
            !enabled ||
            !window.matchMedia("(display-mode: standalone)").matches
        ) {
            return undefined;
        }
        let start: {x: number; y: number} | undefined;
        function on_start(event: TouchEvent): void {
            const touch = event.touches[0];
            start =
                touch !== undefined && touch.clientX < SWIPE_EDGE_PX
                    ? {x: touch.clientX, y: touch.clientY}
                    : undefined;
        }
        function on_end(event: TouchEvent): void {
            const touch = event.changedTouches[0];
            if (start === undefined || touch === undefined) {
                return;
            }
            const dx = touch.clientX - start.x;
            const dy = Math.abs(touch.clientY - start.y);
            start = undefined;
            if (dx > SWIPE_DISTANCE_PX && dy < dx / 2) {
                go_back(route);
            }
        }
        document.addEventListener("touchstart", on_start, {passive: true});
        document.addEventListener("touchend", on_end, {passive: true});
        return () => {
            document.removeEventListener("touchstart", on_start);
            document.removeEventListener("touchend", on_end);
        };
    }, [route, enabled]);
}

function LoadedApp() {
    const is_phone = useIsPhone();
    const hash_route = useRoute();
    const state = useAppState();
    // Phones open on the "Tin nhắn" tab, computers on the view chosen
    // in the user's "Home view" setting.
    let route = hash_route;
    if (window.location.hash === "") {
        route = is_phone ? {view: "messages"} : home_view_route(state);
    }
    const tab = is_phone ? phone_tab(route) : undefined;
    useEffect(() => {
        if (tab !== undefined) {
            remember_tab(tab);
        }
    }, [tab]);
    useSwipeBack(route, is_phone && tab === undefined);
    const feedback = useFeedback();
    const open_user_id = useOpenUserCard();

    // A task's details replace the tasks in the main pane.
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
    // The task panel shows the channel's tasks beside its views, and
    // the user's own tasks elsewhere; not beside the tasks themselves.
    const task_panel_stream_id =
        route.view === "channel" ||
        route.view === "topics" ||
        route.view === "files"
            ? route.stream_id
            : undefined;
    const show_task_panel =
        !is_phone &&
        route.view !== "tasks" &&
        route.view !== "my-tasks" &&
        route.view !== "photos" &&
        route.view !== "settings";

    return (
        <div
            className={`moi-app${show_task_panel ? " task-panel-open" : ""}${tab === undefined ? "" : " phone-tab"}`}
        >
            <DisplaySettings />
            <Notifications />
            <Rail route={route} />
            <Sidebar route={route} />
            <main className="moi-chat">
                {route.view === "inbox" && <Inbox />}
                {route.view === "messages" && (
                    <PhoneConversations route={route} />
                )}
                {route.view === "channels" && <PhoneChannels route={route} />}
                {route.view === "me" && <PhoneMe />}
                {route.view === "recent" && <RecentConversations />}
                {route.view === "people" && <People />}
                {route.view === "photos" && <PhotosView />}
                {route.view === "scheduled" && <ScheduledMessages />}
                {route.view === "reminders" && <Reminders />}
                {route.view === "settings" && (
                    <SettingsView section={route.section} />
                )}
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
                {open_task !== undefined && (
                    <TaskDetail
                        key={open_task.task_id}
                        task_id={open_task.task_id}
                        close_href={open_task.close_href}
                    />
                )}
                {open_task === undefined && route.view === "my-tasks" && (
                    <MyTasks />
                )}
                {open_task === undefined && route.view === "tasks" && (
                    <TasksView
                        key={route.stream_id}
                        stream_id={route.stream_id}
                    />
                )}
                {route.view !== "inbox" &&
                    route.view !== "messages" &&
                    route.view !== "channels" &&
                    route.view !== "me" &&
                    route.view !== "recent" &&
                    route.view !== "people" &&
                    route.view !== "photos" &&
                    route.view !== "scheduled" &&
                    route.view !== "reminders" &&
                    route.view !== "settings" &&
                    route.view !== "topics" &&
                    route.view !== "files" &&
                    route.view !== "tasks" &&
                    route.view !== "my-tasks" && (
                        <MessageView
                            key={JSON.stringify(route)}
                            route={route}
                            panel={
                                route.view === "channel" &&
                                route.topic !== undefined
                            }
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
            {show_task_panel && (
                <TaskPanel
                    key={task_panel_stream_id ?? "mine"}
                    stream_id={task_panel_stream_id}
                />
            )}
            {tab !== undefined && <PhoneTabBar route={route} />}
            <Lightbox />
        </div>
    );
}
