import type {State} from "./store.ts";

// The users a message mentions by name, written as the compose box's
// suggestions write them: `@**Name**`, or `@**Name|id**` when users
// share the name. Silent mentions (`@_**Name**`) notify no one, so
// they don't count.
export function mentioned_user_ids(state: State, content: string): number[] {
    const user_ids = new Set<number>();
    for (const [, name = "", id] of content.matchAll(/(?<!_)@\*\*([^*|]+)(?:\|(\d+))?\*\*/g)) {
        if (id !== undefined) {
            const user = state.users.get(Number(id));
            if (user !== undefined) {
                user_ids.add(user.user_id);
            }
            continue;
        }
        const matches = state.users
            .values()
            .filter((user) => user.full_name.toLowerCase() === name.toLowerCase())
            .toArray();
        if (matches.length === 1) {
            user_ids.add(matches[0]!.user_id);
        }
    }
    return [...user_ids];
}
