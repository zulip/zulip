// Unsent compose box text for each conversation, kept in memory so
// that it comes back when the user returns to the conversation. Unlike
// the old web app's drafts, they are lost when the page is reloaded.

import type {ComposeTarget} from "./Composer.tsx";

export type Draft = {
    content: string;
    topic: string;
    // The time a message was scheduled for before the user unscheduled
    // it to edit it.
    unscheduled_timestamp?: number | undefined;
};

const drafts = new Map<string, Draft>();

function draft_key(target: ComposeTarget): string {
    if (target.type === "dm") {
        return JSON.stringify({...target, user_ids: target.user_ids.toSorted((a, b) => a - b)});
    }
    return JSON.stringify(target);
}

export function get_draft(target: ComposeTarget): Draft | undefined {
    return drafts.get(draft_key(target));
}

export function save_draft(target: ComposeTarget, draft: Draft): void {
    if (draft.content.trim() === "") {
        drafts.delete(draft_key(target));
    } else {
        drafts.set(draft_key(target), draft);
    }
}
