// Where the "n", "Shift+N" and "p" keyboard shortcuts go, following the
// old web app's topic_generator.

import type {State} from "./store.ts";
import * as store from "./store.ts";

export type ChannelInfo = {channel_id: number; is_collapsed: boolean};

type TopicTarget = {stream_id: number; topic: string};

// Channels are in sidebar order, with those in collapsed sections
// last; topics are newest first.
export function next_topic(
    sorted_channels_info: ChannelInfo[],
    get_topics: (stream_id: number) => string[],
    has_unread_messages: (stream_id: number, topic: string) => boolean,
    curr_stream_id: number | undefined,
    curr_topic: string | undefined,
): TopicTarget | undefined {
    const curr_stream_index =
        curr_stream_id === undefined
            ? -1
            : sorted_channels_info.findIndex(({channel_id}) => channel_id === curr_stream_id);

    if (curr_stream_index >= 0) {
        const {channel_id} = sorted_channels_info[curr_stream_index]!;
        const topics = get_topics(channel_id);
        const curr_topic_index = curr_topic === undefined ? -1 : topics.indexOf(curr_topic);

        // 1. Unreads in the current channel after the current topic.
        const topics_after = topics.slice(curr_topic_index + 1);
        for (const topic of topics_after) {
            if (has_unread_messages(channel_id, topic)) {
                return {stream_id: channel_id, topic};
            }
        }

        // 2. Unreads in the current channel before the current topic.
        const topics_before = topics.slice(0, Math.max(curr_topic_index, 0));
        for (const topic of topics_before) {
            if (has_unread_messages(channel_id, topic)) {
                return {stream_id: channel_id, topic};
            }
        }
    }

    // 3. Unreads after the current channel in uncollapsed sections.
    const channels_after = sorted_channels_info.slice(curr_stream_index + 1);
    for (const channel_info of channels_after) {
        if (channel_info.is_collapsed) {
            continue;
        }
        for (const topic of get_topics(channel_info.channel_id)) {
            if (has_unread_messages(channel_info.channel_id, topic)) {
                return {stream_id: channel_info.channel_id, topic};
            }
        }
    }

    // 4. Unreads before the current channel and topic, then
    // 5. unreads in collapsed sections.
    let reached_current_narrow_state = false;
    for (const channel_info of sorted_channels_info) {
        if (reached_current_narrow_state && !channel_info.is_collapsed) {
            // Uncollapsed channels after the current one were checked
            // in step 3.
            continue;
        }

        for (const topic of get_topics(channel_info.channel_id)) {
            if (!reached_current_narrow_state && channel_info.channel_id === curr_stream_id) {
                reached_current_narrow_state = curr_topic === undefined || curr_topic === topic;
                if (reached_current_narrow_state) {
                    // The rest of the current channel was checked above.
                    break;
                }
            }

            if (has_unread_messages(channel_info.channel_id, topic)) {
                return {stream_id: channel_info.channel_id, topic};
            }
        }
    }

    return undefined;
}

function topic_unread_key(stream_id: number, topic: string): string {
    return `${stream_id}:${topic.toLowerCase()}`;
}

// The topics in each channel, newest first: the given recent topics
// (with their newest message ids) and any topic with unread messages.
export function channel_topic_names(
    state: State,
    recent_topics: Map<number, store.Topic[]>,
): Map<number, string[]> {
    const max_ids = new Map<number, Map<string, number>>();
    function add(stream_id: number, topic: string, message_id: number): void {
        const topics = max_ids.get(stream_id) ?? new Map<string, number>();
        max_ids.set(stream_id, topics);
        topics.set(topic, Math.max(topics.get(topic) ?? 0, message_id));
    }
    for (const [stream_id, topics] of recent_topics) {
        for (const topic of topics) {
            add(stream_id, topic.name, topic.max_id);
        }
    }
    for (const [message_id, conversation] of state.unread) {
        if (conversation.type === "channel") {
            add(conversation.stream_id, conversation.topic, message_id);
        }
    }
    return new Map(
        max_ids.entries().map(([stream_id, topics]) => [
            stream_id,
            topics
                .entries()
                .toArray()
                .toSorted(([, a], [, b]) => b - a)
                .map(([topic]) => topic),
        ]),
    );
}

export function get_next_topic(
    state: State,
    curr_stream_id: number | undefined,
    curr_topic: string | undefined,
    only_followed_topics: boolean,
    sorted_channels_info: ChannelInfo[],
    topic_names: Map<number, string[]>,
): TopicTarget | undefined {
    const unread_topics = new Set<string>();
    for (const conversation of state.unread.values()) {
        if (conversation.type === "channel") {
            unread_topics.add(topic_unread_key(conversation.stream_id, conversation.topic));
        }
    }
    function has_unread_messages(stream_id: number, topic: string): boolean {
        return unread_topics.has(topic_unread_key(stream_id, topic));
    }

    function policy(stream_id: number, topic: string): number {
        return store.topic_visibility_policy(state, stream_id, topic);
    }
    function is_unmuted_or_followed(stream_id: number, topic: string): boolean {
        return [store.TOPIC_UNMUTED, store.TOPIC_FOLLOWED].includes(policy(stream_id, topic));
    }

    function get_topics(stream_id: number): string[] {
        const topics = topic_names.get(stream_id) ?? [];
        if (only_followed_topics) {
            return topics.filter((topic) => policy(stream_id, topic) === store.TOPIC_FOLLOWED);
        }
        // From a muted topic, "n" goes on to the next topic that is
        // not muted, so that it works within muted channels.
        if (
            stream_id === curr_stream_id &&
            curr_topic !== undefined &&
            !is_unmuted_or_followed(stream_id, curr_topic)
        ) {
            return topics.filter((topic) => policy(stream_id, topic) !== store.TOPIC_MUTED);
        }
        if (store.is_channel_muted(state, stream_id)) {
            return topics.filter((topic) => is_unmuted_or_followed(stream_id, topic));
        }
        return topics.filter((topic) => policy(stream_id, topic) !== store.TOPIC_MUTED);
    }

    return next_topic(
        sorted_channels_info,
        get_topics,
        has_unread_messages,
        curr_stream_id,
        curr_topic,
    );
}

// The next direct message conversation with unread messages, in the
// order of the sidebar's list, as user ids.
export function get_next_unread_dm(
    state: State,
    curr_user_ids: number[] | undefined,
): number[] | undefined {
    const conversations = state.recent_dms
        .values()
        .toArray()
        .toSorted((a, b) => b.max_message_id - a.max_message_id)
        .map(({user_ids}) => user_ids);
    const curr_key =
        curr_user_ids === undefined
            ? undefined
            : store.dm_user_ids(curr_user_ids, state.user_id).join(",");
    const curr_index = conversations.findIndex((user_ids) => user_ids.join(",") === curr_key);
    const unread_keys = new Set<string>();
    for (const conversation of state.unread.values()) {
        if (conversation.type === "dm") {
            unread_keys.add(conversation.user_ids.join(","));
        }
    }
    const has_unread = (user_ids: number[]): boolean => unread_keys.has(user_ids.join(","));
    return (
        conversations.slice(curr_index + 1).find((user_ids) => has_unread(user_ids)) ??
        conversations.slice(0, Math.max(curr_index, 0)).find((user_ids) => has_unread(user_ids))
    );
}
