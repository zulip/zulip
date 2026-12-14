// Quoting a message in the compose box, as the old web app's
// compose_reply.ts does for a single message.

import * as z from "zod/mini";

import {get_unused_fence} from "../fenced_code.ts";
import {by_stream_topic_url} from "../internal_url.ts";

import {api_get} from "./api.ts";
import {t} from "./i18n.ts";
import type {Message, State} from "./store.ts";

// A link to the message that works in both web apps.
export function message_url(state: State, message: Message): string {
    let narrow;
    if (message.type === "stream" && message.stream_id !== undefined) {
        narrow = by_stream_topic_url(
            message.stream_id,
            message.subject,
            (stream_id) => state.subscriptions.find((s) => s.stream_id === stream_id)?.name,
        );
    } else {
        const user_ids = (Array.isArray(message.display_recipient) ? message.display_recipient : [])
            .map((user) => user.id)
            .toSorted((a, b) => a - b);
        narrow = `#narrow/dm/${user_ids.join(",")}-${user_ids.length >= 3 ? "group" : "dm"}`;
    }
    return `${window.location.origin}/${narrow}/near/${message.id}`;
}

// The quote's Markdown, which looks like:
//     @_**Iago|5** [said](link to message):
//     ```quote
//     message content
//     ```
export function quote_markdown(state: State, message: Message, raw_content: string): string {
    const sender = `@_**${message.sender_full_name}|${message.sender_id}**`;
    const fence = get_unused_fence(raw_content);
    return `${t("quote_said", {sender, url: message_url(state, message)})}\n${fence}quote\n${raw_content}\n${fence}`;
}

export async function fetch_raw_content(message_id: number): Promise<string> {
    const data = z.object({message: z.object({content: z.string()})}).parse(
        await api_get(`messages/${message_id}`, {
            apply_markdown: false,
            allow_empty_topic_name: true,
        }),
    );
    return data.message.content;
}
