import {useState} from "react";

import {Dialog} from "./Dialog.tsx";
import {api_error_message} from "./api.ts";
import {show_feedback} from "./feedback.ts";
import {t} from "./i18n.ts";
import {channel_url, settings_url} from "./settings_link.ts";
import * as store from "./store.ts";

// The old web app's channel colors.
const CHANNEL_COLORS = [
    "#76ce90",
    "#fae589",
    "#a6c7e5",
    "#e79ab5",
    "#bfd56f",
    "#f4ae55",
    "#b0a5fd",
    "#addfe5",
    "#f5ce6e",
    "#c2726a",
    "#94c849",
    "#bd86e5",
    "#ee7e4a",
    "#a6dcbf",
    "#95a5fd",
    "#53a063",
    "#9987e1",
    "#e4523d",
    "#c2c2c2",
    "#4f8de4",
    "#c6a8ad",
    "#e7cc4d",
    "#c8bebf",
    "#a47462",
];

const notification_labels = {
    desktop_notifications: "notify_desktop",
    audible_notifications: "notify_audible",
    push_notifications: "notify_push",
    email_notifications: "notify_email",
    wildcard_mentions_notify: "notify_wildcard",
} as const satisfies Record<
    (typeof store.notification_properties)[number],
    string
>;

type NotificationProperty = (typeof store.notification_properties)[number];

// "default" follows the user's own notification settings.
function choice_value(value: boolean | null): string {
    if (value === null) {
        return "default";
    }
    return value ? "on" : "off";
}

// A channel's color and its own notification settings, which take
// precedence over the user's settings for all channels.
export function ChannelSettingsDialog({
    subscription,
    on_close,
}: {
    subscription: store.Subscription;
    on_close: () => void;
}) {
    const [error, setError] = useState<string>();

    async function change(
        property: "color" | NotificationProperty,
        value: string | boolean | null,
    ): Promise<void> {
        setError(undefined);
        try {
            await store.set_subscription_property(
                subscription.stream_id,
                property,
                value,
            );
        } catch (change_error) {
            const message =
                api_error_message(change_error) ?? t("channel_property_error");
            setError(message);
            show_feedback({title: t("channel_property_error"), text: message});
        }
    }

    return (
        <Dialog
            title={t("channel_settings", {name: subscription.name})}
            on_close={on_close}
        >
            <div className="moi-dialog-form">
                <div className="moi-dialog-field">
                    {t("channel_color")}
                    <div
                        className="moi-color-swatches"
                        role="group"
                        aria-label={t("channel_color")}
                    >
                        {CHANNEL_COLORS.map((color) => (
                            <button
                                key={color}
                                type="button"
                                className="moi-color-swatch"
                                style={{backgroundColor: color}}
                                aria-label={color}
                                aria-pressed={
                                    subscription.color.toLowerCase() === color
                                }
                                onClick={() => {
                                    void change("color", color);
                                }}
                            />
                        ))}
                    </div>
                </div>
                {store.notification_properties.map((property) => (
                    <label key={property} className="moi-dialog-field">
                        {t(notification_labels[property])}
                        <select
                            value={choice_value(subscription[property])}
                            onChange={(event) => {
                                const {value} = event.target;
                                void change(
                                    property,
                                    value === "default" ? null : value === "on",
                                );
                            }}
                        >
                            <option value="default">
                                {t("notify_default")}
                            </option>
                            <option value="on">{t("notify_on")}</option>
                            <option value="off">{t("notify_off")}</option>
                        </select>
                    </label>
                ))}
                <a
                    className="moi-dialog-link"
                    href={settings_url("notifications")}
                >
                    {t("change_general_notifications")}
                </a>
                <a
                    className="moi-dialog-link"
                    href={channel_url(
                        subscription.stream_id,
                        subscription.name,
                    )}
                >
                    {t("edit_channel_in_settings")}
                </a>
                {error !== undefined && (
                    <p className="moi-dialog-error" role="alert">
                        {error}
                    </p>
                )}
                <div className="moi-dialog-buttons">
                    <button
                        type="button"
                        className="moi-widget-button"
                        onClick={on_close}
                    >
                        {t("close")}
                    </button>
                </div>
            </div>
        </Dialog>
    );
}
