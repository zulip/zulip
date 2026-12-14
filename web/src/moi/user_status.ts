// A user's status: an emoji and a few words shown next to their name,
// set with POST /users/me/status as in the old web app.

import {api_post} from "./api.ts";
import type {EmojiChoice} from "./reactions.ts";
import type {State} from "./store.ts";

export const MAX_STATUS_LENGTH = 60;

// The old web app's quick choices, as the status text's translation
// key and the emoji's name.
export const DEFAULT_STATUSES = [
    {text: "status_busy", emoji: "working_on_it"},
    {text: "status_in_meeting", emoji: "calendar"},
    {text: "status_commuting", emoji: "bus"},
    {text: "status_out_sick", emoji: "hurt"},
    {text: "status_vacationing", emoji: "palm_tree"},
    {text: "status_remote", emoji: "house"},
    {text: "status_office", emoji: "office"},
] as const;

export function status_emoji(state: State, user_id: number): EmojiChoice | undefined {
    const status = state.user_statuses.get(user_id);
    if (
        status?.emoji_name === undefined ||
        status.emoji_name === "" ||
        status.emoji_code === undefined ||
        (status.reaction_type !== "unicode_emoji" &&
            status.reaction_type !== "realm_emoji" &&
            status.reaction_type !== "zulip_extra_emoji")
    ) {
        return undefined;
    }
    return {
        emoji_name: status.emoji_name,
        emoji_code: status.emoji_code,
        reaction_type: status.reaction_type,
    };
}

export function status_text(state: State, user_id: number): string {
    return state.user_statuses.get(user_id)?.status_text ?? "";
}

export async function update_status(text: string, emoji: EmojiChoice | undefined): Promise<void> {
    await api_post("users/me/status", {
        status_text: text,
        emoji_name: emoji?.emoji_name ?? "",
        emoji_code: emoji?.emoji_code ?? "",
        reaction_type: emoji?.reaction_type ?? "unicode_emoji",
    });
}
