import {Icon} from "./Icon.tsx";
import {api_error_message} from "./api.ts";
import {show_feedback} from "./feedback.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import * as store from "./store.ts";
import {topic_policy_actions} from "./topic_policy.ts";

async function set_policy(
    stream_id: number,
    topic: string,
    policy: number,
): Promise<void> {
    try {
        await store.set_topic_visibility_policy(stream_id, topic, policy);
    } catch (error) {
        show_feedback({
            title: t("topic_policy_error"),
            text: api_error_message(error) ?? "",
        });
    }
}

// Menu items to follow or mute a topic.
export function TopicPolicyMenuItems({
    stream_id,
    topic,
}: {
    stream_id: number;
    topic: string;
}) {
    const state = useAppState();
    const actions = topic_policy_actions(
        store.topic_visibility_policy(state, stream_id, topic),
        store.is_channel_muted(state, stream_id),
    );
    return (
        <>
            {actions.map(({label, policy}) => (
                <button
                    key={label}
                    className="moi-srow moi-menu-item"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                        void set_policy(stream_id, topic, policy);
                    }}
                >
                    <Icon
                        name={
                            label === "mute_topic" || label === "unmute_topic"
                                ? "eye-off"
                                : "bell"
                        }
                    />
                    <span className="moi-srow-name">{t(label)}</span>
                </button>
            ))}
        </>
    );
}

// The thread's button: pressed while the user follows the topic.
export function FollowTopicButton({
    stream_id,
    topic,
}: {
    stream_id: number;
    topic: string;
}) {
    const state = useAppState();
    const following =
        store.topic_visibility_policy(state, stream_id, topic) ===
        store.TOPIC_FOLLOWED;
    return (
        <button
            type="button"
            className="moi-filter"
            aria-pressed={following}
            title={t(following ? "unfollow_topic" : "follow_topic")}
            onClick={() => {
                void set_policy(
                    stream_id,
                    topic,
                    following ? 0 : store.TOPIC_FOLLOWED,
                );
            }}
        >
            {t(following ? "following_topic" : "follow_topic")}
        </button>
    );
}
