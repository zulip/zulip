import {Avatar} from "./Avatar.tsx";
import {t} from "./i18n.ts";
import type {Suggestion} from "./typeahead.ts";

function wildcard_description(name: string, is_dm: boolean): string {
    if (is_dm) {
        return t("notify_recipients");
    }
    return name === "topic" ? t("notify_topic") : t("notify_channel");
}

function SuggestionContent({
    suggestion,
    is_dm,
}: {
    suggestion: Suggestion;
    is_dm: boolean;
}) {
    switch (suggestion.type) {
        case "user":
            return (
                <>
                    <Avatar
                        user_id={suggestion.user_id}
                        name={suggestion.name}
                        url={suggestion.avatar_url}
                        size="xs"
                    />
                    <span className="moi-typeahead-name">
                        {suggestion.name}
                    </span>
                    <span className="moi-typeahead-detail">
                        {suggestion.email}
                    </span>
                </>
            );
        case "group":
            return (
                <>
                    <span className="moi-typeahead-name">
                        {suggestion.name}
                    </span>
                    <span className="moi-typeahead-detail">
                        {suggestion.description}
                    </span>
                </>
            );
        case "wildcard":
            return (
                <>
                    <span className="moi-typeahead-name">
                        {suggestion.name}
                    </span>
                    <span className="moi-typeahead-detail">
                        {wildcard_description(suggestion.name, is_dm)}
                    </span>
                </>
            );
        case "slash":
            return (
                <>
                    <span className="moi-typeahead-name">
                        /{suggestion.name}
                    </span>
                    <span className="moi-typeahead-detail">
                        {suggestion.info}
                    </span>
                </>
            );
        case "channel":
            return (
                <span className="moi-typeahead-name"># {suggestion.name}</span>
            );
        case "topic":
            return (
                <span className="moi-typeahead-name">{suggestion.topic}</span>
            );
        case "emoji":
            return (
                <>
                    {suggestion.url === undefined ? (
                        <span
                            className={`emoji emoji-${suggestion.codepoint}`}
                            aria-hidden="true"
                        />
                    ) : (
                        <img className="emoji" src={suggestion.url} alt="" />
                    )}
                    <span className="moi-typeahead-name">
                        :{suggestion.name}:
                    </span>
                </>
            );
    }
}

export function Typeahead({
    id,
    suggestions,
    selected,
    is_dm,
    onChoose,
}: {
    id: string;
    suggestions: Suggestion[];
    selected: number;
    is_dm: boolean;
    onChoose: (suggestion: Suggestion) => void;
}) {
    return (
        <ul className="moi-typeahead" id={id} role="listbox">
            {suggestions.map((suggestion, index) => (
                <li
                    key={`${suggestion.type}:${"name" in suggestion ? suggestion.name : suggestion.topic}:${"user_id" in suggestion ? suggestion.user_id : ""}`}
                    id={`${id}-${index}`}
                    className="moi-typeahead-item"
                    role="option"
                    aria-selected={index === selected}
                    onMouseDown={(event) => {
                        // Keeps the focus in the compose box.
                        event.preventDefault();
                        onChoose(suggestion);
                    }}
                >
                    <SuggestionContent suggestion={suggestion} is_dm={is_dm} />
                </li>
            ))}
        </ul>
    );
}
