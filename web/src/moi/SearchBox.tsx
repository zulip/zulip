import {useEffect, useRef, useState} from "react";

import {Icon} from "./Icon.tsx";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import type {Route} from "./route.ts";
import {route_hash} from "./route.ts";
import {is_mac, is_typing_target} from "./shortcuts.ts";
import type {State} from "./store.ts";

type PrefillListener = (text: string) => void;

const prefill_listeners = new Set<PrefillListener>();

function on_search_prefill(listener: PrefillListener): () => void {
    prefill_listeners.add(listener);
    return () => prefill_listeners.delete(listener);
}

// Starts a search, like the channel header's "Search in channel"
// button does with "channel:Name", for the user to finish typing.
export function prefill_search(text: string): void {
    for (const listener of prefill_listeners) {
        listener(text);
    }
}

export type SearchScope = {
    // The search's leading "channel:" or "dm:" operator.
    prefix: string;
    // What the search box shows in place of the operator, like
    // "#Dự án" or a person's name.
    label: string;
};

// Splits a leading "channel:Name" or "dm:emails" off a search, so the
// search box and search results can show it by name.
export function split_search_scope(
    query: string,
    state: State,
): {scope: SearchScope | undefined; rest: string} {
    const match = /^(channel|stream|dm):(\S+)(?:\s+|$)/i.exec(query);
    if (match === null) {
        return {scope: undefined, rest: query};
    }
    const operator = match[1]!.toLowerCase();
    const operand = match[2]!;
    let label;
    if (operator === "dm") {
        const users = state.users.values().toArray();
        const names = operand.split(",").map((email) => {
            const lower = email.toLowerCase();
            return users.find((user) => user.email.toLowerCase() === lower)
                ?.full_name;
        });
        if (names.includes(undefined)) {
            return {scope: undefined, rest: query};
        }
        label = names.join(", ");
    } else {
        let name = operand.replaceAll("+", " ");
        try {
            name = decodeURIComponent(name);
        } catch {
            // Keep the name as typed.
        }
        label = `#${name}`;
    }
    return {
        scope: {prefix: `${operator}:${operand}`, label},
        rest: query.slice(match[0].length),
    };
}

export function SearchBox({route}: {route: Route}) {
    const state = useAppState();
    const route_query = route.view === "search" ? route.query : "";
    const [query, setQuery] = useState(route_query);
    const [scope, setScope] = useState<SearchScope>();
    const input_ref = useRef<HTMLInputElement>(null);

    function show_query(text: string): void {
        const split = split_search_scope(text, state);
        setScope(split.scope);
        setQuery(split.rest);
    }

    useEffect(() => {
        show_query(route_query);
    }, [route_query]);

    useEffect(
        () =>
            on_search_prefill((text) => {
                show_query(text);
                input_ref.current?.focus();
            }),
        [state],
    );

    // The old web app's shortcuts for search: "/" and Ctrl+K.
    useEffect(() => {
        function on_keydown(event: KeyboardEvent): void {
            const is_ctrl_k =
                event.key === "k" && (is_mac ? event.metaKey : event.ctrlKey);
            const is_slash =
                event.key === "/" &&
                !event.ctrlKey &&
                !event.metaKey &&
                !is_typing_target(event.target);
            if (is_ctrl_k || is_slash) {
                event.preventDefault();
                input_ref.current?.focus();
                input_ref.current?.select();
            }
        }
        document.addEventListener("keydown", on_keydown);
        return () => {
            document.removeEventListener("keydown", on_keydown);
        };
    }, []);

    return (
        <form
            className="moi-search"
            role="search"
            onSubmit={(event) => {
                event.preventDefault();
                const trimmed = query.trim();
                if (trimmed !== "") {
                    window.location.hash = route_hash({
                        view: "search",
                        query:
                            scope === undefined
                                ? trimmed
                                : `${scope.prefix} ${trimmed}`,
                    });
                }
            }}
        >
            <Icon name="search" size={17} />
            {scope !== undefined && (
                <span className="moi-search-scope">
                    <span className="moi-search-scope-label">
                        {scope.label}
                    </span>
                    <button
                        type="button"
                        className="moi-search-scope-remove"
                        aria-label={t("remove_search_scope")}
                        title={t("remove_search_scope")}
                        onClick={() => {
                            setScope(undefined);
                            input_ref.current?.focus();
                        }}
                    >
                        <Icon name="x" size={12} />
                    </button>
                </span>
            )}
            <input
                ref={input_ref}
                className="moi-search-input"
                type="search"
                value={query}
                placeholder={
                    scope === undefined
                        ? t("search")
                        : t("search_in", {name: scope.label})
                }
                aria-label={t("search")}
                onChange={(event) => {
                    setQuery(event.target.value);
                }}
                onKeyDown={(event) => {
                    if (event.key === "Escape") {
                        show_query(route_query);
                        input_ref.current?.blur();
                    } else if (
                        event.key === "Backspace" &&
                        query === "" &&
                        scope !== undefined
                    ) {
                        setScope(undefined);
                    }
                }}
            />
            <kbd className="moi-search-key">{is_mac ? "⌘K" : "Ctrl K"}</kbd>
        </form>
    );
}
