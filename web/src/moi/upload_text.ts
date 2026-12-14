import type {TextState} from "./format_text.ts";

// This list should be kept identical to the one defined as
// THUMBNAIL_ACCEPT_IMAGE_TYPES in zerver/lib/thumbnail.py
const SUPPORTED_IMAGE_TYPES = new Set([
    "image/avif",
    "image/gif",
    "image/heic",
    "image/jpeg",
    "image/png",
    "image/tiff",
    "image/webp",
]);

// This list should be kept identical to the one defined as
// AUDIO_INLINE_MIME_TYPES defined in zerver/lib/mime_types.py
const SUPPORTED_AUDIO_TYPES = new Set([
    "audio/aac",
    "audio/flac",
    "audio/mp4",
    "audio/mpeg",
    "audio/vnd.wave",
    "audio/wav",
    "audio/webm",
    "audio/x-wav",
]);

export function is_image_type(file_type: string): boolean {
    return SUPPORTED_IMAGE_TYPES.has(file_type);
}

// The Markdown for an uploaded file; images and audio are shown in
// the message, other files as links.
export function upload_syntax(filename: string, url: string, file_type: string): string {
    const syntax = `[${filename.replaceAll(/[[\]]/g, "")}](${url})`;
    if (SUPPORTED_IMAGE_TYPES.has(file_type) || SUPPORTED_AUDIO_TYPES.has(file_type)) {
        return "!" + syntax;
    }
    return syntax;
}

// Inserts a block at the cursor, with at least `padding_newlines`
// newlines between it and any text before or after it, as the old
// web app's compose_ui.smart_insert_block does.
export function insert_block(state: TextState, syntax: string, padding_newlines = 1): TextState {
    const before = state.text.slice(0, state.start);
    const after = state.text.slice(state.end);
    let block = syntax;
    if (before.length > 0) {
        const newlines_before = /\n*$/.exec(before)![0].length;
        block = "\n".repeat(Math.max(padding_newlines - newlines_before, 0)) + block;
    }
    const newlines_after = /^\n*/.exec(after)![0].length;
    block += "\n".repeat(Math.max(padding_newlines - newlines_after, 0));
    const cursor = before.length + block.length;
    return {text: before + block + after, start: cursor, end: cursor};
}

// Inserts `syntax` in place of the selection, with spaces around it
// unless there already are, as the old web app's
// compose_ui.smart_insert_inline does.
export function insert_inline(state: TextState, syntax: string): TextState {
    const before = state.text.slice(0, state.start);
    const after = state.text.slice(state.end);
    const is_space = (c: string | undefined): boolean => c === " " || c === "\t" || c === "\n";
    let inline = syntax;
    if (before.length > 0 && !is_space(before.at(-1)) && !is_space(syntax[0])) {
        inline = " " + inline;
    }
    if (!is_space(after[0]) && !is_space(syntax.at(-1))) {
        inline += " ";
    }
    const cursor = before.length + inline.length;
    return {text: before + inline + after, start: cursor, end: cursor};
}

// The message to send: the typed text, then each attached file's
// Markdown on its own line.
export function with_attachments(content: string, attachment_syntaxes: string[]): string {
    return [content.trim(), ...attachment_syntaxes].filter((part) => part !== "").join("\n");
}
