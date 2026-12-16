import {useSyncExternalStore} from "react";

import {fetch_topics} from "./store.ts";

// The current view, stored in the URL hash so that reloading the page
// or sharing the link opens the same view.
// Views that list messages from every conversation, like the old web
// app's views in the top of its left sidebar.
const message_feed_views = ["feed", "mentions", "reactions", "starred"] as const;
// The sections of the settings page, by their name in the URL.
export const SETTINGS_SECTIONS = ["trang-thai", "ai"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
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
    // Without a section, phones list the sections, and computers show
    // the first one.
    | {view: "settings"; section?: SettingsSection}
    | {view: "dm"; user_ids: number[]};

// A task's topic is named "#<number> <title>", so its links use only
// the number, keeping the title out of the URL.
const task_topic_regex = /^#(\d+) /;
// Task topics by "<stream_id>/<number>", for opening short links.
const task_topics = new Map<string, string>();
const resolving_task_topics = new Set<string>();
const route_listeners = new Set<() => void>();
let task_topics_version = 0;

function resolve_task_topic(stream_id: number, task_number: number): void {
    const key = `${stream_id}/${task_number}`;
    if (resolving_task_topics.has(key)) {
        return;
    }
    resolving_task_topics.add(key);
    void (async () => {
        try {
            const topics = await fetch_topics(stream_id);
            // A topic moved away keeps the number, so the latest wins.
            const oldest_first = topics.toSorted((a, b) => a.max_id - b.max_id);
            for (const topic of oldest_first) {
                const number = task_topic_regex.exec(topic.name)?.[1];
                if (number !== undefined) {
                    task_topics.set(`${stream_id}/${number}`, topic.name);
                }
            }
        } catch {
            return;
        }
        task_topics_version += 1;
        for (const listener of route_listeners) {
            listener();
        }
    })();
}

export function route_hash(route: Route): string {
    if (route.view === "channel") {
        if (route.topic === undefined) {
            return `#channel/${route.stream_id}`;
        }
        const task_number = task_topic_regex.exec(route.topic)?.[1];
        if (task_number !== undefined) {
            task_topics.set(`${route.stream_id}/${task_number}`, route.topic);
            return `#channel/${route.stream_id}/viec/${task_number}`;
        }
        return `#channel/${route.stream_id}/${encodeURIComponent(route.topic)}`;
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
    if (route.view === "settings") {
        return route.section === undefined ? "#cai-dat" : `#cai-dat/${route.section}`;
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
    const [view, first, second, third] = hash.replace(/^#/, "").split("/", 4);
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
        if (second === "viec" && third !== undefined && Number(third) > 0) {
            const topic = task_topics.get(`${Number(first)}/${Number(third)}`);
            if (topic === undefined) {
                resolve_task_topic(Number(first), Number(third));
                return {view: "channel", stream_id: Number(first)};
            }
            return {view: "channel", stream_id: Number(first), topic};
        }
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
    if (view === "cai-dat") {
        const section = SETTINGS_SECTIONS.find((name) => name === first);
        return section === undefined ? {view: "settings"} : {view: "settings", section};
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
    route_listeners.add(listener);
    return () => {
        window.removeEventListener("hashchange", listener);
        route_listeners.delete(listener);
    };
}

export function useRoute(): Route {
    // Includes the version so that short links render again once
    // their task topic is known.
    const snapshot = useSyncExternalStore(
        subscribe_hash,
        () => `${task_topics_version}${window.location.hash}`,
    );
    return parse_hash(snapshot.replace(/^\d+/, ""));
}
