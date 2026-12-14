// Highlights the user's alert words in a message's rendered HTML, as in
// the old web app's alert_words.ts.

const alert_regex_replacements = new Map<string, string>([
    ["&", "&amp;"],
    ["<", "&lt;"],
    [">", "&gt;"],
    // Accept quotes with or without HTML escaping
    ['"', '(?:"|&quot;)'],
    ["'", "(?:'|&#39;)"],
]);

function escape_regexp(text: string): string {
    return text.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);
}

export function highlight_alert_words(content: string, alert_words: string[]): string {
    let updated_content = content;
    const sorted_words = alert_words.toSorted((a, b) => b.length - a.length);

    for (const word of sorted_words) {
        const clean = escape_regexp(word).replaceAll(/["&'<>]/g, (c) =>
            alert_regex_replacements.get(c)!,
        );
        const before_punctuation = String.raw`\s|^|>|[\(\".,';\[]`;
        const after_punctuation = String.raw`(?=\s)|$|<|[\)\"\?!:.,';\]!]`;

        const regex = new RegExp(`(${before_punctuation})(${clean})(${after_punctuation})`, "gi");
        updated_content = updated_content.replace(
            regex,
            (
                match: string,
                before: string,
                matched_word: string,
                after: string,
                offset: number,
                full_content: string,
            ) => {
                // Don't touch a match inside an HTML tag. The last
                // character of the match is left out so that a word
                // just before "<" or ">" still counts as outside.
                const check_string = full_content.slice(0, offset) + match.slice(0, -1);
                const in_tag = check_string.lastIndexOf("<") > check_string.lastIndexOf(">");
                if (in_tag) {
                    return before + matched_word + after;
                }
                return `${before}<span class="alert-word">${matched_word}</span>${after}`;
            },
        );
    }

    return updated_content;
}
