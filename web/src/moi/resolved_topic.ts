// Resolved topics' names start with "✔ ", as in the old web app's
// resolved_topic.ts.

import {is_resolved, resolve_name, unresolve_name} from "../resolved_topic.ts";

import {api_patch} from "./api.ts";

// Marks the topic of `message_id` as resolved, or as unresolved, the
// way the old web app does: all its messages move to the new name,
// with a notice in the topic.
export async function toggle_resolved(message_id: number, topic: string): Promise<string> {
    const new_topic = is_resolved(topic) ? unresolve_name(topic) : resolve_name(topic);
    await api_patch(`messages/${message_id}`, {
        topic: new_topic,
        propagate_mode: "change_all",
        send_notification_to_old_thread: false,
        send_notification_to_new_thread: true,
    });
    return new_topic;
}

export {RESOLVED_TOPIC_PREFIX, is_resolved} from "../resolved_topic.ts";
