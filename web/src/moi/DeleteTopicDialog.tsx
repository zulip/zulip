import {useState} from "react";

import {Dialog} from "./Dialog.tsx";
import {api_error_message, api_post} from "./api.ts";
import {topic_name} from "./conversation.ts";
import {t} from "./i18n.ts";
import {is_admin} from "./permissions.ts";
import {parse_hash, route_hash} from "./route.ts";
import type {State} from "./store.ts";

// The server deletes a large topic in batches and says whether it
// finished, so the request is repeated until it does.
const MAX_ATTEMPTS = 10;

async function delete_topic(stream_id: number, topic: string): Promise<void> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
        const data = await api_post(`streams/${stream_id}/delete_topic`, {
            topic_name: topic,
        });
        if (
            typeof data === "object" &&
            data !== null &&
            "complete" in data &&
            data.complete
        ) {
            return;
        }
    }
}

// Asks before deleting a topic with all its messages, as the old web
// app does.
export function DeleteTopicDialog({
    stream_id,
    topic,
    on_close,
}: {
    stream_id: number;
    topic: string;
    // Whether the topic was deleted.
    on_close: (deleted: boolean) => void;
}) {
    const [deleting, setDeleting] = useState(false);
    const [error, setError] = useState<string>();

    async function confirm(): Promise<void> {
        setDeleting(true);
        setError(undefined);
        try {
            await delete_topic(stream_id, topic);
            const route = parse_hash(window.location.hash);
            if (
                route.view === "channel" &&
                route.stream_id === stream_id &&
                route.topic === topic
            ) {
                window.location.hash = route_hash({view: "channel", stream_id});
            }
            on_close(true);
        } catch (delete_error) {
            setError(
                api_error_message(delete_error) ?? t("delete_topic_error"),
            );
            setDeleting(false);
        }
    }

    return (
        <Dialog
            title={t("delete_topic")}
            on_close={() => {
                on_close(false);
            }}
        >
            <p className="moi-dialog-text">{t("delete_topic_text")}</p>
            <p className="moi-dialog-text">
                {t("delete_topic_confirm", {topic: topic_name(topic)})}
            </p>
            {error !== undefined && (
                <p className="moi-dialog-error" role="alert">
                    {error}
                </p>
            )}
            <div className="moi-dialog-buttons">
                <button
                    type="button"
                    className="moi-compose-notice-button"
                    onClick={() => {
                        on_close(false);
                    }}
                >
                    {t("cancel")}
                </button>
                <button
                    type="button"
                    className="moi-compose-notice-button danger"
                    disabled={deleting}
                    onClick={() => {
                        void confirm();
                    }}
                >
                    {t("delete")}
                </button>
            </div>
        </Dialog>
    );
}

// Whether to offer deleting a topic: to administrators only, and not
// in an archived channel.
export function can_delete_topic(state: State, stream_id: number): boolean {
    const archived =
        state.subscriptions.find(
            (subscription) => subscription.stream_id === stream_id,
        )?.is_archived ?? false;
    return is_admin(state) && !archived;
}
