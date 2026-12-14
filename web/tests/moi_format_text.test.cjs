"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {format_text, indent_list} = zrequire("moi/format_text");

// These are the old web app's format_text tests from
// compose_ui.test.cjs, run against the React app's port.

let state;

// The argument `text_representation` is a string representing the text
// in the compose box, where `<` and `>` denote the start and end of any
// selection, and `|` represents the cursor when there is no selection.
function init_textarea_state(text_representation) {
    const text = text_representation.replaceAll(/[<>|]/g, "");
    if (text_representation.includes("|")) {
        const cursor = text_representation.indexOf("|");
        state = {text, start: cursor, end: cursor};
    } else {
        const start = text_representation.indexOf("<");
        state = {text, start, end: text_representation.indexOf(">") - 1};
    }
}

function get_textarea_state() {
    const selected_text = state.text.slice(state.start, state.end);
    return (
        state.text.slice(0, state.start) +
        (selected_text ? "<" + selected_text + ">" : "|") +
        state.text.slice(state.end)
    );
}

function apply_format(type) {
    state = format_text(state, type);
}

run_test("format_text - bold and italic", () => {
    // Bold selected text
    init_textarea_state("before <abc> after");
    apply_format("bold");
    assert.equal(get_textarea_state(), "before **<abc>** after");

    // Bold, no selection
    init_textarea_state("|");
    apply_format("bold");
    assert.equal(get_textarea_state(), "**|**");

    // Undo bold selected text, syntax not selected
    init_textarea_state("before **<abc>** after");
    apply_format("bold");
    assert.equal(get_textarea_state(), "before <abc> after");

    // Undo bold selected text, syntax selected
    init_textarea_state("before <**abc**> after");
    apply_format("bold");
    assert.equal(get_textarea_state(), "before <abc> after");

    // Italic selected text
    init_textarea_state("before <abc> after");
    apply_format("italic");
    assert.equal(get_textarea_state(), "before *<abc>* after");

    // Italic, no selection
    init_textarea_state("|");
    apply_format("italic");

    // Undo italic selected text, syntax not selected
    init_textarea_state("before *<abc>* after");
    apply_format("italic");
    assert.equal(get_textarea_state(), "before <abc> after");

    // Undo italic selected text, syntax selected
    init_textarea_state("before <*abc*> after");
    apply_format("italic");
    assert.equal(get_textarea_state(), "before <abc> after");

    // Undo bold selected text, text is both italic and bold, syntax not selected.
    init_textarea_state("before ***<abc>*** after");
    apply_format("bold");
    assert.equal(get_textarea_state(), "before *<abc>* after");

    // Undo bold selected text, text is both italic and bold, syntax selected.
    init_textarea_state("before <***abc***> after");
    apply_format("bold");
    assert.equal(get_textarea_state(), "before <*abc*> after");

    // Undo italic selected text, text is both italic and bold, syntax not selected.
    init_textarea_state("before ***<abc>*** after");
    apply_format("italic");
    assert.equal(get_textarea_state(), "before **<abc>** after");

    // Undo italic selected text, text is both italic and bold, syntax selected.
    init_textarea_state("before <***abc***> after");
    apply_format("italic");
    assert.equal(get_textarea_state(), "before <**abc**> after");
});

run_test("format_text - bulleted and numbered lists", () => {
    // Toggling on bulleted list
    init_textarea_state("<first_item\nsecond_item>");
    apply_format("bulleted");
    assert.equal(get_textarea_state(), "<- first_item\n- second_item>");

    // Cursor on an empty line (no selection) should still insert the marker.
    init_textarea_state("|");
    apply_format("bulleted");
    assert.equal(get_textarea_state(), "- |");

    init_textarea_state("first_line\n|");
    apply_format("bulleted");
    assert.equal(get_textarea_state(), "first_line\n- |");

    init_textarea_state("<\nfirst_item\nsecond_item>");
    apply_format("bulleted");
    assert.equal(get_textarea_state(), "<\n- first_item\n- second_item>");

    // Blank lines between items should be skipped during bulleted list formatting
    init_textarea_state("<\nfirst_item\n\nsecond_item\n\nthird_item>");
    apply_format("bulleted");
    assert.equal(get_textarea_state(), "<\n- first_item\n\n- second_item\n\n- third_item>");

    // Toggling off a bulleted list that contains blank lines between items
    // should strip markers, not prepend new ones.
    init_textarea_state("<- first_item\n\n- second_item\n\n- third_item>");
    apply_format("bulleted");
    assert.equal(get_textarea_state(), "<first_item\n\nsecond_item\n\nthird_item>");

    // Converting a numbered list to a bulleted list should replace the
    // markers, not stack them (e.g. "- 1. item").
    init_textarea_state("<1. first_item\n2. second_item>");
    apply_format("bulleted");
    assert.equal(get_textarea_state(), "<- first_item\n- second_item>");

    // Toggling off bulleted list
    init_textarea_state("<- first_item\n- second_item>");
    apply_format("bulleted");
    assert.equal(get_textarea_state(), "<first_item\nsecond_item>");

    init_textarea_state("<* first_item\n* second_item>");
    apply_format("bulleted");
    assert.equal(get_textarea_state(), "<first_item\nsecond_item>");

    init_textarea_state("before_first\n<* first_item\n* second_item>\nafter_last");
    apply_format("bulleted");
    assert.equal(get_textarea_state(), "before_first\n<first_item\nsecond_item>\nafter_last");

    // Toggling on numbered list
    init_textarea_state("<first_item\nsecond_item>");
    apply_format("numbered");
    assert.equal(get_textarea_state(), "<1. first_item\n2. second_item>");

    // Cursor on an empty line (no selection) should still insert the marker.
    init_textarea_state("|");
    apply_format("numbered");
    assert.equal(get_textarea_state(), "1. |");

    init_textarea_state("first_line\n|");
    apply_format("numbered");
    assert.equal(get_textarea_state(), "first_line\n1. |");

    init_textarea_state("<first_item\nsecond_item\n>");
    apply_format("numbered");
    assert.equal(get_textarea_state(), "<1. first_item\n2. second_item>\n");

    init_textarea_state("before_first\nfirst_<item\nsecond>_item\nafter_last");
    apply_format("numbered");
    // // Notice the blank lines inserted right after the list to visually demarcate it.
    // // Had the blank line after `second_item` not been inserted, `after_last` would have been
    // // (wrongly) indented as part of the list's last item too.
    assert.equal(
        get_textarea_state(),
        "before_first\n<1. first_item\n2. second_item>\n\nafter_last",
    );

    // Blank lines between items should be skipped, counter increments only on non-blank lines
    init_textarea_state("<\nfirst_item\n\nsecond_item\n\nthird_item>");
    apply_format("numbered");
    assert.equal(get_textarea_state(), "<\n1. first_item\n\n2. second_item\n\n3. third_item>");

    // Toggling off a numbered list that contains blank lines between items
    // should strip markers, not prepend new ones.
    init_textarea_state("<1. first_item\n\n2. second_item\n\n3. third_item>");
    apply_format("numbered");
    assert.equal(get_textarea_state(), "<first_item\n\nsecond_item\n\nthird_item>");

    // Converting a bulleted list to a numbered list should replace the
    // markers, not stack them (e.g. "1. - item").
    init_textarea_state("<- first_item\n- second_item>");
    apply_format("numbered");
    assert.equal(get_textarea_state(), "<1. first_item\n2. second_item>");

    // Toggling off numbered list
    init_textarea_state("<1. first_item\n2. second_item>");
    apply_format("numbered");
    assert.equal(get_textarea_state(), "<first_item\nsecond_item>");

    init_textarea_state("1. first_<item\n2. second>_item");
    apply_format("numbered");
    assert.equal(get_textarea_state(), "<first_item\nsecond_item>");
});

run_test("format_text - strikethrough", () => {
    // Strikethrough selected text
    init_textarea_state("before <abc> after");
    apply_format("strikethrough");
    assert.equal(get_textarea_state(), "before ~~<abc>~~ after");

    // Strikethrough, no selection
    init_textarea_state("|");
    apply_format("strikethrough");
    assert.equal(get_textarea_state(), "~~|~~");

    // Undo strikethrough selected text, syntax not selected
    init_textarea_state("before ~~<abc>~~ after");
    apply_format("strikethrough");
    assert.equal(get_textarea_state(), "before <abc> after");

    // // Undo strikethrough selected text, syntax selected
    init_textarea_state("before <~~abc~~> after");
    apply_format("strikethrough");
    assert.equal(get_textarea_state(), "before <abc> after");
});

run_test("format_text - latex", () => {
    // Latex selected text
    init_textarea_state("before <abc> after");
    apply_format("latex");
    assert.equal(get_textarea_state(), "before $$<abc>$$ after");

    init_textarea_state("Before\nBefore <this should\nbe math> After\nAfter");
    apply_format("latex");
    assert.equal(
        get_textarea_state(),
        "Before\nBefore \n```math\n<this should\nbe math>\n```\n After\nAfter",
    );

    init_textarea_state("<abc\ndef>");
    apply_format("latex");
    assert.equal(get_textarea_state(), "```math\n<abc\ndef>\n```");

    // No selection
    init_textarea_state("|");
    apply_format("latex");
    assert.equal(get_textarea_state(), "```math\n|\n```");

    // Undo latex selected text, syntax not selected
    init_textarea_state("before $$<abc>$$ after");
    apply_format("latex");
    assert.equal(get_textarea_state(), "before <abc> after");

    init_textarea_state("Before\n```math\n<abc\ndef>\n```\nAfter");
    apply_format("latex");
    assert.equal(get_textarea_state(), "Before\n<abc\ndef>\nAfter");

    // Undo latex selected text, syntax selected
    init_textarea_state("before <$$abc$$> after");
    apply_format("latex");
    assert.equal(get_textarea_state(), "before <abc> after");

    init_textarea_state("Before\n<```math\nabc\ndef\n```>\nAfter");
    apply_format("latex");
    assert.equal(get_textarea_state(), "Before\n<abc\ndef>\nAfter");
});

run_test("format_text - code", () => {
    // Code selected text
    init_textarea_state("before <abc> after");
    apply_format("code");
    assert.equal(get_textarea_state(), "before `<abc>` after");

    init_textarea_state("Before\nBefore <this should\nbe code> After\nAfter");
    apply_format("code");
    assert.equal(
        get_textarea_state(),
        "Before\nBefore \n```|\nthis should\nbe code\n```\n After\nAfter",
    );

    init_textarea_state("<abc\ndef>");
    apply_format("code");
    assert.equal(get_textarea_state(), "```|\nabc\ndef\n```");

    // Code, no selection
    init_textarea_state("|");
    apply_format("code");
    assert.equal(get_textarea_state(), "```|\n\n```");

    // Undo code selected text, syntax not selected
    init_textarea_state("before `<abc>` after");
    apply_format("code");
    assert.equal(get_textarea_state(), "before <abc> after");

    init_textarea_state("Before\n```\n<abc\ndef>\n```\nAfter");
    apply_format("code");
    assert.equal(get_textarea_state(), "Before\n<abc\ndef>\nAfter");

    // Undo code selected text, syntax selected
    init_textarea_state("before <`abc`> after");
    apply_format("code");
    assert.equal(get_textarea_state(), "before <abc> after");

    init_textarea_state("before\n<```\nabc\ndef\n```>\nafter");
    apply_format("code");
    assert.equal(get_textarea_state(), "before\n<abc\ndef>\nafter");
});

run_test("format_text - quote", () => {
    // Quote selected text
    init_textarea_state("before <abc> after");
    apply_format("quote");
    assert.equal(get_textarea_state(), "before \n```quote\n<abc>\n```\n after");

    init_textarea_state("<abc\ndef>");
    apply_format("quote");
    assert.equal(get_textarea_state(), "```quote\n<abc\ndef>\n```");

    // Quote, no selection
    init_textarea_state("|");
    apply_format("quote");
    assert.equal(get_textarea_state(), "```quote\n|\n```");

    // Undo quote selected text, syntax not selected
    init_textarea_state("```quote\n<abc>\n```");
    apply_format("quote");
    assert.equal(get_textarea_state(), "<abc>");

    init_textarea_state("before\n```quote\n<abc\ndef>\n```\nafter");
    apply_format("quote");
    assert.equal(get_textarea_state(), "before\n<abc\ndef>\nafter");

    // Undo quote selected text, syntax selected
    init_textarea_state("<```quote\nabc\n```>");
    apply_format("quote");
    assert.equal(get_textarea_state(), "<abc>");

    init_textarea_state("before\n<```quote\nabc\ndef\n```>\nafter");
    apply_format("quote");
    assert.equal(get_textarea_state(), "before\n<abc\ndef>\nafter");
});

run_test("format_text - spoiler", () => {
    // Spoiler selected text
    init_textarea_state("before <abc> after");
    apply_format("spoiler");
    assert.equal(get_textarea_state(), "before \n```spoiler <Header>\nabc\n```\n after");

    init_textarea_state("before <abc\ndef> after");
    apply_format("spoiler");
    assert.equal(get_textarea_state(), "before \n```spoiler <Header>\nabc\ndef\n```\n after");

    // Spoiler, no selection
    init_textarea_state("before | after");
    apply_format("spoiler");
    assert.equal(get_textarea_state(), "before \n```spoiler <Header>\n\n```\n after");

    // Undo spoiler, only header selected
    init_textarea_state("before\n```spoiler <Header>\nabc\n```\nafter");
    apply_format("spoiler");
    assert.equal(get_textarea_state(), "before\n<Header\nabc>\nafter");

    init_textarea_state("before\n```spoiler |\nabc\n```\nafter");
    apply_format("spoiler");
    assert.equal(get_textarea_state(), "before\n<abc>\nafter");

    // Undo spoiler, only content selected
    init_textarea_state("before\n```spoiler Header\n<abc>\n```\nafter");
    apply_format("spoiler");
    assert.equal(get_textarea_state(), "before\n<Header\nabc>\nafter");

    init_textarea_state("before\n```spoiler \n<abc>\n```\nafter");
    apply_format("spoiler");
    assert.equal(get_textarea_state(), "before\n<abc>\nafter");

    // Undo spoiler, content and header selected
    init_textarea_state("before\n```spoiler <Header\nabc>\n```\nafter");
    apply_format("spoiler");
    assert.equal(get_textarea_state(), "before\n<Header\nabc>\nafter");

    init_textarea_state("before\n```spoiler <\nabc>\n```\nafter");
    apply_format("spoiler");
    assert.equal(get_textarea_state(), "before\n<abc>\nafter");

    // Undo spoiler, syntax selected
    init_textarea_state("before\n<```spoiler Header\nabc\n```>\nafter");
    apply_format("spoiler");
    assert.equal(get_textarea_state(), "before\n<Header\nabc>\nafter");

    init_textarea_state("before\n<```spoiler \nabc\n```>\nafter");
    apply_format("spoiler");
    assert.equal(get_textarea_state(), "before\n<abc>\nafter");
});

run_test("format_text - link", () => {
    // Link selected text
    init_textarea_state("before <abc> after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before [abc](<url>) after");

    // Link, no selection
    init_textarea_state("|");
    apply_format("link");
    assert.equal(get_textarea_state(), "[](<url>)");

    // Undo link, url selected
    init_textarea_state("before [](<url>) after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before | after");

    init_textarea_state("before [](|) after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before | after");

    init_textarea_state("before [](<def>) after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before <def> after");

    init_textarea_state("before [abc](<url>) after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before abc| after");

    init_textarea_state("before [abc](|) after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before abc| after");

    init_textarea_state("before [abc](<def>) after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before abc <def> after");

    // Undo link, description selected
    init_textarea_state("before [|](def) after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before |def after");

    init_textarea_state("before [|](url) after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before | after");

    init_textarea_state("before [|]() after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before | after");

    init_textarea_state("before [<abc>](def) after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before <abc> def after");

    init_textarea_state("before [<abc>](url) after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before <abc> after");

    init_textarea_state("before [<abc>]() after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before <abc> after");

    // Undo link selected text, syntax selected
    init_textarea_state("before <[abc](def)> after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before <abc def> after");

    init_textarea_state("before <[abc](url)> after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before <abc> after");

    init_textarea_state("before <[abc]()> after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before <abc> after");

    init_textarea_state("before <[](def)> after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before <def> after");

    init_textarea_state("before <[](url)> after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before | after");

    init_textarea_state("before <[]()> after");
    apply_format("link");
    assert.equal(get_textarea_state(), "before | after");
});

run_test("indent_list", () => {
    assert.deepEqual(indent_list({text: "- Item 1\n- Item 2", start: 9, end: 9}, true), {
        text: "- Item 1\n  - Item 2",
        start: 11,
        end: 11,
    });
    assert.deepEqual(indent_list({text: "- Item 1\n  - Item 2", start: 11, end: 11}, false), {
        text: "- Item 1\n- Item 2",
        start: 9,
        end: 9,
    });
    assert.equal(indent_list({text: "Hello world", start: 5, end: 5}, true), undefined);
    const unchanged = {text: "- Item 1", start: 3, end: 3};
    assert.equal(indent_list(unchanged, false), unchanged);
    const text = "- Item 1\n- Item 2\n- Item 3";
    assert.equal(
        indent_list({text, start: 0, end: text.length}, true).text,
        "  - Item 1\n  - Item 2\n  - Item 3",
    );
    assert.equal(indent_list({text: "1. Item 1", start: 0, end: 0}, true).text, "  1. Item 1");
});
