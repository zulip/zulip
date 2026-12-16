// Lets message actions, like quoting, put text into the compose box
// of a conversation, whether or not it is on screen.

import type {ComposeTarget} from "./Composer.tsx";
import {get_draft, save_draft} from "./drafts.ts";
import type {Conversation} from "./store.ts";
import {insert_block} from "./upload_text.ts";

type InsertListener = (conversation: Conversation, text: string) => boolean;

const insert_listeners = new Set<InsertListener>();
// The compose box to focus once it is shown.
let pending_focus: string | undefined;

// Called by each compose box on screen; returns true if the compose
// box took the text.
export function on_insert(listener: InsertListener): () => void {
    insert_listeners.add(listener);
    return () => insert_listeners.delete(listener);
}

export function conversation_target(conversation: Conversation): ComposeTarget {
    return conversation.type === "channel"
        ? {type: "channel", stream_id: conversation.stream_id, topic: conversation.topic}
        : {type: "dm", user_ids: conversation.user_ids};
}

// Whether a compose box sending to `target` can send to the
// conversation; one that lets the user choose the topic can.
export function can_send_to(target: ComposeTarget, conversation: Conversation): boolean {
    if (target.type === "dm" || conversation.type === "dm") {
        return (
            target.type === "dm" &&
            conversation.type === "dm" &&
            target.user_ids.toSorted((a, b) => a - b).join(",") === conversation.user_ids.join(",")
        );
    }
    return (
        target.stream_id === conversation.stream_id &&
        (target.topic === undefined || target.topic === conversation.topic)
    );
}

// Puts the text into a compose box on screen that sends to the
// conversation. Otherwise adds it to the conversation's draft, and
// returns false so that the caller can open the conversation, whose
// compose box then takes the focus.
export function insert_into_compose(conversation: Conversation, text: string): boolean {
    for (const listener of insert_listeners) {
        if (listener(conversation, text)) {
            return true;
        }
    }
    const target = conversation_target(conversation);
    const draft = get_draft(target) ?? {content: "", topic: ""};
    const end = draft.content.length;
    save_draft(target, {
        ...draft,
        content: insert_block({text: draft.content, start: end, end}, text).text,
    });
    pending_focus = JSON.stringify(target);
    return false;
}

// Whether a compose box just shown should take the focus.
export function take_focus(target: ComposeTarget): boolean {
    if (pending_focus !== JSON.stringify(target)) {
        return false;
    }
    pending_focus = undefined;
    return true;
}

type NewTopicListener = (stream_id: number) => boolean;

const new_topic_listeners = new Set<NewTopicListener>();
// The channel whose compose box should start a new topic once shown.
let pending_new_topic: number | undefined;

// Called by each compose box on screen that lets the user choose the
// topic; returns true if the compose box took the request.
export function on_new_topic_request(listener: NewTopicListener): () => void {
    new_topic_listeners.add(listener);
    return () => new_topic_listeners.delete(listener);
}

// Empties the topic of the channel's compose box and focuses it, for
// the sidebar's "new topic" button. When that compose box is not on
// screen, the caller opens the channel, whose compose box then does so.
export function request_new_topic(stream_id: number): void {
    for (const listener of new_topic_listeners) {
        if (listener(stream_id)) {
            return;
        }
    }
    pending_new_topic = stream_id;
}

// Whether a compose box just shown should start a new topic.
export function take_new_topic(stream_id: number): boolean {
    if (pending_new_topic !== stream_id) {
        return false;
    }
    pending_new_topic = undefined;
    return true;
}

type CallListener = (stream_id: number) => boolean;

const call_listeners = new Set<CallListener>();

// Called by each compose box on screen; returns true if the compose
// box started the call.
export function on_call_request(listener: CallListener): () => void {
    call_listeners.add(listener);
    return () => call_listeners.delete(listener);
}

// Adds a video call link to the channel's compose box on screen, for
// the channel header's video call button.
export function request_video_call(stream_id: number): void {
    for (const listener of call_listeners) {
        if (listener(stream_id)) {
            return;
        }
    }
}
