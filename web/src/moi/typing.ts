// Typing notifications, as in the old web app's typing.ts (telling the
// server the user is typing) and typing_events.ts (showing who else is
// typing). typing_status.ts decides when to tell the server.

import {useSyncExternalStore} from "react";

import type {Recipient, TypingStatusWorker} from "../typing_status.ts";
import * as typing_status from "../typing_status.ts";

import type {ComposeTarget} from "./Composer.tsx";
import {api_post} from "./api.ts";
import type {Route} from "./route.ts";
import type {State} from "./store.ts";

export type TypingSettings = {
    send_private_typing_notifications: boolean;
    send_stream_typing_notifications: boolean;
    started_wait_period_ms: number;
    stopped_wait_period_ms: number;
    started_expiry_period_ms: number;
};

// More people than this typing show as "Several people are typing…".
export const MAX_TYPISTS_SHOWN = 3;

async function notify_server(
    settings: TypingSettings,
    to: Recipient,
    op: "start" | "stop",
): Promise<void> {
    if (to.notification_event_type !== "typing") {
        return;
    }
    try {
        if (to.message_type === "direct" && settings.send_private_typing_notifications) {
            await api_post("typing", {type: "direct", to: to.ids, op});
        } else if (to.message_type === "stream" && settings.send_stream_typing_notifications) {
            await api_post("typing", {
                type: "stream",
                stream_id: to.stream_id,
                topic: to.topic,
                op,
            });
        }
    } catch {
        // Like the old web app, failures are ignored.
    }
}

function worker(settings: TypingSettings): TypingStatusWorker {
    return {
        get_current_time: () => Date.now(),
        notify_server_start(to) {
            void notify_server(settings, to, "start");
        },
        notify_server_stop(to) {
            void notify_server(settings, to, "stop");
        },
    };
}

export function compose_recipient(target: ComposeTarget, topic: string): Recipient {
    if (target.type === "dm") {
        return {
            message_type: "direct",
            notification_event_type: "typing",
            ids: target.user_ids,
        };
    }
    return {
        message_type: "stream",
        notification_event_type: "typing",
        stream_id: target.stream_id,
        topic: target.topic ?? topic.trim(),
    };
}

// Called as the user types: `recipient` is where the compose box
// sends, or null once it is empty.
export function update(state: State, recipient: Recipient | null): void {
    typing_status.update(
        worker(state.typing),
        recipient,
        state.typing.started_wait_period_ms,
        state.typing.stopped_wait_period_ms,
    );
}

export function stop(state: State): void {
    update(state, null);
}

// Who is typing, by conversation key: "direct:<sorted ids of everyone
// in the conversation>" or "topic:<stream id>:<lowercase topic>", as
// topics are case-insensitive.
const typists = new Map<string, number[]>();
const expiry_timers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
    version += 1;
    for (const listener of listeners) {
        listener();
    }
}

export function direct_key(user_ids: number[]): string {
    return `direct:${[...new Set(user_ids)].toSorted((a, b) => a - b).join(",")}`;
}

export function topic_key(stream_id: number, topic: string): string {
    return `topic:${stream_id}:${topic.toLowerCase()}`;
}

function remove_typist(key: string, user_id: number): void {
    typists.set(
        key,
        (typists.get(key) ?? []).filter((typist) => typist !== user_id),
    );
}

export type TypingEvent = {op: "start" | "stop"; sender_id: number} & (
    | {message_type: "direct"; recipient_ids: number[]}
    | {message_type: "stream"; stream_id: number; topic: string}
);

// A start event shows the typist until a stop event or until the
// server's expiry period passes without another start event.
export function handle_event(event: TypingEvent, expiry_period_ms: number): void {
    const key =
        event.message_type === "direct"
            ? direct_key(event.recipient_ids)
            : topic_key(event.stream_id, event.topic);
    const timer_key = `${key}|${event.sender_id}`;
    clearTimeout(expiry_timers.get(timer_key));
    expiry_timers.delete(timer_key);
    remove_typist(key, event.sender_id);
    if (event.op === "start") {
        typists.set(key, [...(typists.get(key) ?? []), event.sender_id]);
        expiry_timers.set(
            timer_key,
            setTimeout(() => {
                expiry_timers.delete(timer_key);
                remove_typist(key, event.sender_id);
                changed();
            }, expiry_period_ms),
        );
    }
    changed();
}

export function clear(): void {
    for (const timer of expiry_timers.values()) {
        clearTimeout(timer);
    }
    expiry_timers.clear();
    typists.clear();
    changed();
}

// Who else is typing in the conversation that the view shows; like
// the old web app, nobody for views of more than one conversation.
// The server also sends our own typing, from this or another device.
export function route_typists(route: Route, my_user_id: number): number[] {
    let key;
    if (route.view === "dm") {
        key = direct_key([...route.user_ids, my_user_id]);
    } else if (route.view === "channel" && route.topic !== undefined) {
        key = topic_key(route.stream_id, route.topic);
    } else {
        return [];
    }
    return (typists.get(key) ?? []).filter((user_id) => user_id !== my_user_id);
}

export function useTypists(route: Route, my_user_id: number): number[] {
    useSyncExternalStore(
        (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        () => version,
    );
    return route_typists(route, my_user_id);
}
