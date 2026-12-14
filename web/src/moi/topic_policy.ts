// What the user can change about a topic's notifications, as in the
// old web app's topic menu.

import type {MessageKey} from "./i18n.ts";
import {TOPIC_FOLLOWED, TOPIC_MUTED, TOPIC_UNMUTED} from "./store.ts";

export type TopicPolicyAction = {label: MessageKey; policy: number};

// Policy 0 sets the topic back to its channel's default.
export function topic_policy_actions(policy: number, channel_muted: boolean): TopicPolicyAction[] {
    const actions: TopicPolicyAction[] = [
        policy === TOPIC_FOLLOWED
            ? {label: "unfollow_topic", policy: 0}
            : {label: "follow_topic", policy: TOPIC_FOLLOWED},
    ];
    if (channel_muted) {
        actions.push(
            policy === TOPIC_UNMUTED
                ? {label: "mute_topic", policy: 0}
                : {label: "unmute_topic", policy: TOPIC_UNMUTED},
        );
    } else {
        actions.push(
            policy === TOPIC_MUTED
                ? {label: "unmute_topic", policy: 0}
                : {label: "mute_topic", policy: TOPIC_MUTED},
        );
    }
    return actions;
}
