import {useEffect, useRef, useState} from "react";

import {DeleteMessageDialog} from "./DeleteMessageDialog.tsx";
import {api_error_message, api_patch} from "./api.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {fetch_raw_content} from "./quote.ts";
import {is_mac} from "./shortcuts.ts";
import type {Message} from "./store.ts";

// How long to wait for the server's edit event before closing anyway.
const SAVE_WAIT_MS = 5000;

// Edits a message in place, as the old web app's message_edit.ts does:
// Esc cancels, the send key saves, and saving it empty offers to
// delete the message.
// With `read_only`, it shows the message's Markdown without letting
// the user change it, as the old web app's "View original message".
export function MessageEditor({
    message,
    read_only = false,
    on_done,
}: {
    message: Message;
    read_only?: boolean;
    on_done: () => void;
}) {
    const state = useAppState();
    const [original, setOriginal] = useState<string>();
    const [content, setContent] = useState("");
    const [error, setError] = useState<string>();
    const [saving, setSaving] = useState(false);
    const [confirm_delete, setConfirmDelete] = useState(false);
    const textarea_ref = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        void (async () => {
            try {
                const raw = await fetch_raw_content(message.id);
                setOriginal(raw);
                setContent(raw);
            } catch {
                setError(t("edit_message_error"));
            }
        })();
    }, []);

    useEffect(() => {
        const textarea = textarea_ref.current;
        if (original !== undefined && textarea !== null) {
            textarea.focus();
            textarea.setSelectionRange(
                textarea.value.length,
                textarea.value.length,
            );
            textarea.style.height = "auto";
            textarea.style.height = `${textarea.scrollHeight}px`;
        }
    }, [original]);

    // The edit is shown once the server's event changes the message.
    const shown_content = useRef(message.content);
    useEffect(() => {
        if (saving && message.content !== shown_content.current) {
            on_done();
        }
    }, [message.content]);

    async function save(): Promise<void> {
        if (original === undefined || saving) {
            return;
        }
        if (content.trim() === "") {
            setConfirmDelete(true);
            return;
        }
        if (content === original) {
            on_done();
            return;
        }
        setSaving(true);
        setError(undefined);
        try {
            await api_patch(`messages/${message.id}`, {content});
            setTimeout(on_done, SAVE_WAIT_MS);
        } catch (save_error) {
            setError(api_error_message(save_error) ?? t("edit_message_error"));
            setSaving(false);
        }
    }

    return (
        <form
            className="moi-message-edit"
            onSubmit={(event) => {
                event.preventDefault();
                void save();
            }}
        >
            <textarea
                ref={textarea_ref}
                className="moi-message-edit-input"
                value={original === undefined ? t("loading") : content}
                disabled={original === undefined || saving}
                readOnly={read_only}
                maxLength={state.max_message_length}
                aria-label={read_only ? t("view_original") : t("edit_message")}
                onChange={(event) => {
                    setContent(event.target.value);
                    event.target.style.height = "auto";
                    event.target.style.height = `${event.target.scrollHeight}px`;
                }}
                onKeyDown={(event) => {
                    if (event.key === "Escape") {
                        event.preventDefault();
                        on_done();
                    } else if (
                        !read_only &&
                        event.key === "Enter" &&
                        !event.shiftKey
                    ) {
                        const modified = is_mac ? event.metaKey : event.ctrlKey;
                        if (state.enter_sends !== modified) {
                            event.preventDefault();
                            void save();
                        }
                    }
                }}
            />
            {error !== undefined && (
                <div className="moi-compose-error" role="alert">
                    {error}
                </div>
            )}
            <div className="moi-message-edit-buttons">
                <button
                    type="button"
                    className="moi-compose-notice-button"
                    onClick={on_done}
                >
                    {read_only ? t("close") : t("cancel")}
                </button>
                {!read_only && (
                    <button
                        type="submit"
                        className="moi-widget-button"
                        disabled={original === undefined || saving}
                    >
                        {saving ? t("saving") : t("save")}
                    </button>
                )}
            </div>
            {confirm_delete && (
                <DeleteMessageDialog
                    message_id={message.id}
                    on_close={() => {
                        setConfirmDelete(false);
                    }}
                />
            )}
        </form>
    );
}
