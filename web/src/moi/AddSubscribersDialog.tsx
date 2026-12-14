import {useEffect, useState} from "react";

import {ChannelMembersDialog} from "./ChannelMembersDialog.tsx";
import {Dialog} from "./Dialog.tsx";
import {Icon} from "./Icon.tsx";
import {PeoplePicker} from "./PeoplePicker.tsx";
import {api_error_message} from "./api.ts";
import {show_feedback} from "./feedback.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import type {PickedItem} from "./people_picker.ts";
import {picked_user_ids} from "./people_picker.ts";
import {can_add_subscribers} from "./permissions.ts";
import type {Subscription} from "./store.ts";
import * as store from "./store.ts";

function AddSubscribersDialog({
    subscription,
    on_close,
}: {
    subscription: Subscription;
    on_close: () => void;
}) {
    const state = useAppState();
    const [existing, setExisting] = useState<Set<number>>();
    const [picked, setPicked] = useState<PickedItem[]>([]);
    const [adding, setAdding] = useState(false);
    const [error, setError] = useState<string>();
    const [showing_members, setShowingMembers] = useState(false);

    useEffect(() => {
        void (async () => {
            try {
                setExisting(
                    new Set(
                        await store.fetch_subscribers(subscription.stream_id),
                    ),
                );
            } catch {
                setExisting(new Set());
            }
        })();
    }, [subscription.stream_id]);

    const new_user_ids = picked_user_ids(state, picked).filter(
        (user_id) => existing?.has(user_id) !== true,
    );

    async function add(): Promise<void> {
        setAdding(true);
        setError(undefined);
        try {
            await store.add_subscribers(subscription.name, new_user_ids);
            show_feedback({
                title: t("add_subscribers_title", {name: subscription.name}),
                text: t("add_subscribers_done", {count: new_user_ids.length}),
            });
            on_close();
        } catch (add_error) {
            setError(
                api_error_message(add_error) ?? t("add_subscribers_error"),
            );
            setAdding(false);
        }
    }

    if (showing_members) {
        return (
            <ChannelMembersDialog
                stream_id={subscription.stream_id}
                on_close={() => {
                    setShowingMembers(false);
                }}
            />
        );
    }

    return (
        <Dialog
            title={t("add_subscribers_title", {name: subscription.name})}
            on_close={on_close}
        >
            <form
                className="moi-dialog-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    void add();
                }}
            >
                <PeoplePicker
                    picked={picked}
                    on_change={setPicked}
                    with_channels
                    existing={existing ?? new Set()}
                    placeholder={t("picker_placeholder")}
                />
                <p className="moi-dialog-text">
                    {t(
                        subscription.invite_only
                            ? "add_subscribers_hint_private"
                            : "add_subscribers_hint",
                    )}
                </p>
                {error !== undefined && (
                    <p className="moi-dialog-error" role="alert">
                        {error}
                    </p>
                )}
                <div className="moi-dialog-buttons">
                    <button
                        type="button"
                        className="moi-dialog-link moi-link-button"
                        onClick={() => {
                            setShowingMembers(true);
                        }}
                    >
                        {t("see_channel_members", {
                            count: subscription.subscriber_count,
                        })}
                    </button>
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
                        disabled={adding || new_user_ids.length === 0}
                    >
                        {new_user_ids.length === 0
                            ? t("add_subscribers_button_empty")
                            : t("add_subscribers_button", {
                                  count: new_user_ids.length,
                              })}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}

// The chat header's button to add people to the channel, for users
// who may.
export function AddSubscribersButton({stream_id}: {stream_id: number}) {
    const state = useAppState();
    const [open, setOpen] = useState(false);
    const subscription = state.subscriptions.find(
        (subscription) => subscription.stream_id === stream_id,
    );
    if (
        subscription === undefined ||
        !can_add_subscribers(state, subscription)
    ) {
        return null;
    }
    return (
        <>
            <button
                type="button"
                className="moi-iconbtn"
                aria-label={t("add_subscribers")}
                title={t("add_subscribers")}
                onClick={() => {
                    setOpen(true);
                }}
            >
                <Icon name="user-plus" size={18} />
            </button>
            {open && (
                <AddSubscribersDialog
                    subscription={subscription}
                    on_close={() => {
                        setOpen(false);
                    }}
                />
            )}
        </>
    );
}
