import {useState} from "react";

import {Dialog} from "./Dialog.tsx";
import {insert_into_compose} from "./compose_actions.ts";
import {conversation_route} from "./conversation.ts";
import {show_feedback} from "./feedback.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {fetch_raw_content, quote_markdown} from "./quote.ts";
import {route_hash} from "./route.ts";
import type {Conversation, Message} from "./store.ts";

// Forwards a message as the old web app's "Forward message" does: the
// quote goes into the compose box of the chosen conversation, for the
// user to add to and send.
export function ForwardDialog({
    message,
    on_close,
}: {
    message: Message;
    on_close: () => void;
}) {
    const state = useAppState();
    const channels = state.subscriptions
        .filter((subscription) => !subscription.is_archived)
        .toSorted((a, b) => a.name.localeCompare(b.name));
    const people = state.users
        .values()
        .filter((user) => !state.muted_users.has(user.user_id))
        .toArray()
        .toSorted((a, b) => a.full_name.localeCompare(b.full_name));
    const [destination, setDestination] = useState(
        channels[0] === undefined ? "" : `channel:${channels[0].stream_id}`,
    );
    const [topic, setTopic] = useState("");
    const [forwarding, setForwarding] = useState(false);
    const [type, id] = destination.split(":", 2);

    async function forward(): Promise<void> {
        setForwarding(true);
        let raw_content;
        try {
            raw_content = await fetch_raw_content(message.id);
        } catch {
            show_feedback({title: t("quote_error"), text: ""});
            setForwarding(false);
            return;
        }
        const conversation: Conversation =
            type === "channel"
                ? {type: "channel", stream_id: Number(id), topic: topic.trim()}
                : {type: "dm", user_ids: [Number(id)]};
        on_close();
        if (
            !insert_into_compose(
                conversation,
                quote_markdown(state, message, raw_content),
            )
        ) {
            window.location.hash = route_hash(conversation_route(conversation));
        }
    }

    return (
        <Dialog title={t("forward_message")} on_close={on_close}>
            <form
                className="moi-dialog-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    void forward();
                }}
            >
                <label className="moi-dialog-field">
                    {t("forward_to")}
                    <select
                        value={destination}
                        onChange={(event) => {
                            setDestination(event.target.value);
                        }}
                    >
                        <optgroup label={t("channels")}>
                            {channels.map((subscription) => (
                                <option
                                    key={subscription.stream_id}
                                    value={`channel:${subscription.stream_id}`}
                                >
                                    # {subscription.name}
                                </option>
                            ))}
                        </optgroup>
                        <optgroup label={t("direct_messages")}>
                            {people.map((user) => (
                                <option
                                    key={user.user_id}
                                    value={`dm:${user.user_id}`}
                                >
                                    {user.full_name}
                                </option>
                            ))}
                        </optgroup>
                    </select>
                </label>
                {type === "channel" && (
                    <label className="moi-dialog-field">
                        {t("topic")}
                        <input
                            value={topic}
                            maxLength={state.max_topic_length}
                            placeholder={t("no_topic")}
                            onChange={(event) => {
                                setTopic(event.target.value);
                            }}
                        />
                    </label>
                )}
                <div className="moi-dialog-buttons">
                    <button
                        type="button"
                        className="moi-compose-notice-button"
                        onClick={on_close}
                    >
                        {t("cancel")}
                    </button>
                    <button
                        type="submit"
                        className="moi-widget-button"
                        disabled={forwarding || destination === ""}
                    >
                        {t("forward")}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}
