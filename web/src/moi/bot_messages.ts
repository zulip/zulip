// Trợ lý posts each new task as a card: a bold "#N title" line,
// followed by its assignee, dates and priority. Shown like the
// mockup's task card, it opens the task's details.

const CARD_HEADING = /^#(\d+) /;

export function mark_task_cards(content: HTMLElement): void {
    for (const paragraph of content.querySelectorAll<HTMLElement>(":scope > p")) {
        const heading = paragraph.firstChild;
        if (!(heading instanceof HTMLElement) || heading.tagName !== "STRONG") {
            continue;
        }
        const number = CARD_HEADING.exec(heading.textContent ?? "")?.[1];
        if (number === undefined) {
            continue;
        }
        paragraph.classList.add("moi-bot-task");
        paragraph.dataset["taskNumber"] = number;
        paragraph.tabIndex = 0;
        paragraph.setAttribute("role", "link");
    }
}

// The number of the task whose card was clicked, if any.
export function clicked_task_number(event: Event): number | undefined {
    if (!(event.target instanceof Element)) {
        return undefined;
    }
    // Mentions and links inside the card keep their own behavior.
    if (event.target.closest("a, .user-mention") !== null) {
        return undefined;
    }
    const card = event.target.closest<HTMLElement>(".moi-bot-task");
    const number = card?.dataset["taskNumber"];
    return number === undefined ? undefined : Number(number);
}
