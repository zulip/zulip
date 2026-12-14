// The Trợ lý bot, which tools/nosa/setup-viec.sh creates as
// "tro-ly-bot@<the realm's bot domain>".

import type {Message, User} from "./store.ts";

const ASSISTANT_EMAIL_PREFIX = "tro-ly-bot@";

export function is_assistant(user: User | undefined): boolean {
    return user?.is_bot === true && user.email.startsWith(ASSISTANT_EMAIL_PREFIX);
}

// The bot's confirmation replies, in nosa_agent/src/nosa_agent/messages.py's
// Vietnamese and English "free_text_confirm".
const CONFIRMATION_REPLIES = [
    ["đồng ý", "hủy"],
    ["ok", "cancel"],
];

// The replies the bot offers when its latest message asks to confirm,
// as in "Trả lời `đồng ý` để làm, hoặc `hủy` để bỏ.", if it asks.
export function confirmation_replies(latest: Message | undefined, assistant_id: number): string[] {
    if (latest?.sender_id !== assistant_id) {
        return [];
    }
    const body = new DOMParser().parseFromString(latest.content, "text/html").body;
    const last_paragraph = [...body.querySelectorAll("p")].at(-1);
    const codes = [...(last_paragraph?.querySelectorAll("code") ?? [])].map(
        (code) => code.textContent,
    );
    return CONFIRMATION_REPLIES.find((replies) => replies.join("\n") === codes.join("\n")) ?? [];
}
