import {useSyncExternalStore} from "react";

import type {Route} from "./route.ts";
import {route_hash} from "./route.ts";

// The phone layout (web/styles/moi.css uses the same width): one
// screen at a time, with tabs at the bottom.
const phone_query = "(width < 760px)";

function subscribe_phone(listener: () => void): () => void {
    const query = window.matchMedia(phone_query);
    query.addEventListener("change", listener);
    return () => {
        query.removeEventListener("change", listener);
    };
}

export function useIsPhone(): boolean {
    return useSyncExternalStore(subscribe_phone, () => window.matchMedia(phone_query).matches);
}

export type PhoneTab = "messages" | "channels" | "people" | "my-tasks" | "me";

// The tab a route is, if it is one of the phone's tabs rather than a
// screen opened from one.
export function phone_tab(route: Route): PhoneTab | undefined {
    if (
        route.view === "messages" ||
        route.view === "channels" ||
        route.view === "people" ||
        route.view === "me"
    ) {
        return route.view;
    }
    if (route.view === "my-tasks" && route.task_id === undefined) {
        return "my-tasks";
    }
    return undefined;
}

// The tab the user was last on, which the screens opened from it go
// back to.
let last_tab: PhoneTab = "messages";

export function remember_tab(tab: PhoneTab): void {
    last_tab = tab;
}

// Goes back to the screen `route` was opened from: a topic to its
// channel, a task to its board, a settings section to the list of
// sections, anything else to the last tab. Going back through the
// browser's history instead could leave the app when it was opened
// from a link.
export function go_back(route: Route): void {
    let parent: Route = {view: last_tab};
    if (route.view === "channel" && route.topic !== undefined) {
        parent = {view: "channel", stream_id: route.stream_id};
    } else if (route.view === "tasks" && route.task_id !== undefined) {
        parent = {view: "tasks", stream_id: route.stream_id};
    } else if (route.view === "my-tasks") {
        parent = {view: "my-tasks"};
    } else if (route.view === "settings" && route.section !== undefined) {
        parent = {view: "settings"};
    }
    window.location.hash = route_hash(parent);
}
