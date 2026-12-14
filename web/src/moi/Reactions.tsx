import {useState} from "react";

import {Emoji} from "./EmojiPicker.tsx";
import {show_feedback} from "./feedback.ts";
import {display_names, useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {group_reactions, toggle_reaction} from "./reactions.ts";
import type {EmojiChoice} from "./reactions.ts";
import type {Message, State} from "./store.ts";

export async function toggle_or_report(
    state: State,
    message: Message,
    emoji: EmojiChoice,
): Promise<void> {
    try {
        await toggle_reaction(state, message, emoji);
    } catch {
        show_feedback({title: t("reaction_error"), text: ""});
    }
}

// The reactions under a message, as in the mockup; clicking one adds
// or removes the user's own reaction.
export function Reactions({message}: {message: Message}) {
    const state = useAppState();
    const [working, setWorking] = useState(false);
    return (
        <div className="moi-reacts">
            {group_reactions(message.reactions).map((group) => {
                const mine = group.user_ids.includes(state.user_id);
                const names = display_names(state, group.user_ids);
                const label = t("reacted_with", {
                    names,
                    emoji: `:${group.emoji_name}:`,
                });
                return (
                    <button
                        key={`${group.reaction_type},${group.emoji_code}`}
                        type="button"
                        className="moi-react"
                        aria-pressed={mine}
                        aria-label={label}
                        title={label}
                        disabled={working}
                        onClick={() => {
                            setWorking(true);
                            void (async () => {
                                await toggle_or_report(state, message, group);
                                setWorking(false);
                            })();
                        }}
                    >
                        <Emoji emoji={group} />
                        {group.user_ids.length}
                    </button>
                );
            })}
        </div>
    );
}
