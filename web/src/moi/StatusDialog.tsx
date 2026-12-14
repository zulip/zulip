import {useCallback, useRef, useState} from "react";

import {Dialog} from "./Dialog.tsx";
import {Emoji, EmojiPicker} from "./EmojiPicker.tsx";
import {useDismiss} from "./Menu.tsx";
import {api_error_message, api_patch} from "./api.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import type {EmojiChoice} from "./reactions.ts";
import {emoji_by_name} from "./reactions.ts";
import {
    DEFAULT_STATUSES,
    MAX_STATUS_LENGTH,
    status_emoji,
    status_text,
    update_status,
} from "./user_status.ts";

// The old web app's "Set status" dialog: an emoji and a few words,
// quick choices, and whether to show as online.
export function StatusDialog({on_close}: {on_close: () => void}) {
    const state = useAppState();
    const [text, setText] = useState(status_text(state, state.user_id));
    const [emoji, setEmoji] = useState(status_emoji(state, state.user_id));
    const [invisible, setInvisible] = useState(!state.presence_enabled);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();
    // The emoji button's position while the picker is open.
    const [picker_anchor, setPickerAnchor] = useState<DOMRect>();
    const picker_ref = useRef<HTMLDivElement>(null);
    const close_picker = useCallback(() => {
        setPickerAnchor(undefined);
    }, []);
    useDismiss(picker_anchor !== undefined, picker_ref, close_picker);

    async function save(
        new_text: string,
        new_emoji: EmojiChoice | undefined,
    ): Promise<void> {
        setSaving(true);
        setError(undefined);
        try {
            await update_status(new_text.trim(), new_emoji);
            if (invisible === state.presence_enabled) {
                await api_patch("settings", {presence_enabled: !invisible});
            }
            on_close();
        } catch (save_error) {
            setError(api_error_message(save_error) ?? t("status_error"));
            setSaving(false);
        }
    }

    return (
        <Dialog title={t("set_status")} on_close={on_close}>
            <form
                className="moi-dialog-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    void save(text, emoji);
                }}
            >
                <div className="moi-status-input" ref={picker_ref}>
                    <button
                        type="button"
                        className="moi-iconbtn"
                        aria-label={t("status_choose_emoji")}
                        title={t("status_choose_emoji")}
                        onClick={(event) => {
                            setPickerAnchor(
                                picker_anchor === undefined
                                    ? event.currentTarget.getBoundingClientRect()
                                    : undefined,
                            );
                        }}
                    >
                        {emoji === undefined ? "🙂" : <Emoji emoji={emoji} />}
                    </button>
                    <input
                        value={text}
                        maxLength={MAX_STATUS_LENGTH}
                        placeholder={t("status_text_label")}
                        aria-label={t("status_text_label")}
                        onChange={(event) => {
                            setText(event.target.value);
                        }}
                    />
                    {picker_anchor !== undefined && (
                        <EmojiPicker
                            anchor={picker_anchor}
                            on_choose={(choice) => {
                                setEmoji(choice);
                                setPickerAnchor(undefined);
                            }}
                        />
                    )}
                </div>
                <div className="moi-status-presets">
                    {DEFAULT_STATUSES.map((preset) => (
                        <button
                            key={preset.text}
                            type="button"
                            className="moi-filter"
                            onClick={() => {
                                setText(t(preset.text));
                                setEmoji(emoji_by_name(preset.emoji));
                            }}
                        >
                            {t(preset.text)}
                        </button>
                    ))}
                </div>
                <label className="moi-dialog-check">
                    <input
                        type="checkbox"
                        checked={invisible}
                        onChange={(event) => {
                            setInvisible(event.target.checked);
                        }}
                    />
                    {t("status_invisible")}
                </label>
                {error !== undefined && (
                    <p className="moi-dialog-error" role="alert">
                        {error}
                    </p>
                )}
                <div className="moi-dialog-buttons">
                    <button
                        type="button"
                        className="moi-compose-notice-button"
                        disabled={saving}
                        onClick={() => {
                            setText("");
                            setEmoji(undefined);
                            void save("", undefined);
                        }}
                    >
                        {t("status_clear")}
                    </button>
                    <button
                        type="submit"
                        className="moi-widget-button"
                        disabled={saving}
                    >
                        {t("status_save")}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}
