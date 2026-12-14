import {useMemo, useState} from "react";

import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import type {EmojiChoice} from "./reactions.ts";
import {
    EMOJI_CATEGORIES,
    category_emoji,
    custom_emoji,
    popular_emoji,
    search_emoji,
} from "./reactions.ts";

// An emoji as the message content shows it: from the sprite sheet, as
// an image for custom emoji, or as ":name:" for the "text" emoji set.
export function Emoji({emoji}: {emoji: EmojiChoice}) {
    const state = useAppState();
    if (
        state.emojiset === "text" ||
        emoji.reaction_type === "zulip_extra_emoji"
    ) {
        return <span>:{emoji.emoji_name}:</span>;
    }
    if (emoji.reaction_type === "realm_emoji") {
        const url = state.realm_emoji.find(
            ({id}) => id === emoji.emoji_code,
        )?.source_url;
        return url === undefined ? (
            <span>:{emoji.emoji_name}:</span>
        ) : (
            <img className="emoji" src={url} alt={`:${emoji.emoji_name}:`} />
        );
    }
    return (
        <span
            className={`emoji emoji-${emoji.emoji_code}`}
            role="img"
            aria-label={`:${emoji.emoji_name}:`}
        />
    );
}

const category_labels = {
    "Smileys & Emotion": "emoji_smileys",
    "People & Body": "emoji_people",
    "Animals & Nature": "emoji_animals",
    "Food & Drink": "emoji_food",
    Activities: "emoji_activities",
    "Travel & Places": "emoji_travel",
    Objects: "emoji_objects",
    Symbols: "emoji_symbols",
    Flags: "emoji_flags",
} as const;

// The old web app's emoji picker, simplified to a search box and the
// emoji by category.
// The picker's size in CSS pixels, and its distance from its button
// and from the window's edges.
const PICKER_WIDTH = 320;
const PICKER_HEIGHT = 340;
const GAP = 4;
const EDGE = 8;

// Where the picker goes: below its button, or above it if there is
// more room there, and kept inside the window, since message views
// scroll and would cut it off.
function picker_position(anchor: DOMRect): {top: number; left: number} {
    const below = window.innerHeight - anchor.bottom;
    const top =
        below >= PICKER_HEIGHT + GAP || below >= anchor.top
            ? anchor.bottom + GAP
            : anchor.top - GAP - PICKER_HEIGHT;
    const left = Math.min(
        Math.max(anchor.right - PICKER_WIDTH, EDGE),
        window.innerWidth - PICKER_WIDTH - EDGE,
    );
    return {top: Math.max(top, EDGE), left: Math.max(left, EDGE)};
}

export function EmojiPicker({
    anchor,
    on_choose,
}: {
    anchor: DOMRect;
    on_choose: (emoji: EmojiChoice) => void;
}) {
    const state = useAppState();
    const [query, setQuery] = useState("");
    const sections = useMemo(() => {
        if (query.trim() !== "") {
            return [{title: "", emoji: search_emoji(state, query)}];
        }
        return [
            {title: t("emoji_popular"), emoji: popular_emoji()},
            ...EMOJI_CATEGORIES.map((category) => ({
                title: t(category_labels[category]),
                emoji: category_emoji(category),
            })),
            {title: t("emoji_custom"), emoji: custom_emoji(state)},
        ].filter((section) => section.emoji.length > 0);
    }, [query, state]);

    return (
        <div
            className="moi-popover moi-emoji-picker"
            role="dialog"
            aria-label={t("add_reaction")}
            style={picker_position(anchor)}
        >
            <input
                className="moi-emoji-search"
                value={query}
                placeholder={t("search")}
                aria-label={t("search")}
                autoFocus
                onChange={(event) => {
                    setQuery(event.target.value);
                }}
            />
            <div className="moi-emoji-list">
                {sections.every((section) => section.emoji.length === 0) && (
                    <p className="moi-emoji-empty">
                        {t("no_matching_results")}
                    </p>
                )}
                {sections.map((section) => (
                    <section key={section.title}>
                        {section.title !== "" && (
                            <h3 className="moi-emoji-category">
                                {section.title}
                            </h3>
                        )}
                        <div className="moi-emoji-grid">
                            {section.emoji.map((emoji) => (
                                <button
                                    key={`${emoji.reaction_type},${emoji.emoji_code}`}
                                    type="button"
                                    className="moi-emoji-button"
                                    title={`:${emoji.emoji_name}:`}
                                    onClick={() => {
                                        on_choose(emoji);
                                    }}
                                >
                                    <Emoji emoji={emoji} />
                                </button>
                            ))}
                        </div>
                    </section>
                ))}
            </div>
        </div>
    );
}
