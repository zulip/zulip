// Scheduled messages, as in the old web app: the compose box's send
// menu schedules the message with POST /scheduled_messages, and the
// "Scheduled messages" view lists them to edit or delete.

import * as z from "zod/mini";

import type {ComposeTarget} from "./Composer.tsx";
import {api_delete, api_post} from "./api.ts";
import {save_draft} from "./drafts.ts";
import type {ScheduledMessage, State} from "./store.ts";
import * as store from "./store.ts";

export const MINIMUM_SCHEDULED_MESSAGE_DELAY_SECONDS = 5 * 60;

export type SendLaterDay = "today" | "tomorrow" | "monday";
export type SendLaterOption = {day: SendLaterDay; timestamp: number};

function at_hour(date: Date, days_ahead: number, hour: number): number {
    const result = new Date(date);
    result.setDate(date.getDate() + days_ahead);
    return result.setHours(hour, 0, 0, 0) / 1000;
}

// The old web app's choices: today at 9:00 or 16:00 while there is
// still time to schedule them, tomorrow at 9:00 and 16:00, and next
// Monday at 9:00 on Fridays and Saturdays.
export function send_later_options(now: Date): SendLaterOption[] {
    const options: SendLaterOption[] = [];
    const minutes_into_day = now.getHours() * 60 + now.getMinutes();
    const delay_minutes = MINIMUM_SCHEDULED_MESSAGE_DELAY_SECONDS / 60;
    if (minutes_into_day < 9 * 60 - delay_minutes) {
        options.push({day: "today", timestamp: at_hour(now, 0, 9)});
    }
    if (minutes_into_day < 16 * 60 - delay_minutes) {
        options.push({day: "today", timestamp: at_hour(now, 0, 16)});
    }
    options.push(
        {day: "tomorrow", timestamp: at_hour(now, 1, 9)},
        {day: "tomorrow", timestamp: at_hour(now, 1, 16)},
    );
    const day = now.getDay();
    if (day >= 5) {
        options.push({day: "monday", timestamp: at_hour(now, 8 - day, 9)});
    }
    return options;
}

// The earliest time a message can be scheduled for.
export function earliest_timestamp(now: Date): number {
    return Math.ceil(now.getTime() / 1000) + MINIMUM_SCHEDULED_MESSAGE_DELAY_SECONDS;
}

export function message_target(state: State, message: ScheduledMessage): ComposeTarget {
    if (message.type === "stream") {
        return {type: "channel", stream_id: message.to, topic: message.topic};
    }
    return {type: "dm", user_ids: store.dm_user_ids(message.to, state.user_id)};
}

// The scheduled messages to the compose box's conversation; `topic` is
// the one typed in a channel view's compose box.
export function scheduled_messages_for(
    state: State,
    target: ComposeTarget,
    topic: string,
): ScheduledMessage[] {
    return state.scheduled_messages
        .values()
        .filter((message) => {
            if (target.type === "dm") {
                return (
                    message.type === "private" &&
                    store.dm_user_ids(message.to, state.user_id).join(",") ===
                        target.user_ids.toSorted((a, b) => a - b).join(",")
                );
            }
            return (
                message.type === "stream" &&
                message.to === target.stream_id &&
                message.topic === (target.topic ?? topic.trim())
            );
        })
        .toArray();
}

export async function schedule_message(
    target: ComposeTarget,
    topic: string,
    content: string,
    scheduled_delivery_timestamp: number,
): Promise<number> {
    const data = await api_post(
        "scheduled_messages",
        target.type === "dm"
            ? {type: "direct", to: target.user_ids, content, scheduled_delivery_timestamp}
            : {
                  type: "stream",
                  to: target.stream_id,
                  topic: target.topic ?? topic.trim(),
                  content,
                  scheduled_delivery_timestamp,
              },
    );
    return z.object({scheduled_message_id: z.number()}).parse(data).scheduled_message_id;
}

export async function delete_scheduled_message(scheduled_message_id: number): Promise<void> {
    await api_delete(`scheduled_messages/${scheduled_message_id}`);
}

// As in the old web app, editing a scheduled message unschedules it
// and puts it back in its conversation's compose box, which offers to
// schedule it again for the same time. Returns the target to open.
export async function edit_scheduled_message(
    state: State,
    message: ScheduledMessage,
): Promise<ComposeTarget> {
    await delete_scheduled_message(message.scheduled_message_id);
    const target = message_target(state, message);
    save_draft(target, {
        content: message.content,
        topic: "",
        unscheduled_timestamp: message.scheduled_delivery_timestamp,
    });
    return target;
}
