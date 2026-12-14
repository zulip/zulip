// The old web app's compose formatting (compose_ui.format_text and
// handle_list_indent), working on plain text and a selection instead
// of a jQuery textarea, so that the compose box can apply the result
// with undo support.

import * as bulleted_numbered_list_util from "../bulleted_numbered_list_util.ts";

export type FormatType =
    | "bold"
    | "italic"
    | "strikethrough"
    | "link"
    | "numbered"
    | "bulleted"
    | "quote"
    | "spoiler"
    | "code"
    | "latex";

export type TextState = {
    text: string;
    start: number;
    end: number;
};

export function format_text(state: TextState, type: FormatType): TextState {
    const italic_syntax = "*";
    const bold_syntax = "**";
    const bold_and_italic_syntax = "***";
    let is_selected_text_italic = false;
    let is_inner_text_italic = false;
    const text = state.text;
    // Remove new line and space around selected text, except list formatting,
    // where we want to especially preserve any selected new line character
    // before the selected text, as it is conventionally depicted with a highlight
    // at the end of the previous line, which we would like to format.
    const untrimmed_text = text.slice(state.start, state.end);
    const start_trim_length =
        type === "bulleted" || type === "numbered"
            ? 0
            : untrimmed_text.length - untrimmed_text.trimStart().length;
    const end_trim_length = untrimmed_text.length - untrimmed_text.trimEnd().length;
    // Like setSelectionRange, a selection of only white space
    // collapses to its end.
    const range_end = state.end - end_trim_length;
    const range = {
        start: Math.min(state.start + start_trim_length, range_end),
        end: range_end,
        length: 0,
    };
    range.length = range.end - range.start;
    const selected_text = text.slice(range.start, range.end);
    let result: TextState = {text, start: range.start, end: range.end};

    const replace_all = (new_text: string, start: number, end: number): void => {
        result = {text: new_text, start, end};
    };

    // Wraps the selection, keeping the wrapped text selected.
    const wrap = (syntax_start: string, syntax_end = syntax_start): void => {
        result = {
            text:
                text.slice(0, range.start) +
                syntax_start +
                selected_text +
                syntax_end +
                text.slice(range.end),
            start: range.start + syntax_start.length,
            end: range.end + syntax_start.length,
        };
    };

    // Check if the selection is already surrounded by syntax
    const is_selection_formatted = (syntax_start: string, syntax_end = syntax_start): boolean =>
        range.start >= syntax_start.length &&
        text.length - range.end >= syntax_end.length &&
        text.slice(range.start - syntax_start.length, range.start) === syntax_start &&
        text.slice(range.end, range.end + syntax_end.length) === syntax_end;

    // Check if selected text itself has syntax inside it.
    const is_inner_text_formatted = (syntax_start: string, syntax_end = syntax_start): boolean =>
        range.length >= syntax_start.length + syntax_end.length &&
        selected_text.startsWith(syntax_start) &&
        selected_text.endsWith(syntax_end);

    const format_list = (type: "bulleted" | "numbered"): void => {
        let is_marked: (line: string) => boolean;
        let strip_marking: (line: string) => string;
        if (type === "bulleted") {
            is_marked = bulleted_numbered_list_util.is_bulleted;
            strip_marking = bulleted_numbered_list_util.strip_bullet;
        } else {
            is_marked = bulleted_numbered_list_util.is_numbered;
            strip_marking = bulleted_numbered_list_util.strip_numbering;
        }
        // We toggle complete lines even when they are partially selected (and just selecting the
        // newline character after a line counts as partial selection too).
        const before = text.slice(0, range.start);
        const after = text.slice(range.end);
        const separating_new_line_before = before.includes("\n");
        // The beginning of the entire text acts as a new line.
        const closest_new_line_beginning_before_index = separating_new_line_before
            ? before.lastIndexOf("\n")
            : -1;
        const separating_new_line_after = after.includes("\n");
        // The end of the entire text acts as a new line.
        const closest_new_line_char_after_index = separating_new_line_after
            ? after.indexOf("\n") + before.length + selected_text.length
            : text.length;
        let selected_lines = text.slice(
            closest_new_line_beginning_before_index + 1,
            closest_new_line_char_after_index,
        );
        let before_lines = text.slice(0, Math.max(0, closest_new_line_beginning_before_index));
        let after_lines = text.slice(closest_new_line_char_after_index + 1);

        // Blank lines never have markers, so exclude them when deciding whether
        // to mark or unmark.
        const non_blank_lines = selected_lines.split("\n").filter((line) => line.trim() !== "");
        const should_mark =
            non_blank_lines.length === 0 || non_blank_lines.some((line) => !is_marked(line));
        if (should_mark) {
            const lines = selected_lines.split("\n");
            // Only skip blank lines for multi-line selections, where blanks
            // act as spacing between list items.
            const skip_blank_lines = lines.length > 1;
            const processed_lines = [];
            let counter = 1;
            for (const line of lines) {
                if (skip_blank_lines && line.trim() === "") {
                    processed_lines.push(line);
                } else {
                    // Strip any existing list marker first, so switching
                    // between bulleted and numbered doesn't stack markers.
                    let stripped = line;
                    if (bulleted_numbered_list_util.is_bulleted(line)) {
                        stripped = bulleted_numbered_list_util.strip_bullet(line);
                    } else if (bulleted_numbered_list_util.is_numbered(line)) {
                        stripped = bulleted_numbered_list_util.strip_numbering(line);
                    }
                    if (type === "bulleted") {
                        processed_lines.push("- " + stripped);
                    } else {
                        processed_lines.push(`${counter}. ${stripped}`);
                        counter += 1;
                    }
                }
            }
            selected_lines = processed_lines.join("\n");

            // Add blank line between list and rest of text if not already present.
            if (after_lines.length > 0 && !after_lines.startsWith("\n")) {
                after_lines = "\n" + after_lines;
            }
        } else {
            selected_lines = selected_lines
                .split("\n")
                .map((line) => strip_marking(line))
                .join("\n");
        }
        if (separating_new_line_before) {
            before_lines += "\n";
        }
        if (separating_new_line_after) {
            after_lines = "\n" + after_lines;
        }
        const new_text = before_lines + selected_lines + after_lines;
        // If no text was selected, the cursor stays at the end of the
        // marked lines.
        const selection_end = before_lines.length + selected_lines.length;
        replace_all(
            new_text,
            selected_text === "" ? selection_end : before_lines.length,
            selection_end,
        );
    };

    const format = (syntax_start: string, syntax_end = syntax_start): boolean => {
        let linebreak_start = "";
        let linebreak_end = "";
        if (syntax_start.startsWith("\n")) {
            linebreak_start = "\n";
        }
        if (syntax_end.endsWith("\n")) {
            linebreak_end = "\n";
        }
        if (is_selection_formatted(syntax_start, syntax_end)) {
            replace_all(
                text.slice(0, range.start - syntax_start.length) +
                    linebreak_start +
                    text.slice(range.start, range.end) +
                    linebreak_end +
                    text.slice(range.end + syntax_end.length),
                range.start - syntax_start.length,
                range.end - syntax_start.length,
            );
            return false;
        }
        if (is_inner_text_formatted(syntax_start, syntax_end)) {
            // Remove syntax inside the selection, if present.
            replace_all(
                text.slice(0, range.start) +
                    linebreak_start +
                    text.slice(range.start + syntax_start.length, range.end - syntax_end.length) +
                    linebreak_end +
                    text.slice(range.end),
                range.start,
                range.end - syntax_start.length - syntax_end.length,
            );
            return false;
        }

        // Otherwise, we don't have syntax within or around, so we add it.
        wrap(syntax_start, syntax_end);
        return true;
    };

    const format_spoiler = (): void => {
        const spoiler_syntax_start = "```spoiler \n";
        let spoiler_syntax_start_without_break = "```spoiler ";
        let spoiler_syntax_end = "\n```";

        const remove_leading_new_line = (new_text: string): string =>
            new_text.startsWith("\n") ? new_text.slice(1) : new_text;

        // For when the entire spoiler block (with no header) is selected.
        if (is_inner_text_formatted(spoiler_syntax_start, spoiler_syntax_end)) {
            replace_all(
                remove_leading_new_line(
                    text.slice(0, range.start) +
                        text.slice(
                            range.start + spoiler_syntax_start.length,
                            range.end - spoiler_syntax_end.length,
                        ) +
                        text.slice(range.end),
                ),
                range.start,
                range.end - spoiler_syntax_start.length - spoiler_syntax_end.length,
            );
            return;
        }

        // For when the entire spoiler block (with a header) is selected.
        if (is_inner_text_formatted(spoiler_syntax_start_without_break, spoiler_syntax_end)) {
            replace_all(
                remove_leading_new_line(
                    text.slice(0, range.start) +
                        text.slice(
                            range.start + spoiler_syntax_start_without_break.length,
                            range.end - spoiler_syntax_end.length,
                        ) +
                        text.slice(range.end),
                ),
                range.start,
                range.end - spoiler_syntax_start_without_break.length - spoiler_syntax_end.length,
            );
            return;
        }

        // For when the text (including the header) inside a spoiler block is selected.
        if (is_selection_formatted(spoiler_syntax_start_without_break, spoiler_syntax_end)) {
            replace_all(
                text.slice(0, range.start - spoiler_syntax_start_without_break.length) +
                    selected_text +
                    text.slice(range.end + spoiler_syntax_end.length),
                range.start - spoiler_syntax_start_without_break.length,
                range.end - spoiler_syntax_start_without_break.length,
            );
            return;
        }

        // For when only the text inside a spoiler block (without a header) is selected.
        if (is_selection_formatted(spoiler_syntax_start, spoiler_syntax_end)) {
            replace_all(
                text.slice(0, range.start - spoiler_syntax_start.length) +
                    selected_text +
                    text.slice(range.end + spoiler_syntax_end.length),
                range.start - spoiler_syntax_start.length,
                range.end - spoiler_syntax_start.length,
            );
            return;
        }

        const is_inner_content_selected =
            range.start >= spoiler_syntax_start.length &&
            text.length - range.end >= spoiler_syntax_end.length &&
            text.slice(range.end, range.end + spoiler_syntax_end.length) === spoiler_syntax_end &&
            text[range.start - 1] === "\n" &&
            text.lastIndexOf(spoiler_syntax_start_without_break, range.start - 1) ===
                text.lastIndexOf("\n", range.start - 2) + 1;

        // For when only the text inside a spoiler block (with a header) is selected.
        if (is_inner_content_selected) {
            const new_selection_start = text.lastIndexOf(
                spoiler_syntax_start_without_break,
                range.start,
            );
            replace_all(
                text.slice(0, new_selection_start) +
                    text.slice(
                        new_selection_start + spoiler_syntax_start_without_break.length,
                        range.start,
                    ) +
                    selected_text +
                    text.slice(range.end + spoiler_syntax_end.length),
                new_selection_start,
                range.end - spoiler_syntax_start_without_break.length,
            );
            return;
        }

        const is_header_selected =
            range.start >= spoiler_syntax_start_without_break.length &&
            text.slice(range.start - spoiler_syntax_start_without_break.length, range.start) ===
                spoiler_syntax_start_without_break &&
            text.length - range.end >= spoiler_syntax_end.length &&
            text[range.end] === "\n";

        // For when only the header of a spoiler block is selected.
        if (is_header_selected) {
            const header = selected_text;
            const new_range_end = text.indexOf(spoiler_syntax_end, range.start);
            const new_range_start = header ? range.start : range.start + 1;
            replace_all(
                text.slice(0, range.start - spoiler_syntax_start_without_break.length) +
                    text.slice(new_range_start, new_range_end) +
                    text.slice(new_range_end + spoiler_syntax_end.length),
                new_range_start - spoiler_syntax_start_without_break.length - (header ? 0 : 1),
                new_range_end - spoiler_syntax_start_without_break.length - (header ? 0 : 1),
            );
            return;
        }

        if (range.start > 0 && text[range.start - 1] !== "\n") {
            spoiler_syntax_start_without_break = "\n" + spoiler_syntax_start_without_break;
        }
        if (range.end < text.length && text[range.end] !== "\n") {
            spoiler_syntax_end += "\n";
        }

        const spoiler_syntax_start_with_header = spoiler_syntax_start_without_break + "Header\n";

        // Otherwise, we don't have spoiler syntax, so we add it, with
        // its "Header" placeholder selected.
        wrap(spoiler_syntax_start_with_header, spoiler_syntax_end);
        result.start = range.start + spoiler_syntax_start_without_break.length;
        result.end = range.start + spoiler_syntax_start_with_header.length - 1;
    };

    // Links have to be formatted differently because formatting is not only
    // at the beginning and end of the text, but also in the middle
    // Therefore more checks are necessary if selected text is already formatted
    const format_link = (): void => {
        const space_between_description_and_url = (descr: string, url: string): string => {
            if (descr === "" || url === "" || url === "url") {
                return "";
            }
            return " ";
        };

        const url_to_retain = (url: string): string => {
            if (url === "" || url === "url") {
                return "";
            }
            return url;
        };

        // Captures:
        // [<description>](<url>)
        // with just <url> selected
        const is_selection_url =
            range.start >= "[](".length &&
            text.length - range.end >= ")".length &&
            text.slice(range.start - 2, range.start) === "](" &&
            text[range.end] === ")" &&
            text.lastIndexOf("[", range.start - 3) < text.lastIndexOf("]", range.start - 2);

        if (is_selection_url) {
            const beginning = text.lastIndexOf("[", range.start);
            const description = text.slice(beginning + 1, range.start - 2);
            const url = url_to_retain(selected_text);
            const space = space_between_description_and_url(description, url);
            replace_all(
                text.slice(0, beginning) + description + space + url + text.slice(range.end + 1),
                range.start - 3 + space.length,
                range.start - 3 + space.length + url.length,
            );
            return;
        }

        // Captures:
        // [<description>](<url>)
        // with just <description> selected
        const is_selection_description_of_link =
            range.start >= "[".length &&
            text.length - range.end >= "]()".length &&
            text.slice(range.start - 1, range.start) === "[" &&
            text.slice(range.end, range.end + 2) === "](" &&
            text.includes(")", range.end + 2) &&
            (!text.includes("(", range.end + 2) ||
                text.indexOf(")", range.end + 2) < text.indexOf("(", range.end + 2));

        if (is_selection_description_of_link) {
            const url = url_to_retain(text.slice(range.end + 2, text.indexOf(")", range.end)));
            replace_all(
                text.slice(0, range.start - 1) +
                    selected_text +
                    space_between_description_and_url(selected_text, url) +
                    url +
                    text.slice(text.indexOf(")", range.end) + 1),
                range.start - 1,
                range.end - 1,
            );
            return;
        }

        // Captures:
        // [<description>](<url>)
        // with [<description>](<url>) selected
        const is_selection_link =
            range.length >= "[]()".length &&
            text[range.start] === "[" &&
            text[range.end - 1] === ")" &&
            text.slice(range.start + 1, range.end - 1).includes("](");

        if (is_selection_link) {
            const i = selected_text.indexOf("](", 1);
            const description = selected_text.slice(1, i);
            const url = url_to_retain(selected_text.slice(i + "](".length, -1));
            const space = space_between_description_and_url(description, url);
            replace_all(
                text.slice(0, range.start) + description + space + url + text.slice(range.end),
                range.start,
                range.start + description.length + space.length + url.length,
            );
            return;
        }

        // Otherwise, we don't have link syntax, so we add it, with
        // the new `url` part selected: <text> => [text](<url>).
        wrap("[", "](url)");
        result.start = range.end + "[](".length;
        result.end = result.start + "url".length;
    };

    switch (type) {
        case "bold":
            format(bold_syntax);
            break;
        case "italic":
            // This is much more complex than toggling bold syntax,
            // because of the following subtle detail: If our selection
            // is **foo**, toggling italics should add italics, since in
            // fact it's just bold syntax, even though with *foo* and
            // ***foo*** should remove italics.
            if (range.start >= 1 && text.length - range.end >= italic_syntax.length) {
                const has_italic_syntax =
                    text.slice(range.start - italic_syntax.length, range.start) === italic_syntax &&
                    text.slice(range.end, range.end + italic_syntax.length) === italic_syntax;

                if (is_selection_formatted(bold_syntax)) {
                    if (
                        range.start > bold_syntax.length &&
                        text.length - range.end >= bold_and_italic_syntax.length
                    ) {
                        const has_bold_and_italic_syntax =
                            text.slice(range.start - bold_and_italic_syntax.length, range.start) ===
                                bold_and_italic_syntax &&
                            text.slice(range.end, range.end + bold_and_italic_syntax.length) ===
                                bold_and_italic_syntax;
                        if (has_bold_and_italic_syntax) {
                            is_selected_text_italic = true;
                        }
                    }
                } else if (has_italic_syntax) {
                    is_selected_text_italic = true;
                }
            }

            if (is_selected_text_italic) {
                replace_all(
                    text.slice(0, range.start - italic_syntax.length) +
                        text.slice(range.start, range.end) +
                        text.slice(range.end + italic_syntax.length),
                    range.start - italic_syntax.length,
                    range.end - italic_syntax.length,
                );
                break;
            }
            if (
                selected_text.length > italic_syntax.length * 2 &&
                selected_text.startsWith(italic_syntax) &&
                selected_text.endsWith(italic_syntax)
            ) {
                if (is_inner_text_formatted(bold_syntax)) {
                    if (
                        selected_text.length > bold_and_italic_syntax.length * 2 &&
                        selected_text.startsWith(bold_and_italic_syntax) &&
                        selected_text.endsWith(bold_and_italic_syntax)
                    ) {
                        is_inner_text_italic = true;
                    }
                } else {
                    is_inner_text_italic = true;
                }
            }

            if (is_inner_text_italic) {
                replace_all(
                    text.slice(0, range.start) +
                        text.slice(
                            range.start + italic_syntax.length,
                            range.end - italic_syntax.length,
                        ) +
                        text.slice(range.end),
                    range.start,
                    range.end - italic_syntax.length * 2,
                );
                break;
            }

            wrap(italic_syntax);
            break;
        case "bulleted":
        case "numbered":
            format_list(type);
            break;
        case "strikethrough":
            format("~~");
            break;
        case "code": {
            let block_code_syntax_start = "```\n";
            let block_code_syntax_end = "\n```";
            // If there is no text selected or the selected text is either multiline or
            // already using multiline code syntax, we use multiline code syntax.
            if (
                selected_text === "" ||
                selected_text.includes("\n") ||
                is_selection_formatted(block_code_syntax_start, block_code_syntax_end)
            ) {
                if (range.start > 0 && text[range.start - 1] !== "\n") {
                    block_code_syntax_start = "\n" + block_code_syntax_start;
                }
                if (range.end < text.length && text[range.end] !== "\n") {
                    block_code_syntax_end += "\n";
                }
                const added_fence = format(block_code_syntax_start, block_code_syntax_end);
                if (added_fence) {
                    // The cursor goes after the opening fence, where
                    // the code block's language is typed.
                    const cursor_after_opening_fence =
                        range.start + block_code_syntax_start.length - 1;
                    result.start = cursor_after_opening_fence;
                    result.end = cursor_after_opening_fence;
                }
            } else {
                format("`");
            }
            break;
        }
        case "link":
            format_link();
            break;
        case "quote": {
            let quote_syntax_start = "```quote\n";
            let quote_syntax_end = "\n```";
            if (range.start > 0 && text[range.start - 1] !== "\n") {
                quote_syntax_start = "\n" + quote_syntax_start;
            }
            if (range.end < text.length && text[range.end] !== "\n") {
                quote_syntax_end += "\n";
            }
            format(quote_syntax_start, quote_syntax_end);
            break;
        }
        case "spoiler":
            format_spoiler();
            break;
        case "latex": {
            let block_latex_syntax_start = "```math\n";
            let block_latex_syntax_end = "\n```";
            // If there is no text selected or the selected text is either multiline or
            // already using multiline math syntax, we use multiline math syntax.
            if (
                selected_text === "" ||
                selected_text.includes("\n") ||
                is_selection_formatted(block_latex_syntax_start, block_latex_syntax_end)
            ) {
                if (range.start > 0 && text[range.start - 1] !== "\n") {
                    block_latex_syntax_start = "\n" + block_latex_syntax_start;
                }
                if (range.end < text.length && text[range.end] !== "\n") {
                    block_latex_syntax_end += "\n";
                }
                format(block_latex_syntax_start, block_latex_syntax_end);
            } else {
                format("$$");
            }
            break;
        }
    }
    return result;
}

// Indents (or outdents) the selected list items by two spaces, or
// returns undefined when no selected line is a list item.
export function indent_list(state: TextState, increase: boolean): TextState | undefined {
    const {text: val, start, end} = state;
    const line_start = val.lastIndexOf("\n", start - 1) + 1;
    const line_end_idx = val.indexOf("\n", end);
    const line_end = line_end_idx === -1 ? val.length : line_end_idx;
    const original_lines = val.slice(line_start, line_end).split("\n");
    const lines = [...original_lines];
    let changed_count = 0;
    let is_list_context = false;

    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]!;
        if (!bulleted_numbered_list_util.is_list_item(line)) {
            continue;
        }
        is_list_context = true;
        if (increase) {
            lines[i] = "  " + line;
            changed_count += 1;
        } else if (line.startsWith(" ")) {
            lines[i] = line.startsWith("  ") ? line.slice(2) : line.slice(1);
            changed_count += line.startsWith("  ") ? 2 : 1;
        }
    }

    if (!is_list_context) {
        return undefined;
    }
    if (changed_count === 0) {
        return state;
    }

    let start_offset = 0;
    if (lines[0] !== original_lines[0]) {
        if (increase) {
            start_offset = 2;
        } else {
            start_offset = original_lines[0]!.startsWith("  ") ? -2 : -1;
        }
    }
    const end_offset = increase ? changed_count * 2 : -changed_count;
    return {
        text: val.slice(0, line_start) + lines.join("\n") + val.slice(line_end),
        start: Math.max(line_start, start + start_offset),
        end: Math.max(line_start, end + end_offset),
    };
}
