import {$} from "jquery";

import * as message_lists from "./message_lists.ts";
import * as message_store from "./message_store.ts";
import * as message_viewport from "./message_viewport.ts";
import * as muted_users from "./muted_users.ts";
import {find_reaction_in_rows, get_local_reaction_id, get_reaction_event_key} from "./reactions.ts";
import type {ReactionEvent} from "./reactions.ts";
import * as user_topics from "./user_topics.ts";

// New reactions to the current user's messages, counted in the left Reactions
// row. Grouped by message and then by event key so that each message is checked
// once per scroll and count update. The server doesn't track which reactions a
// user has seen, so this is client-side only and resets on page load.
const new_reactions = new Map<number, Map<string, ReactionEvent>>();

export function increment_new_reaction_count(message_id: number, events: ReactionEvent[]): void {
    const message_reactions = new_reactions.get(message_id) ?? new Map<string, ReactionEvent>();
    for (const event of events) {
        message_reactions.set(get_reaction_event_key(event), event);
    }
    new_reactions.set(message_id, message_reactions);
}

export function decrement_new_reaction_count(event: ReactionEvent): void {
    const message_reactions = new_reactions.get(event.message_id);
    message_reactions?.delete(get_reaction_event_key(event));
    if (message_reactions?.size === 0) {
        new_reactions.delete(event.message_id);
    }
}

export function discard_new_reactions_to_messages(message_ids: number[]): void {
    for (const message_id of message_ids) {
        new_reactions.delete(message_id);
    }
}

export function discard_new_reactions_on_screen(): boolean {
    // Reactions to messages currently on screen no longer need a count.
    // Returns whether any reactions were discarded.
    if (new_reactions.size === 0 || !message_viewport.viewport_is_visible_and_focused()) {
        return false;
    }
    let discarded = false;
    for (const message_id of new_reactions.keys()) {
        if (message_viewport.is_message_visible(message_id, false)) {
            new_reactions.delete(message_id);
            discarded = true;
        }
    }
    return discarded;
}

export function mark_all_new_reactions_as_seen(): void {
    new_reactions.clear();
}

export function get_new_reaction_count_for_left_sidebar(): number {
    // Check which reactions count on each read, as messages or reactors
    // may have been deleted or muted since the reaction arrived.
    let count = 0;
    for (const [message_id, message_reactions] of new_reactions) {
        const message = message_store.get(message_id);
        if (message === undefined || !user_topics.is_message_visible_in_home(message)) {
            continue;
        }
        for (const event of message_reactions.values()) {
            if (!muted_users.is_user_muted(event.user_id)) {
                count += 1;
            }
        }
    }
    return count;
}

export let animate_reaction_arrival = (event: ReactionEvent): void => {
    // Animate reactions on the current message list. Other rendered lists
    // may contain the same messages but are hidden.
    const $row = message_lists.current?.get_row(event.message_id) ?? $();
    const $reaction = find_reaction_in_rows($row, get_local_reaction_id(event));
    if ($reaction.length === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return;
    }

    $reaction
        .addClass("reaction-received")
        .off("animationend.reaction_received animationcancel.reaction_received")
        .on("animationend.reaction_received animationcancel.reaction_received", () => {
            $reaction.removeClass("reaction-received");
        });
};

export function rewire_animate_reaction_arrival(value: typeof animate_reaction_arrival): void {
    animate_reaction_arrival = value;
}
