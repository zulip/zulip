// Choosing people to subscribe to a channel, one by one, a whole user
// group, or the subscribers of another channel, as in the old web
// app's add-subscribers pill widget.

import type {State} from "./store.ts";
import * as store from "./store.ts";
import {match_rank} from "./typeahead.ts";

export type PickedItem =
    | {type: "user"; user_id: number}
    | {type: "group"; group_id: number}
    // The channel's subscribers, fetched when it is picked.
    | {type: "channel"; stream_id: number; user_ids: number[]};

const MAX_SUGGESTIONS = 6;

export function item_key(item: PickedItem): string {
    if (item.type === "user") {
        return `user:${item.user_id}`;
    }
    return item.type === "group" ? `group:${item.group_id}` : `channel:${item.stream_id}`;
}

export function group_member_ids(state: State, group_id: number): number[] {
    return state.users
        .keys()
        .filter((user_id) => store.is_user_in_group(state, group_id, user_id))
        .toArray();
}

// The users the picked items add up to, without duplicates.
export function picked_user_ids(state: State, items: PickedItem[]): number[] {
    const user_ids = new Set<number>();
    for (const item of items) {
        const ids =
            item.type === "user"
                ? [item.user_id]
                : item.type === "group"
                  ? group_member_ids(state, item.group_id)
                  : item.user_ids;
        for (const user_id of ids) {
            user_ids.add(user_id);
        }
    }
    return [...user_ids];
}

type Suggestion = {item: PickedItem; rank: number};

function rank(name: string, query: string): number | undefined {
    return query === "" ? 0 : match_rank(name, query);
}

// What to suggest for `query`, leaving out what's already picked and
// the system bots, which have no owner; channels only when
// `with_channels`. Users match by name or email.
export function suggestions(
    state: State,
    query: string,
    picked: PickedItem[],
    with_channels: boolean,
): PickedItem[] {
    const picked_keys = new Set(picked.map((item) => item_key(item)));
    const found: Suggestion[] = [];
    for (const user of state.users.values()) {
        if (user.is_bot && (user.bot_owner_id ?? null) === null) {
            continue;
        }
        const user_rank = rank(user.full_name, query) ?? rank(user.email, query);
        if (user_rank !== undefined) {
            found.push({item: {type: "user", user_id: user.user_id}, rank: user_rank});
        }
    }
    for (const group of state.user_groups) {
        const group_rank = rank(group.name, query);
        if (!group.is_system_group && group.deactivated !== true && group_rank !== undefined) {
            found.push({item: {type: "group", group_id: group.id}, rank: group_rank});
        }
    }
    if (with_channels) {
        for (const subscription of state.subscriptions) {
            const channel_rank = rank(subscription.name, query);
            if (!subscription.is_archived && channel_rank !== undefined) {
                found.push({
                    item: {type: "channel", stream_id: subscription.stream_id, user_ids: []},
                    rank: channel_rank,
                });
            }
        }
    }
    return found
        .filter(({item}) => !picked_keys.has(item_key(item)))
        .toSorted((a, b) => a.rank - b.rank)
        .slice(0, MAX_SUGGESTIONS)
        .map(({item}) => item);
}
