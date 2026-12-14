// The old web app's keyboard shortcuts for moving between views and
// conversations. Shortcuts that act on the selected message or the
// compose box come with those features.

import {useEffect} from "react";

import {channel_sections, load_collapsed_sections} from "./channel_sections.ts";
import {show_feedback} from "./feedback.ts";
import {t} from "./i18n.ts";
import type {ChannelInfo} from "./next_unread.ts";
import {channel_topic_names, get_next_topic, get_next_unread_dm} from "./next_unread.ts";
import type {Route} from "./route.ts";
import {parse_hash, route_hash} from "./route.ts";
import * as store from "./store.ts";
import type {State} from "./store.ts";

export const is_mac = navigator.userAgent.includes("Mac");

export function is_typing_target(target: EventTarget | null): boolean {
    return (
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
    );
}

function go_to(route: Route): void {
    window.location.hash = route_hash(route);
}

// The view the app opens on, as the user's "Home view" setting picks.
export function home_view_route(state: State): Route {
    switch (state.web_home_view) {
        case "recent_topics":
            return {view: "recent"};
        case "all_messages":
            return {view: "feed"};
        default:
            return {view: "inbox"};
    }
}

// The sidebar's channels in order, with those in collapsed sections
// last.
function sorted_channels_info(state: State): ChannelInfo[] {
    const collapsed = load_collapsed_sections();
    return channel_sections(state)
        .toSorted((a, b) => Number(collapsed.has(a.id)) - Number(collapsed.has(b.id)))
        .flatMap((section) =>
            [...section.visible, ...section.muted, ...section.inactive].map((subscription) => ({
                channel_id: subscription.stream_id,
                is_collapsed: collapsed.has(section.id),
            })),
        );
}

async function go_to_next_topic(state: State, route: Route, only_followed: boolean): Promise<void> {
    const curr_stream_id = route.view === "channel" ? route.stream_id : undefined;
    const curr_topic = route.view === "channel" ? route.topic : undefined;
    const channels = sorted_channels_info(state);
    // Fetch the topics of the channels that could have the next unread
    // topic, so that topics are in the same order as in the old app.
    const stream_ids = new Set(
        state.unread
            .values()
            .flatMap((conversation) =>
                conversation.type === "channel" ? [conversation.stream_id] : [],
            ),
    );
    if (curr_stream_id !== undefined) {
        stream_ids.add(curr_stream_id);
    }
    const recent_topics = new Map<number, store.Topic[]>();
    await Promise.all(
        stream_ids.values().map(async (stream_id) => {
            try {
                recent_topics.set(stream_id, await store.fetch_topics(stream_id));
            } catch {
                // The unread topics are still in order of their unread
                // messages.
            }
        }),
    );
    const next = get_next_topic(
        state,
        curr_stream_id,
        curr_topic,
        only_followed,
        channels,
        channel_topic_names(state, recent_topics),
    );
    if (next === undefined) {
        show_feedback({
            title: t("all_done"),
            text: t(only_followed ? "no_unread_followed_topics" : "no_more_unread_topics"),
        });
        return;
    }
    go_to({view: "channel", stream_id: next.stream_id, topic: next.topic});
}

function go_to_next_dm(state: State, route: Route): void {
    const next = get_next_unread_dm(state, route.view === "dm" ? route.user_ids : undefined);
    if (next === undefined) {
        show_feedback({title: t("all_done"), text: t("no_more_unread_dms")});
        return;
    }
    go_to({view: "dm", user_ids: next});
}

function cycle_channel(state: State, route: Route, step: 1 | -1): void {
    if (route.view !== "channel") {
        return;
    }
    const channel_ids = sorted_channels_info(state).map(({channel_id}) => channel_id);
    const index = channel_ids.indexOf(route.stream_id);
    const next =
        channel_ids[index === -1 ? 0 : (index + step + channel_ids.length) % channel_ids.length];
    if (next !== undefined) {
        go_to({view: "channel", stream_id: next});
    }
}

function scroll_messages(how: "page_up" | "page_down" | "top" | "bottom"): boolean {
    const list = document.querySelector(".moi-stream");
    if (list === null) {
        return false;
    }
    const page = list.clientHeight * 0.9;
    switch (how) {
        case "page_up":
            list.scrollBy({top: -page});
            break;
        case "page_down":
            list.scrollBy({top: page});
            break;
        case "top":
            list.scrollTop = 0;
            break;
        case "bottom":
            list.scrollTop = list.scrollHeight;
            break;
    }
    return true;
}

// Returns whether the key was a shortcut.
function handle_key(event: KeyboardEvent, state: State): boolean {
    const route = parse_hash(window.location.hash);
    // Ctrl+[ goes to the home view, whatever the Esc setting.
    if (event.ctrlKey && event.key === "[") {
        go_to(home_view_route(state));
        return true;
    }
    if ((is_mac ? event.metaKey : event.ctrlKey) && event.key === "@") {
        go_to({view: "mentions"});
        return true;
    }
    if (event.altKey || event.metaKey || event.ctrlKey) {
        return false;
    }
    switch (event.key) {
        case "Escape":
            if (!state.web_escape_navigates_to_home_view) {
                return false;
            }
            go_to(home_view_route(state));
            return true;
        case "I":
            go_to({view: "inbox"});
            return true;
        case "t":
            go_to({view: "recent"});
            return true;
        case "a":
            go_to({view: "feed"});
            return true;
        case "*":
            go_to({view: "starred"});
            return true;
        case "n":
        case "N":
            void go_to_next_topic(state, route, event.key === "N");
            return true;
        case "p":
            go_to_next_dm(state, route);
            return true;
        case "A":
            cycle_channel(state, route, -1);
            return true;
        case "D":
            cycle_channel(state, route, 1);
            return true;
        case "PageUp":
            return scroll_messages("page_up");
        case "PageDown":
            return scroll_messages("page_down");
        case " ":
            // Space still presses a focused button or link.
            if (
                event.target instanceof HTMLButtonElement ||
                event.target instanceof HTMLAnchorElement
            ) {
                return false;
            }
            return scroll_messages(event.shiftKey ? "page_up" : "page_down");
        case "Home":
            return scroll_messages("top");
        case "End":
            return scroll_messages("bottom");
    }
    return false;
}

export function useKeyboardShortcuts(): void {
    useEffect(() => {
        function on_keydown(event: KeyboardEvent): void {
            const state = store.get_state();
            if (
                state === undefined ||
                event.defaultPrevented ||
                is_typing_target(event.target) ||
                // An open menu or dialog handles its own keys.
                document.querySelector("#moi-root [role='menu'], #moi-root dialog[open]") !== null
            ) {
                return;
            }
            if (handle_key(event, state)) {
                event.preventDefault();
            }
        }
        document.addEventListener("keydown", on_keydown);
        return () => {
            document.removeEventListener("keydown", on_keydown);
        };
    }, []);
}
