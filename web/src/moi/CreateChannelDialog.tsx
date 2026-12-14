import {useState} from "react";

import {Dialog} from "./Dialog.tsx";
import {Icon} from "./Icon.tsx";
import {PeoplePicker} from "./PeoplePicker.tsx";
import {api_error_message} from "./api.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import type {PickedItem} from "./people_picker.ts";
import {picked_user_ids} from "./people_picker.ts";
import {
    can_create_private_channel,
    can_create_public_channel,
    can_set_topics_policy,
} from "./permissions.ts";
import {route_hash} from "./route.ts";
import {channels_url} from "./settings_link.ts";
import * as store from "./store.ts";

// The old web app's channel creation form, with its defaults for
// everything but the name, description, privacy and subscribers; the
// other settings are at /cai-dat/.
export function CreateChannelDialog({on_close}: {on_close: () => void}) {
    const state = useAppState();
    const can_public = can_create_public_channel(state);
    const can_private = can_create_private_channel(state);
    const [name, setName] = useState("");
    const [description, setDescription] = useState("");
    const [invite_only, setInviteOnly] = useState(!can_public);
    const [picked, setPicked] = useState<PickedItem[]>([]);
    const [creating, setCreating] = useState(false);
    const [error, setError] = useState<string>();

    async function create(): Promise<void> {
        setCreating(true);
        setError(undefined);
        const user_ids = [
            ...new Set([state.user_id, ...picked_user_ids(state, picked)]),
        ];
        try {
            await store.create_channel({
                name: name.trim(),
                description: description.trim(),
                invite_only,
                user_ids,
                // Uway's channels start with general chat only.
                topics_policy: can_set_topics_policy(state)
                    ? "empty_topic_only"
                    : "inherit",
            });
            const created = await store.fetch_all_channels();
            const channel = created.find(
                (channel) => channel.name === name.trim(),
            );
            if (channel !== undefined) {
                window.location.hash = route_hash({
                    view: "channel",
                    stream_id: channel.stream_id,
                });
            }
            on_close();
        } catch (create_error) {
            setError(
                api_error_message(create_error) ?? t("create_channel_error"),
            );
            setCreating(false);
        }
    }

    const privacy_options = [
        {
            id: "public",
            invite_only: false,
            allowed: can_public,
            icon: "hash",
            label: t("channel_public"),
            hint: t("channel_public_hint"),
        },
        {
            id: "private",
            invite_only: true,
            allowed: can_private,
            icon: "lock",
            label: t("channel_private"),
            hint: t("channel_private_hint"),
        },
    ] as const;

    return (
        <Dialog title={t("create_channel")} on_close={on_close}>
            <form
                className="moi-dialog-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    void create();
                }}
            >
                <label className="moi-dialog-field">
                    {t("channel_name")}
                    <input
                        type="text"
                        required
                        autoFocus
                        value={name}
                        onChange={(event) => {
                            setName(event.target.value);
                        }}
                    />
                </label>
                <label className="moi-dialog-field">
                    {t("channel_description")}
                    <small>{t("channel_description_hint")}</small>
                    <input
                        type="text"
                        value={description}
                        placeholder={t("channel_description_placeholder")}
                        onChange={(event) => {
                            setDescription(event.target.value);
                        }}
                    />
                </label>
                <div className="moi-dialog-field">
                    {t("channel_privacy")}
                    <div className="moi-choices" role="radiogroup">
                        {privacy_options
                            .filter((option) => option.allowed)
                            .map((option) => (
                                <button
                                    key={option.id}
                                    type="button"
                                    role="radio"
                                    className="moi-choice"
                                    aria-checked={
                                        invite_only === option.invite_only
                                    }
                                    onClick={() => {
                                        setInviteOnly(option.invite_only);
                                    }}
                                >
                                    <Icon name={option.icon} size={18} />
                                    <b>{option.label}</b>
                                    <small>{option.hint}</small>
                                </button>
                            ))}
                    </div>
                </div>
                <div className="moi-dialog-field">
                    {t("channel_members")}
                    <small>{t("channel_members_hint")}</small>
                    <PeoplePicker
                        picked={picked}
                        on_change={setPicked}
                        with_channels
                        fixed_user_id={state.user_id}
                        placeholder={t("picker_placeholder")}
                    />
                </div>
                {error !== undefined && (
                    <p className="moi-dialog-error" role="alert">
                        {error}
                    </p>
                )}
                <div className="moi-dialog-buttons">
                    <a className="moi-dialog-link" href={channels_url()}>
                        {t("channel_more_settings")}
                    </a>
                    <button
                        type="button"
                        className="moi-compose-notice-button"
                        onClick={on_close}
                    >
                        {t("cancel")}
                    </button>
                    <button
                        type="submit"
                        className="moi-compose-notice-button primary"
                        disabled={creating || name.trim() === ""}
                    >
                        {t("create_channel_button")}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}
