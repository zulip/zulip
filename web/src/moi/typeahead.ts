// Suggestions while typing in the compose box, following the old web
// app's composebox_typeahead: "@" mentions users, user groups and
// everyone, "#" links channels and then their topics, ":" inserts
// emoji, and "/" at the start of a message picks a command.

import emoji_codes from "../../../static/generated/emoji/emoji_codes.json";

import {t} from "./i18n.ts";
import {is_user_in_setting_group} from "./permissions.ts";
import type {State} from "./store.ts";

const emoji_names: string[] = emoji_codes.names;
const name_to_codepoint: Record<string, string> = emoji_codes.name_to_codepoint;

// How far back from the cursor a suggestion's text can start.
const MAX_LOOKBACK = 40;
export const MAX_SUGGESTIONS = 8;

export type Suggestion =
    | {type: "user"; user_id: number; name: string; email: string; avatar_url: string | null}
    | {type: "group"; name: string; description: string}
    | {type: "wildcard"; name: string}
    | {type: "channel"; stream_id: number; name: string}
    | {type: "topic"; stream_name: string; topic: string}
    | {type: "emoji"; name: string; codepoint?: string; url?: string}
    | {type: "slash"; name: string; info: string; placeholder: string};

// The text being completed: from `start` up to the cursor.
export type Completion = {
    start: number;
    kind: "mention" | "silent_mention" | "channel" | "topic" | "emoji" | "slash";
    query: string;
    stream_name?: string;
};

// Finds the "@alic", "#Ver" or ":smi" that ends at the end of `text`,
// which starts the text or follows white space or an opening bracket
// or quote.
export function get_completion(text: string): Completion | undefined {
    const topic_match =
        /#\*\*([^*>\n]+)\*\*\s?>([^*\n]*)$/.exec(text) ?? /#\*\*([^*>\n]+)>([^*\n]*)$/.exec(text);
    if (topic_match !== null) {
        return {
            start: topic_match.index,
            kind: "topic",
            query: topic_match[2]!,
            stream_name: topic_match[1]!,
        };
    }
    // The server turns messages starting with "/poll" or "/todo" into
    // widgets, and renders "/me" messages as actions.
    const slash_match = /^\/(\S*)$/.exec(text);
    if (slash_match !== null) {
        return {start: 0, kind: "slash", query: slash_match[1]!};
    }
    const min = Math.max(0, text.length - MAX_LOOKBACK);
    for (let i = text.length - 1; i >= min; i -= 1) {
        const char = text[i]!;
        if (char === "\n") {
            return undefined;
        }
        if (!"@#:".includes(char) || (i > 0 && !/[\s"'(/<[{]/.test(text[i - 1]!))) {
            continue;
        }
        let token = text.slice(i + 1);
        if (char === ":") {
            // Not emoticons like ":P", ":)" or ":-)".
            if (/^-.?$/.test(token) || /^[^+a-z]?$/.test(token) || token.startsWith(" ")) {
                return undefined;
            }
            return {start: i, kind: "emoji", query: token};
        }
        let kind: Completion["kind"] = char === "@" ? "mention" : "channel";
        if (char === "@" && token.startsWith("_")) {
            kind = "silent_mention";
            token = token.slice(1);
        }
        token = token.replace(/^\*\*?/, "");
        if (token.includes("*") || token.startsWith(" ")) {
            return undefined;
        }
        return {start: i, kind, query: token};
    }
    return undefined;
}

// Lowercase without diacritics, so that "thu" matches "Thư".
function normalize(text: string): string {
    return text
        .toLowerCase()
        .normalize("NFD")
        .replaceAll(/\p{Diacritic}/gu, "")
        .replaceAll("đ", "d");
}

// 0 when the name starts with the query, 1 when a later word does,
// and undefined when it doesn't match.
export function match_rank(name: string, query: string): number | undefined {
    const normalized_name = normalize(name);
    const normalized_query = normalize(query);
    if (normalized_name.startsWith(normalized_query)) {
        return 0;
    }
    if (
        normalized_name.includes(` ${normalized_query}`) ||
        normalized_name.includes(`_${normalized_query}`)
    ) {
        return 1;
    }
    return undefined;
}

function best_matches<T>(items: T[], name: (item: T) => string, query: string): T[] {
    return items
        .map((item) => ({item, rank: match_rank(name(item), query)}))
        .filter((match): match is {item: T; rank: number} => match.rank !== undefined)
        .toSorted((a, b) => a.rank - b.rank || name(a.item).localeCompare(name(b.item)))
        .slice(0, MAX_SUGGESTIONS)
        .map(({item}) => item);
}

export function get_suggestions(
    state: State,
    completion: Completion,
    wildcard_names: string[],
    topics: string[],
): Suggestion[] {
    const query = completion.query;
    switch (completion.kind) {
        case "mention":
        case "silent_mention": {
            // Silent mentions don't notify, so they can't be wildcards.
            const wildcards: Suggestion[] =
                completion.kind === "silent_mention"
                    ? []
                    : wildcard_names.map((name) => ({type: "wildcard", name}));
            const users = state.users
                .values()
                .filter((user) => !state.muted_users.has(user.user_id))
                .map((user): Suggestion => ({
                    type: "user",
                    user_id: user.user_id,
                    name: user.full_name,
                    email: user.email,
                    avatar_url: user.avatar_url,
                }))
                .toArray();
            const groups: Suggestion[] = state.user_groups
                .filter(
                    (group) =>
                        !group.is_system_group &&
                        group.deactivated !== true &&
                        is_user_in_setting_group(state, group.can_mention_group, state.user_id),
                )
                .map((group) => ({
                    type: "group",
                    name: group.name,
                    description: group.description,
                }));
            return best_matches(
                [...wildcards, ...users, ...groups],
                (suggestion) => ("name" in suggestion ? suggestion.name : ""),
                query,
            );
        }
        case "channel":
            return best_matches(
                state.subscriptions
                    .filter((subscription) => !subscription.is_archived)
                    .map((subscription): Suggestion => ({
                        type: "channel",
                        stream_id: subscription.stream_id,
                        name: subscription.name,
                    })),
                (suggestion) => ("name" in suggestion ? suggestion.name : ""),
                query,
            );
        case "topic":
            return topics
                .filter((topic) => query === "" || match_rank(topic, query) !== undefined)
                .slice(0, MAX_SUGGESTIONS)
                .map((topic) => ({type: "topic", stream_name: completion.stream_name!, topic}));
        case "slash":
            return best_matches(
                [
                    {
                        type: "slash",
                        name: "me",
                        info: t("slash_me"),
                        placeholder: t("slash_me_placeholder"),
                    },
                    {
                        type: "slash",
                        name: "poll",
                        info: t("slash_poll"),
                        placeholder: t("slash_poll_placeholder"),
                    },
                    {
                        type: "slash",
                        name: "todo",
                        info: t("slash_todo"),
                        placeholder: t("slash_todo_placeholder"),
                    },
                ],
                (suggestion) => suggestion.name,
                query,
            );
        default: {
            const emoji: Suggestion[] = [
                ...state.realm_emoji
                    .filter((realm_emoji) => !realm_emoji.deactivated)
                    .map((realm_emoji): Suggestion => ({
                        type: "emoji",
                        name: realm_emoji.name,
                        url: realm_emoji.source_url,
                    })),
                ...emoji_names.map((name): Suggestion => ({
                    type: "emoji",
                    name,
                    codepoint: name_to_codepoint[name]!,
                })),
            ];
            return best_matches(
                emoji,
                (suggestion) => ("name" in suggestion ? suggestion.name : ""),
                query,
            );
        }
    }
}

// The markdown that replaces the completed text, as the old app
// writes it.
export function completion_text(state: State, suggestion: Suggestion, silent: boolean): string {
    const at = silent ? "@_" : "@";
    switch (suggestion.type) {
        case "user": {
            // Users with the same name are told apart by their ids.
            const is_duplicate = state.users
                .values()
                .some(
                    (user) =>
                        user.full_name === suggestion.name && user.user_id !== suggestion.user_id,
                );
            const id = is_duplicate ? `|${suggestion.user_id}` : "";
            return `${at}**${suggestion.name}${id}** `;
        }
        case "group":
            return `${at}*${suggestion.name}* `;
        case "wildcard":
            return `@**${suggestion.name}** `;
        case "channel":
            return `#**${suggestion.name}** `;
        case "topic":
            return `#**${suggestion.stream_name}>${suggestion.topic}** `;
        case "slash":
            return `/${suggestion.name} ${suggestion.placeholder}`;
        default:
            return `:${suggestion.name}: `;
    }
}
