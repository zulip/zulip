// Emoji reactions, grouped and toggled as in the old web app's
// reactions.ts.

import emoji_codes from "../../../static/generated/emoji/emoji_codes.json";

import {api_delete, api_post} from "./api.ts";
import type {Message, Reaction, State} from "./store.ts";

export type ReactionGroup = {
    emoji_name: string;
    emoji_code: string;
    reaction_type: Reaction["reaction_type"];
    user_ids: number[];
};

// One group per emoji, in the order they were first used.
export function group_reactions(reactions: Reaction[]): ReactionGroup[] {
    const groups = new Map<string, ReactionGroup>();
    for (const reaction of reactions) {
        const key = `${reaction.reaction_type},${reaction.emoji_code}`;
        const group = groups.get(key);
        if (group === undefined) {
            const {emoji_name, emoji_code, reaction_type, user_id} = reaction;
            groups.set(key, {emoji_name, emoji_code, reaction_type, user_ids: [user_id]});
        } else if (!group.user_ids.includes(reaction.user_id)) {
            group.user_ids.push(reaction.user_id);
        }
    }
    return groups.values().toArray();
}

function same_emoji(a: {reaction_type: string; emoji_code: string}, b: typeof a): boolean {
    return a.reaction_type === b.reaction_type && a.emoji_code === b.emoji_code;
}

export function apply_reaction_event(
    reactions: Reaction[],
    op: "add" | "remove",
    reaction: Reaction,
): Reaction[] {
    const others = reactions.filter(
        (existing) => !(same_emoji(existing, reaction) && existing.user_id === reaction.user_id),
    );
    return op === "add" ? [...others, reaction] : others;
}

export type EmojiChoice = Pick<Reaction, "emoji_name" | "emoji_code" | "reaction_type">;

// Adds the user's reaction, or removes it if they already reacted with
// that emoji.
export async function toggle_reaction(
    state: State,
    message: Message,
    emoji: EmojiChoice,
): Promise<void> {
    const reacted = message.reactions.some(
        (reaction) => same_emoji(reaction, emoji) && reaction.user_id === state.user_id,
    );
    const params = {
        emoji_name: emoji.emoji_name,
        emoji_code: emoji.emoji_code,
        reaction_type: emoji.reaction_type,
    };
    await (reacted
        ? api_delete(`messages/${message.id}/reactions`, params)
        : api_post(`messages/${message.id}/reactions`, params));
}

// The old web app's default "Popular" emoji.
const POPULAR = ["1f44d", "1f389", "1f642", "2764", "1f6e0", "1f419"];

// The old web app's category order.
export const EMOJI_CATEGORIES = [
    "Smileys & Emotion",
    "People & Body",
    "Animals & Nature",
    "Food & Drink",
    "Activities",
    "Travel & Places",
    "Objects",
    "Symbols",
    "Flags",
] as const;

const codepoint_to_name: Record<string, string> = emoji_codes.codepoint_to_name;
const name_to_codepoint: Record<string, string> = emoji_codes.name_to_codepoint;
const catalog: Record<string, string[]> = emoji_codes.emoji_catalog;

function unicode_emoji(emoji_code: string): EmojiChoice {
    return {
        emoji_name: codepoint_to_name[emoji_code] ?? emoji_code,
        emoji_code,
        reaction_type: "unicode_emoji",
    };
}

// A unicode emoji by its name, or undefined if there is none.
export function emoji_by_name(name: string): EmojiChoice | undefined {
    const code = name_to_codepoint[name];
    return code === undefined ? undefined : unicode_emoji(code);
}

export function popular_emoji(): EmojiChoice[] {
    return POPULAR.map((code) => unicode_emoji(code));
}

export function category_emoji(category: string): EmojiChoice[] {
    return (catalog[category] ?? []).map((code) => unicode_emoji(code));
}

export function custom_emoji(state: State): EmojiChoice[] {
    return state.realm_emoji
        .filter((emoji) => !emoji.deactivated)
        .map((emoji) => ({
            emoji_name: emoji.name,
            emoji_code: emoji.id,
            reaction_type: "realm_emoji",
        }));
}

// Emoji whose names, including other names for the same emoji, contain
// the query.
export function search_emoji(state: State, query: string): EmojiChoice[] {
    const words = query.toLowerCase().trim().replaceAll(" ", "_");
    const codes = new Set<string>();
    for (const [name, code] of Object.entries(emoji_codes.name_to_codepoint)) {
        if (name.includes(words)) {
            codes.add(code);
        }
    }
    return [
        ...custom_emoji(state).filter((emoji) => emoji.emoji_name.includes(words)),
        ...[...codes].map((code) => unicode_emoji(code)),
    ];
}
