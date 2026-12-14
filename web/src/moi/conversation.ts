import {t} from "./i18n.ts";
import type {Route} from "./route.ts";
import type {Conversation, State} from "./store.ts";

export function conversation_route(conversation: Conversation): Route {
    return conversation.type === "channel"
        ? {view: "channel", stream_id: conversation.stream_id, topic: conversation.topic}
        : {view: "dm", user_ids: conversation.user_ids};
}

export function channel_name(state: State, stream_id: number): string {
    return state.subscriptions.find((s) => s.stream_id === stream_id)?.name ?? `#${stream_id}`;
}

export function topic_name(topic: string): string {
    return topic === "" ? t("no_topic") : topic;
}
