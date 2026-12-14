import {useEffect, useState} from "react";

import {Dialog} from "./Dialog.tsx";
import {Icon} from "./Icon.tsx";
import {api_error_message} from "./api.ts";
import {show_feedback} from "./feedback.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {can_join_channel} from "./permissions.ts";
import type {ChannelInfo} from "./store.ts";
import * as store from "./store.ts";

// Leaving the open channel goes back to the inbox.
function leave_open_channel(stream_id: number): void {
    const hash = window.location.hash;
    if (
        hash.startsWith(`#channel/${stream_id}`) ||
        hash.startsWith(`#topics/${stream_id}`)
    ) {
        window.location.hash = "#inbox";
    }
}

export async function leave_channel(
    stream_id: number,
    name: string,
): Promise<void> {
    try {
        await store.leave_channel(name);
        leave_open_channel(stream_id);
    } catch (error) {
        show_feedback({
            title: t("leave_channel_error"),
            text: api_error_message(error) ?? "",
        });
    }
}

// Asks before leaving a private channel, which the user can't rejoin
// by themselves.
export function LeaveChannelDialog({
    stream_id,
    name,
    on_close,
}: {
    stream_id: number;
    name: string;
    on_close: () => void;
}) {
    return (
        <Dialog title={t("leave_channel_title", {name})} on_close={on_close}>
            <p className="moi-dialog-text">{t("leave_private_channel_text")}</p>
            <div className="moi-dialog-buttons">
                <button
                    type="button"
                    className="moi-compose-notice-button"
                    onClick={on_close}
                >
                    {t("cancel")}
                </button>
                <button
                    type="button"
                    className="moi-compose-notice-button danger"
                    onClick={() => {
                        on_close();
                        void leave_channel(stream_id, name);
                    }}
                >
                    {t("leave_channel")}
                </button>
            </div>
        </Dialog>
    );
}

// Lists the channels the user can see, to join or leave, like the old
// web app's "Browse channels".
export function BrowseChannelsDialog({on_close}: {on_close: () => void}) {
    const state = useAppState();
    const [channels, setChannels] = useState<ChannelInfo[] | undefined>();
    const [failed, setFailed] = useState(false);
    const [query, setQuery] = useState("");
    const [leaving, setLeaving] = useState<ChannelInfo>();
    const subscribed = new Set(
        state.subscriptions.map((subscription) => subscription.stream_id),
    );

    useEffect(() => {
        void (async () => {
            try {
                setChannels(await store.fetch_all_channels());
            } catch {
                setFailed(true);
            }
        })();
    }, []);

    async function join(channel: ChannelInfo): Promise<void> {
        try {
            await store.join_channel(channel.name);
        } catch (error) {
            show_feedback({
                title: t("join_channel_error"),
                text: api_error_message(error) ?? "",
            });
        }
    }

    const shown = (channels ?? [])
        .filter((channel) =>
            channel.name.toLowerCase().includes(query.trim().toLowerCase()),
        )
        .toSorted((a, b) => a.name.localeCompare(b.name));

    return (
        <Dialog title={t("browse_channels")} on_close={on_close}>
            <input
                className="moi-browse-search"
                value={query}
                placeholder={t("search_channels")}
                aria-label={t("search_channels")}
                onChange={(event) => {
                    setQuery(event.target.value);
                }}
            />
            <div className="moi-browse-list">
                {failed && (
                    <p className="moi-dialog-error">{t("load_error")}</p>
                )}
                {!failed && channels === undefined && (
                    <p className="moi-dialog-text">{t("loading")}</p>
                )}
                {channels !== undefined && shown.length === 0 && (
                    <p className="moi-dialog-text">{t("no_channels_found")}</p>
                )}
                {shown.map((channel) => (
                    <div key={channel.stream_id} className="moi-browse-row">
                        <span className="moi-hash">
                            {channel.invite_only ? (
                                <Icon name="lock" size={16} />
                            ) : (
                                "#"
                            )}
                        </span>
                        <span className="moi-browse-text">
                            <span className="moi-browse-name">
                                {channel.name}
                            </span>
                            {channel.description !== "" && (
                                <span className="moi-browse-description">
                                    {channel.description}
                                </span>
                            )}
                        </span>
                        {subscribed.has(channel.stream_id) ? (
                            <button
                                type="button"
                                className="moi-compose-notice-button"
                                onClick={() => {
                                    if (channel.invite_only) {
                                        setLeaving(channel);
                                    } else {
                                        void leave_channel(
                                            channel.stream_id,
                                            channel.name,
                                        );
                                    }
                                }}
                            >
                                {t("leave_channel")}
                            </button>
                        ) : (
                            can_join_channel(state, channel) && (
                                <button
                                    type="button"
                                    className="moi-compose-notice-button primary"
                                    onClick={() => {
                                        void join(channel);
                                    }}
                                >
                                    {t("join_channel")}
                                </button>
                            )
                        )}
                    </div>
                ))}
            </div>
            <div className="moi-dialog-buttons">
                <button
                    type="button"
                    className="moi-compose-notice-button"
                    onClick={on_close}
                >
                    {t("close")}
                </button>
            </div>
            {leaving !== undefined && (
                <LeaveChannelDialog
                    stream_id={leaving.stream_id}
                    name={leaving.name}
                    on_close={() => {
                        setLeaving(undefined);
                    }}
                />
            )}
        </Dialog>
    );
}

async function set_property(
    stream_id: number,
    property: "pin_to_top" | "is_muted",
    value: boolean,
): Promise<void> {
    try {
        await store.set_subscription_property(stream_id, property, value);
    } catch (error) {
        show_feedback({
            title: t("channel_property_error"),
            text: api_error_message(error) ?? "",
        });
    }
}

// Menu items to pin a channel to the top of the sidebar, or to mute it.
export function ChannelPropertyMenuItems({
    subscription,
}: {
    subscription: store.Subscription;
}) {
    const items = [
        {
            property: "pin_to_top",
            value: !subscription.pin_to_top,
            icon: "pin",
            label: subscription.pin_to_top ? "unpin_channel" : "pin_channel",
        },
        {
            property: "is_muted",
            value: !subscription.is_muted,
            icon: "eye-off",
            label: subscription.is_muted ? "unmute_channel" : "mute_channel",
        },
    ] as const;
    return (
        <>
            {items.map(({property, value, icon, label}) => (
                <button
                    key={property}
                    className="moi-srow moi-menu-item"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                        void set_property(
                            subscription.stream_id,
                            property,
                            value,
                        );
                    }}
                >
                    <Icon name={icon} />
                    <span className="moi-srow-name">{t(label)}</span>
                </button>
            ))}
        </>
    );
}
