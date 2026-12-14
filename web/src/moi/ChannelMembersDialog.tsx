import {useEffect, useState} from "react";

import {Avatar} from "./Avatar.tsx";
import {Dialog} from "./Dialog.tsx";
import {channel_name} from "./conversation.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import * as store from "./store.ts";
import {open_user_card} from "./user_card.ts";

// The channel's description and subscribers, as in the old web app's
// channel settings; choosing a subscriber opens their user card.
export function ChannelMembersDialog({
    stream_id,
    on_close,
}: {
    stream_id: number;
    on_close: () => void;
}) {
    const state = useAppState();
    const [user_ids, setUserIds] = useState<number[]>();
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        void (async () => {
            try {
                setUserIds(await store.fetch_subscribers(stream_id));
            } catch {
                setFailed(true);
            }
        })();
    }, [stream_id]);

    const description =
        state.subscriptions.find((s) => s.stream_id === stream_id)
            ?.description ?? "";
    const members = (user_ids ?? [])
        .map((user_id) => state.users.get(user_id))
        .filter((user) => user !== undefined)
        .toSorted((a, b) => a.full_name.localeCompare(b.full_name));

    return (
        <Dialog
            title={t("channel_members_title", {
                name: channel_name(state, stream_id),
            })}
            on_close={on_close}
        >
            {description !== "" && (
                <p className="moi-dialog-text">{description}</p>
            )}
            {failed && <p className="moi-dialog-text">{t("load_error")}</p>}
            {!failed && user_ids === undefined && (
                <p className="moi-dialog-text">{t("loading")}</p>
            )}
            {members.length > 0 && (
                <ul className="moi-readers">
                    {members.map((user) => (
                        <li key={user.user_id}>
                            <button
                                type="button"
                                className="moi-reader moi-member-button"
                                onClick={() => {
                                    on_close();
                                    open_user_card(user.user_id);
                                }}
                            >
                                <Avatar
                                    user_id={user.user_id}
                                    name={user.full_name}
                                    url={user.avatar_url}
                                    presence={store.presence_status(
                                        state,
                                        user.user_id,
                                    )}
                                />
                                {user.full_name}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            <div className="moi-dialog-buttons">
                <button
                    type="button"
                    className="moi-compose-notice-button"
                    onClick={on_close}
                >
                    {t("close")}
                </button>
            </div>
        </Dialog>
    );
}
