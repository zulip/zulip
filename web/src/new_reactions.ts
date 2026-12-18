import {$} from "jquery";

import * as message_lists from "./message_lists.ts";
import * as message_store from "./message_store.ts";
import * as message_viewport from "./message_viewport.ts";
import * as muted_users from "./muted_users.ts";
import {find_reaction_in_rows, get_local_reaction_id, get_reaction_event_key} from "./reactions.ts";
import type {ReactionEvent} from "./reactions.ts";
import * as user_topics from "./user_topics.ts";

// New reactions to the current user's messages, which the left sidebar's
// Reactions row counts, by message id and then by get_reaction_event_key.
// Grouped by message so that each message is checked once per scroll and
// per count. The server does not track which reactions a user has seen,
// so this is client-side only and starts empty on each page load.
const new_reactions = new Map<number, Map<string, ReactionEvent>>();

export function increment_new_reaction_count(event: ReactionEvent): void {
    let message_reactions = new_reactions.get(event.message_id);
    if (message_reactions === undefined) {
        message_reactions = new Map();
        new_reactions.set(event.message_id, message_reactions);
    }
    message_reactions.set(get_reaction_event_key(event), event);
}

export function decrement_new_reaction_count(event: ReactionEvent): void {
    // A retracted reaction stops counting, as it stops being credited in
    // a notification.
    const message_reactions = new_reactions.get(event.message_id);
    message_reactions?.delete(get_reaction_event_key(event));
    if (message_reactions?.size === 0) {
        new_reactions.delete(event.message_id);
    }
}

export function discard_new_reactions_to_messages(message_ids: number[]): void {
    // Reactions to a deleted message never count again.
    for (const message_id of message_ids) {
        new_reactions.delete(message_id);
    }
}

export function discard_new_reactions_on_screen(): boolean {
    // A reaction on a message the user has on screen needs no count.
    // Returns whether any reaction stopped counting.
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
    // Draws the eye to a reaction that has just landed on a message the user
    // is looking at. Only the current message list is on screen; other
    // rendered lists, which may hold the same message, are hidden.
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
