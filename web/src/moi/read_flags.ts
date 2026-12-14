// Marking messages as read or unread, following the old web app's
// unread_ops: whole conversations are updated on the server in batches
// with POST /messages/flags/narrow, and the store follows the
// resulting update_message_flags events.

import * as z from "zod/mini";

import {ApiError, api_post} from "./api.ts";
import {show_feedback} from "./feedback.ts";
import {t} from "./i18n.ts";
import type {Route} from "./route.ts";
import type {State} from "./store.ts";

const BATCH_SIZE = 1000;
// Retries of a request that fails with a server or network error.
const MAX_RETRIES = 5;

const response_schema = z.object({
    updated_count: z.number(),
    last_processed_id: z.nullable(z.number()),
    found_newest: z.boolean(),
});

const rate_limit_schema = z.object({"retry-after": z.number()});

async function sleep(seconds: number): Promise<void> {
    await new Promise((resolve) => {
        setTimeout(resolve, seconds * 1000);
    });
}

async function update_read_flags_for_narrow(
    narrow: object[],
    op: "add" | "remove",
    // The first message to update; by default, the oldest.
    first_message_id?: number,
): Promise<void> {
    // "oldest" rather than "first_unread", which would skip unread
    // messages in muted conversations.
    let anchor: "oldest" | number = first_message_id ?? "oldest";
    let include_anchor = first_message_id !== undefined;
    let updated = 0;
    let attempt = 0;
    let showed_progress = false;
    const progress_key = op === "add" ? "marking_read" : "marking_unread";
    for (;;) {
        let data;
        try {
            data = response_schema.parse(
                await api_post("messages/flags/narrow", {
                    anchor: String(anchor),
                    include_anchor,
                    num_before: 0,
                    num_after: BATCH_SIZE,
                    op,
                    flag: "read",
                    narrow,
                }),
            );
        } catch (error) {
            if (error instanceof ApiError && error.status === 429) {
                const retry_after = rate_limit_schema.safeParse(error.data);
                await sleep(retry_after.success ? retry_after.data["retry-after"] : 1);
                continue;
            }
            const is_transient = !(error instanceof ApiError) || error.status >= 500;
            if (is_transient && attempt < MAX_RETRIES) {
                await sleep(2 ** attempt);
                attempt += 1;
                continue;
            }
            throw error;
        }
        attempt = 0;
        updated += data.updated_count;
        if (data.found_newest || data.last_processed_id === null) {
            break;
        }
        // Like the old app, progress is shown only when it takes more
        // than one batch; otherwise the counts updating are enough.
        showed_progress = true;
        show_feedback({title: t("working"), text: t(progress_key, {count: updated})});
        anchor = data.last_processed_id;
        include_anchor = false;
    }
    if (showed_progress) {
        show_feedback({
            title: t("done"),
            text: t(op === "add" ? "marked_read" : "marked_unread", {count: updated}),
        });
    }
}

const unread_term = {operator: "is", operand: "unread"};

export async function mark_channel_as_read(stream_id: number): Promise<void> {
    await update_read_flags_for_narrow(
        [unread_term, {operator: "channel", operand: stream_id}],
        "add",
    );
}

export async function mark_channel_as_unread(stream_id: number): Promise<void> {
    await update_read_flags_for_narrow([{operator: "channel", operand: stream_id}], "remove");
}

export async function mark_topic_as_read(stream_id: number, topic: string): Promise<void> {
    await update_read_flags_for_narrow(
        [
            unread_term,
            {operator: "channel", operand: stream_id},
            {operator: "topic", operand: topic},
        ],
        "add",
    );
}

export async function mark_topic_as_unread(stream_id: number, topic: string): Promise<void> {
    await update_read_flags_for_narrow(
        [
            {operator: "channel", operand: stream_id},
            {operator: "topic", operand: topic},
        ],
        "remove",
    );
}

// Like the old app, a direct message conversation is marked as read by
// the ids of its unread messages.
export async function mark_dm_as_read(state: State, user_ids: number[]): Promise<void> {
    const key = user_ids.join(",");
    const message_ids = state.unread
        .entries()
        .filter(
            ([, conversation]) =>
                conversation.type === "dm" && conversation.user_ids.join(",") === key,
        )
        .map(([message_id]) => message_id)
        .toArray();
    if (message_ids.length > 0) {
        await api_post("messages/flags", {messages: message_ids, op: "add", flag: "read"});
    }
}

// The values of the "Automatically mark messages as read" setting,
// web_mark_read_on_scroll_policy.
const MARK_READ_CONVERSATION_ONLY = 2;
const MARK_READ_NEVER = 3;

// Whether a message view marks its messages as read once they are
// seen. Like the old web app, views of whole conversations, channels
// and the combined feed do, depending on the setting; searches and
// views like mentions or starred messages never do.
export function can_mark_read_automatically(route: Route, policy: number): boolean {
    if (policy === MARK_READ_NEVER) {
        return false;
    }
    const is_conversation =
        route.view === "dm" || (route.view === "channel" && route.topic !== undefined);
    if (policy === MARK_READ_CONVERSATION_ONLY) {
        return is_conversation;
    }
    return is_conversation || route.view === "channel" || route.view === "feed";
}

// Messages waiting to be marked as read. Like the old app's
// message_flags.send_read, they are sent in batches, at most one
// request a second.
const read_queue = new Set<number>();
// Messages just sent, which stay unread in the store until the
// server's event arrives, so they are not queued again meanwhile.
const sent_read = new Set<number>();
let sending_read_queue = false;

async function send_read_queue(): Promise<void> {
    sending_read_queue = true;
    while (read_queue.size > 0) {
        const batch = read_queue.values().take(BATCH_SIZE).toArray();
        for (const message_id of batch) {
            read_queue.delete(message_id);
            sent_read.add(message_id);
        }
        try {
            await api_post("messages/flags", {messages: batch, op: "add", flag: "read"});
        } catch {
            // The messages stay unread, and are sent again when they
            // are next seen.
        }
        await sleep(1);
        for (const message_id of batch) {
            sent_read.delete(message_id);
        }
    }
    sending_read_queue = false;
}

export function mark_messages_as_read(message_ids: number[]): void {
    for (const message_id of message_ids) {
        if (!sent_read.has(message_id)) {
            read_queue.add(message_id);
        }
    }
    if (!sending_read_queue) {
        void send_read_queue();
    }
}

// Like the old web app's "Mark as unread from here": the given
// messages, which the view shows from the chosen one on, become
// unread. Long runs go by the view's narrow instead, in batches.
const MAX_MESSAGE_IDS = 200;

export async function mark_as_unread_from_here(
    narrow: object[],
    message_ids: number[],
): Promise<void> {
    const first_message_id = message_ids[0];
    if (first_message_id === undefined) {
        return;
    }
    if (message_ids.length < MAX_MESSAGE_IDS) {
        await api_post("messages/flags", {messages: message_ids, op: "remove", flag: "read"});
        return;
    }
    await update_read_flags_for_narrow(narrow, "remove", first_message_id);
}
