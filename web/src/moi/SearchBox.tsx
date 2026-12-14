import {useEffect, useRef, useState} from "react";

import {Icon} from "./Icon.tsx";
import {t} from "./i18n.ts";
import type {Route} from "./route.ts";
import {route_hash} from "./route.ts";
import {is_mac, is_typing_target} from "./shortcuts.ts";

type PrefillListener = (text: string) => void;

const prefill_listeners = new Set<PrefillListener>();

function on_search_prefill(listener: PrefillListener): () => void {
    prefill_listeners.add(listener);
    return () => prefill_listeners.delete(listener);
}

// Starts a search, like the channel header's "Search in channel"
// button does with "channel:Name ", for the user to finish typing.
export function prefill_search(text: string): void {
    for (const listener of prefill_listeners) {
        listener(text);
    }
}

export function SearchBox({route}: {route: Route}) {
    const route_query = route.view === "search" ? route.query : "";
    const [query, setQuery] = useState(route_query);
    const input_ref = useRef<HTMLInputElement>(null);

    useEffect(() => {
        setQuery(route_query);
    }, [route_query]);

    useEffect(
        () =>
            on_search_prefill((text) => {
                setQuery(text);
                input_ref.current?.focus();
            }),
        [],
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
                        query: trimmed,
                    });
                }
            }}
        >
            <Icon name="search" size={17} />
            <input
                ref={input_ref}
                className="moi-search-input"
                type="search"
                value={query}
                placeholder={t("search")}
                aria-label={t("search")}
                onChange={(event) => {
                    setQuery(event.target.value);
                }}
                onKeyDown={(event) => {
                    if (event.key === "Escape") {
                        setQuery(route_query);
                        input_ref.current?.blur();
                    }
                }}
            />
            <kbd className="moi-search-key">{is_mac ? "⌘K" : "Ctrl K"}</kbd>
        </form>
    );
}
