import {t} from "./i18n.ts";

// The Việc app's titles fit on a card; longer text stays in the message.
const MAX_TITLE_LENGTH = 100;

// A task title from a message's text: its words on one line, cut at a
// word boundary when too long.
export function title_from_text(text: string): string {
    const line = text.replaceAll(/\s+/g, " ").trim();
    if (line.length <= MAX_TITLE_LENGTH) {
        return line;
    }
    const cut = line.slice(0, MAX_TITLE_LENGTH - 1);
    const space = cut.lastIndexOf(" ");
    return `${space > MAX_TITLE_LENGTH / 2 ? cut.slice(0, space) : cut}…`;
}

// What a message says, without image previews, hidden spoilers, code
// blocks and math markup, which make poor titles.
export function message_text(html: string): string {
    const body = new DOMParser().parseFromString(html, "text/html").body;
    for (const element of body.querySelectorAll(
        ".message_inline_image, .message_embed, .spoiler-block, pre, .katex-mathml",
    )) {
        element.remove();
    }
    return body.textContent;
}

// The task's description: who sent the message, with a link to it.
export function source_description(sender: string, link: string): string {
    return t("task_from_message_description", {sender, link});
}
