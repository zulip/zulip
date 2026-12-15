import {useRef, useState} from "react";

import {Icon} from "./Icon.tsx";
import {useDismiss} from "./Menu.tsx";
import {api_delete, api_patch, api_post} from "./api.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import type {SavedSnippet} from "./store.ts";

// Like the server's SavedSnippet.MAX_TITLE_LENGTH.
const MAX_TITLE_LENGTH = 60;

type Panel = {view: "list"} | {view: "form"; snippet: SavedSnippet | undefined};

function SnippetForm({
    snippet,
    initial_content,
    on_done,
}: {
    // The snippet to edit, or undefined to create one.
    snippet: SavedSnippet | undefined;
    initial_content: string;
    on_done: () => void;
}) {
    const [title, setTitle] = useState(snippet?.title ?? "");
    const [content, setContent] = useState(snippet?.content ?? initial_content);
    const [error, setError] = useState<string>();
    const unchanged =
        snippet !== undefined &&
        title.trim() === snippet.title &&
        content.trim() === snippet.content;

    const can_save = title.trim() !== "" && content.trim() !== "" && !unchanged;

    async function save(): Promise<void> {
        if (!can_save) {
            return;
        }
        const params = {title: title.trim(), content: content.trim()};
        try {
            await (snippet === undefined
                ? api_post("saved_snippets", params)
                : api_patch(`saved_snippets/${snippet.id}`, params));
            on_done();
        } catch {
            setError(t("save_error"));
        }
    }

    return (
        // Not a form, since it is inside the compose box's form.
        <div className="moi-snippet-form" role="group">
            <label className="moi-snippet-label">
                {t("snippet_title")}
                <input
                    className="moi-widget-input"
                    value={title}
                    maxLength={MAX_TITLE_LENGTH}
                    autoFocus
                    onChange={(event) => {
                        setTitle(event.target.value);
                    }}
                    onKeyDown={(event) => {
                        if (event.key === "Enter") {
                            event.preventDefault();
                            void save();
                        }
                    }}
                />
            </label>
            <label className="moi-snippet-label">
                {t("snippet_content")}
                <textarea
                    className="moi-widget-input moi-snippet-content"
                    rows={4}
                    value={content}
                    onChange={(event) => {
                        setContent(event.target.value);
                    }}
                />
            </label>
            {error !== undefined && (
                <div className="moi-compose-error" role="alert">
                    {error}
                </div>
            )}
            <button
                type="button"
                className="moi-widget-button"
                disabled={!can_save}
                onClick={() => {
                    void save();
                }}
            >
                {t("save")}
            </button>
        </div>
    );
}

// The user's saved snippets to insert, edit or delete, and a form to
// create one from the message being typed, as in the old web app. In
// the tools menu's dialog, which has no message to insert into,
// choosing a snippet edits it.
export function SnippetsPanel({
    compose_content = "",
    on_insert,
    className = "",
}: {
    compose_content?: string;
    on_insert?: (content: string) => void;
    className?: string;
}) {
    const state = useAppState();
    const [panel, setPanel] = useState<Panel>({view: "list"});
    const [query, setQuery] = useState("");
    // The snippet waiting for the user to confirm deleting it.
    const [deleting, setDeleting] = useState<number>();

    const words = query.trim().toLowerCase();
    const snippets = state.saved_snippets
        .values()
        .filter(
            (snippet) =>
                words === "" ||
                snippet.title.toLowerCase().includes(words) ||
                snippet.content.toLowerCase().includes(words),
        )
        .toArray()
        .toSorted((a, b) =>
            a.title.toLowerCase().localeCompare(b.title.toLowerCase()),
        );

    return (
        <>
            {panel.view === "list" && (
                <div
                    className={`moi-snippets ${className}`}
                    {...(on_insert !== undefined && {role: "menu"})}
                >
                    <input
                        className="moi-widget-input"
                        placeholder={t("filter")}
                        aria-label={t("filter")}
                        value={query}
                        autoFocus
                        onChange={(event) => {
                            setQuery(event.target.value);
                        }}
                        onKeyDown={(event) => {
                            if (event.key === "Enter") {
                                event.preventDefault();
                                const [first] = snippets;
                                if (
                                    first !== undefined &&
                                    on_insert !== undefined
                                ) {
                                    on_insert(first.content);
                                }
                            }
                        }}
                    />
                    <div className="moi-snippet-list">
                        {snippets.length === 0 && (
                            <div className="moi-snippet-empty">
                                {t("no_saved_snippets")}
                            </div>
                        )}
                        {snippets.map((snippet) =>
                            deleting === snippet.id ? (
                                <div
                                    key={snippet.id}
                                    className="moi-snippet moi-snippet-confirm"
                                >
                                    <span className="moi-snippet-text">
                                        {t("delete_snippet_confirm", {
                                            title: snippet.title,
                                        })}
                                    </span>
                                    <button
                                        type="button"
                                        className="moi-compose-notice-button"
                                        onClick={() => {
                                            setDeleting(undefined);
                                        }}
                                    >
                                        {t("cancel")}
                                    </button>
                                    <button
                                        type="button"
                                        className="moi-compose-notice-button danger"
                                        onClick={() => {
                                            setDeleting(undefined);
                                            void api_delete(
                                                `saved_snippets/${snippet.id}`,
                                            );
                                        }}
                                    >
                                        {t("delete")}
                                    </button>
                                </div>
                            ) : (
                                <div key={snippet.id} className="moi-snippet">
                                    <button
                                        type="button"
                                        {...(on_insert !== undefined && {
                                            role: "menuitem",
                                        })}
                                        className="moi-snippet-text"
                                        onClick={() => {
                                            if (on_insert === undefined) {
                                                setPanel({
                                                    view: "form",
                                                    snippet,
                                                });
                                            } else {
                                                on_insert(snippet.content);
                                            }
                                        }}
                                    >
                                        <strong>{snippet.title}</strong>
                                        <small>{snippet.content}</small>
                                    </button>
                                    <button
                                        type="button"
                                        className="moi-iconbtn"
                                        aria-label={t("edit_snippet")}
                                        title={t("edit_snippet")}
                                        onClick={() => {
                                            setPanel({view: "form", snippet});
                                        }}
                                    >
                                        <Icon name="edit" size={16} />
                                    </button>
                                    <button
                                        type="button"
                                        className="moi-iconbtn moi-scheduled-delete"
                                        aria-label={t("delete_snippet")}
                                        title={t("delete_snippet")}
                                        onClick={() => {
                                            setDeleting(snippet.id);
                                        }}
                                    >
                                        <Icon name="trash" size={16} />
                                    </button>
                                </div>
                            ),
                        )}
                    </div>
                    <hr className="moi-popover-separator" />
                    <button
                        type="button"
                        {...(on_insert !== undefined && {role: "menuitem"})}
                        className="moi-srow moi-menu-item"
                        onClick={() => {
                            setPanel({view: "form", snippet: undefined});
                        }}
                    >
                        <Icon name="plus" />
                        <span className="moi-srow-name">
                            {t("create_snippet")}
                        </span>
                    </button>
                </div>
            )}
            {panel.view === "form" && (
                <div className={`moi-snippets ${className}`}>
                    <div className="moi-popover-head">
                        <button
                            type="button"
                            className="moi-iconbtn"
                            aria-label={t("back")}
                            title={t("back")}
                            onClick={() => {
                                setPanel({view: "list"});
                            }}
                        >
                            <Icon name="back" size={18} />
                        </button>
                        {panel.snippet === undefined
                            ? t("create_snippet")
                            : t("edit_snippet")}
                    </div>
                    <SnippetForm
                        snippet={panel.snippet}
                        initial_content={compose_content}
                        on_done={() => {
                            setPanel({view: "list"});
                        }}
                    />
                </div>
            )}
        </>
    );
}

// The compose box's saved snippets button.
export function SavedSnippets({
    disabled,
    compose_content,
    on_insert,
}: {
    disabled: boolean;
    compose_content: string;
    on_insert: (content: string) => void;
}) {
    const [open, setOpen] = useState(false);
    const menu_ref = useRef<HTMLDivElement>(null);
    useDismiss(open, menu_ref, () => {
        setOpen(false);
    });

    return (
        <div className="moi-menu moi-compose-menu" ref={menu_ref}>
            <button
                type="button"
                className="moi-compose-tool"
                aria-label={t("saved_snippets")}
                title={t("saved_snippets")}
                aria-expanded={open}
                disabled={disabled}
                onClick={() => {
                    setOpen(!open);
                }}
            >
                <Icon name="snippet" />
            </button>
            {open && (
                <SnippetsPanel
                    compose_content={compose_content}
                    className="moi-popover"
                    on_insert={(content) => {
                        setOpen(false);
                        on_insert(content);
                    }}
                />
            )}
        </div>
    );
}
