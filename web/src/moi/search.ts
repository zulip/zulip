// Turns what the user typed in the search box into narrow terms for
// GET /messages, following the old web app's Filter.parse: words like
// "sender:iago@zulip.com" or "-is:resolved" become terms, and the
// remaining words become one "search" term.

export type SearchTerm = {
    operator: string;
    operand: string | number;
    negated: boolean;
};

// The old web app's legacy names for operators.
const operator_synonyms = new Map([
    ["pm-with", "dm"],
    ["group-pm-with", "dm-including"],
    ["from", "sender"],
    ["subject", "topic"],
    ["stream", "channel"],
    ["streams", "channels"],
]);

// The operators that the server's narrow filter supports.
const known_operators = new Set([
    "channel",
    "channels",
    "dm",
    "dm-including",
    "has",
    "id",
    "in",
    "is",
    "mentions",
    "search",
    "sender",
    "topic",
]);

const user_operators = new Set(["dm", "dm-including", "mentions", "sender"]);

function decode_operand(encoded: string, operator: string): string {
    let operand = encoded.trim().replaceAll('"', "");
    if (!user_operators.has(operator)) {
        operand = operand.replaceAll("+", " ");
    }
    try {
        return decodeURIComponent(operand);
    } catch {
        return operand;
    }
}

function canonicalize_operand(operator: string, operand: string): string {
    switch (operator) {
        case "is":
            // "is:private" was renamed to "is:dm".
            return operand.toLowerCase() === "private" ? "dm" : operand.toLowerCase();
        case "has":
            // "has:images" means "has:image", etc.
            return operand.toLowerCase().replace(/s$/, "");
        case "in":
        case "channels":
        case "id":
            return operand.toLowerCase();
        default:
            return operand;
    }
}

export function parse_search(query: string, my_user_id: number): SearchTerm[] {
    const terms: SearchTerm[] = [];
    let search_words: string[] = [];

    function add_search_words(): void {
        if (search_words.length > 0) {
            // The macOS app types curly quotes, which do not start a
            // phrase search.
            const operand = search_words.join(" ").replaceAll(/[\u{201C}\u{201D}]/gu, '"');
            terms.push({operator: "search", operand, negated: false});
            search_words = [];
        }
    }

    // Words without spaces, or quoted phrases, each with an optional
    // "operator:" in front.
    const tokens = query.match(/([^\s:]+:)?("[^"]+"?|\S+)/g) ?? [];
    for (const token of tokens) {
        const parts = token.split(":");
        if (token.startsWith('"') || parts.length === 1) {
            search_words.push(token);
            continue;
        }
        let operator = parts.shift()!.toLowerCase();
        const negated = operator.startsWith("-");
        if (negated) {
            operator = operator.slice(1);
        }
        operator = operator_synonyms.get(operator) ?? operator;
        const encoded_operand = parts.join(":");
        if (!known_operators.has(operator) || encoded_operand === "") {
            // Text with a ":" that is not an operator, like a time.
            search_words.push(token);
            continue;
        }
        let operand: string | number = canonicalize_operand(
            operator,
            decode_operand(encoded_operand, operator),
        );
        if (operand.toLowerCase() === "me") {
            if (operator === "sender") {
                operand = my_user_id;
            } else if (operator === "mentions") {
                // "mentions:me" is the same as "is:mentioned".
                operator = "is";
                operand = "mentioned";
            }
        }
        add_search_words();
        terms.push({operator, operand, negated});
    }
    add_search_words();
    return terms;
}
