import {useEffect, useState} from "react";
import * as z from "zod/mini";

import {Avatar} from "./Avatar.tsx";
import {Dialog} from "./Dialog.tsx";
import {api_get} from "./api.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import type {Message} from "./store.ts";

// Like the old web app, the list refreshes every minute while open.
const POLLING_INTERVAL_MS = 60 * 1000;

const NOTIFICATION_BOT_EMAIL = "notification-bot@zulip.com";

// Who has read a message, as in the old web app's read receipts modal.
export function ReadReceiptsDialog({
    message,
    on_close,
}: {
    message: Message;
    on_close: () => void;
}) {
    const state = useAppState();
    const [user_ids, setUserIds] = useState<number[]>();
    const [failed, setFailed] = useState(false);
    const from_notification_bot =
        message.sender_email === NOTIFICATION_BOT_EMAIL;

    useEffect(() => {
        if (from_notification_bot) {
            return undefined;
        }
        async function fetch_receipts(): Promise<void> {
            try {
                const data = z
                    .object({user_ids: z.array(z.number())})
                    .parse(
                        await api_get(`messages/${message.id}/read_receipts`),
                    );
                setUserIds(data.user_ids);
                setFailed(false);
            } catch {
                setFailed(true);
            }
        }
        void fetch_receipts();
        const interval = setInterval(() => {
            void fetch_receipts();
        }, POLLING_INTERVAL_MS);
        return () => {
            clearInterval(interval);
        };
    }, []);

    const readers = (user_ids ?? [])
        .filter((user_id) => !state.muted_users.has(user_id))
        .map((user_id) => state.users.get(user_id))
        .filter((user) => user !== undefined)
        .toSorted((a, b) => a.full_name.localeCompare(b.full_name));

    let info;
    if (from_notification_bot) {
        info = t("read_receipts_notification_bot");
    } else if (failed) {
        info = t("read_receipts_error");
    } else if (user_ids === undefined) {
        info = t("loading");
    } else if (readers.length === 0) {
        info = t("read_receipts_none");
    } else {
        info =
            readers.length === 1
                ? t("read_receipts_count_one")
                : t("read_receipts_count", {count: readers.length});
    }

    return (
        <Dialog title={t("read_receipts")} on_close={on_close}>
            <p className="moi-dialog-text">{info}</p>
            {readers.length > 0 && (
                <ul className="moi-readers">
                    {readers.map((user) => (
                        <li key={user.user_id} className="moi-reader">
                            <Avatar
                                user_id={user.user_id}
                                name={user.full_name}
                                url={user.avatar_url}
                            />
                            {user.full_name}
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
