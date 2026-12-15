import {useSyncExternalStore} from "react";

// The current view, stored in the URL hash so that reloading the page
// or sharing the link opens the same view.
// Views that list messages from every conversation, like the old web
// app's views in the top of its left sidebar.
const message_feed_views = ["feed", "mentions", "reactions", "starred"] as const;
export type Route =
    | {view: "inbox"}
    // The phone's tabs besides "people" and "my-tasks": every
    // conversation, the channels, and the user's own settings.
    | {view: "messages"}
    | {view: "channels"}
    | {view: "me"}
    | {view: "recent"}
    | {view: "people"}
    | {view: "photos"}
    | {view: "scheduled"}
    | {view: "reminders"}
    | {view: "search"; query: string}
    | {view: "feed"}
    | {view: "mentions"}
    | {view: "reactions"}
    | {view: "starred"}
    | {view: "channel"; stream_id: number; topic?: string}
    | {view: "topics"; stream_id: number}
    | {view: "files"; stream_id: number}
    // task_id opens the task's details in place of the channel's tasks.
    | {view: "tasks"; stream_id: number; task_id?: number}
    | {view: "my-tasks"; task_id?: number}
    | {view: "dm"; user_ids: number[]};

export function route_hash(route: Route): string {
    if (route.view === "channel") {
        return route.topic === undefined
            ? `#channel/${route.stream_id}`
            : `#channel/${route.stream_id}/${encodeURIComponent(route.topic)}`;
    }
    if (route.view === "topics" || route.view === "files") {
        return `#${route.view}/${route.stream_id}`;
    }
    if (route.view === "tasks") {
        return route.task_id === undefined
            ? `#tasks/${route.stream_id}`
            : `#tasks/${route.stream_id}/${route.task_id}`;
    }
    if (route.view === "my-tasks") {
        return route.task_id === undefined ? "#my-tasks" : `#my-tasks/${route.task_id}`;
    }
    if (route.view === "dm") {
        return `#dm/${route.user_ids.join(",")}`;
    }
    if (route.view === "search") {
        return `#search/${encodeURIComponent(route.query)}`;
    }
    return `#${route.view}`;
}

export function parse_hash(hash: string): Route {
    const [view, first, second] = hash.replace(/^#/, "").split("/", 3);
    if (view === "recent") {
        return {view: "recent"};
    }
    if (view === "people") {
        return {view: "people"};
    }
    if (view === "photos") {
        return {view: "photos"};
    }
    if (view === "messages" || view === "channels" || view === "me") {
        return {view};
    }
    if (view === "scheduled") {
        return {view: "scheduled"};
    }
    if (view === "reminders") {
        return {view: "reminders"};
    }
    if (view === "search" && first !== undefined && first !== "") {
        return {view: "search", query: decodeURIComponent(first)};
    }
    const feed_view = message_feed_views.find((name) => name === view);
    if (feed_view !== undefined) {
        return {view: feed_view};
    }
    if (view === "channel" && first !== undefined && Number(first) > 0) {
        return second === undefined
            ? {view: "channel", stream_id: Number(first)}
            : {view: "channel", stream_id: Number(first), topic: decodeURIComponent(second)};
    }
    if (view === "topics" && first !== undefined && Number(first) > 0) {
        return {view: "topics", stream_id: Number(first)};
    }
    if (view === "files" && first !== undefined && Number(first) > 0) {
        return {view: "files", stream_id: Number(first)};
    }
    if (view === "tasks" && first !== undefined && Number(first) > 0) {
        return second !== undefined && Number(second) > 0
            ? {view: "tasks", stream_id: Number(first), task_id: Number(second)}
            : {view: "tasks", stream_id: Number(first)};
    }
    if (view === "my-tasks") {
        return first !== undefined && Number(first) > 0
            ? {view: "my-tasks", task_id: Number(first)}
            : {view: "my-tasks"};
    }
    if (view === "dm" && first !== undefined) {
        const user_ids = first.split(",").map(Number);
        if (user_ids.every((user_id) => user_id > 0)) {
            return {view: "dm", user_ids};
        }
    }
    return {view: "inbox"};
}

function subscribe_hash(listener: () => void): () => void {
    window.addEventListener("hashchange", listener);
    return () => {
        window.removeEventListener("hashchange", listener);
    };
}

export function useRoute(): Route {
    const hash = useSyncExternalStore(subscribe_hash, () => window.location.hash);
    return parse_hash(hash);
}
