import {useSyncExternalStore} from "react";

// The old web app's feedback widget: a short message that hides
// itself, like "You're done!" when there is no next unread topic.
export type Feedback = {title: string; text: string};
const FEEDBACK_SECONDS = 4;
let feedback: Feedback | undefined;
let feedback_timer: ReturnType<typeof setTimeout> | undefined;
const feedback_listeners = new Set<() => void>();

function set_feedback(value: Feedback | undefined): void {
    feedback = value;
    for (const listener of feedback_listeners) {
        listener();
    }
}

export function show_feedback(value: Feedback): void {
    clearTimeout(feedback_timer);
    set_feedback(value);
    feedback_timer = setTimeout(() => {
        set_feedback(undefined);
    }, FEEDBACK_SECONDS * 1000);
}

export function useFeedback(): Feedback | undefined {
    return useSyncExternalStore(
        (listener) => {
            feedback_listeners.add(listener);
            return () => {
                feedback_listeners.delete(listener);
            };
        },
        () => feedback,
    );
}
