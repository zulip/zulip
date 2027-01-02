"use strict";

const assert = require("node:assert/strict");

const {mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const blueslip = require("./lib/zblueslip.cjs");
const {$} = require("./lib/zjquery.cjs");

mock_esm("text-field-edit", {
    insertTextIntoField(elem, text) {
        const new_cursor_position = elem.selectionStart + text.length;
        elem.value =
            elem.value.slice(0, elem.selectionStart) + text + elem.value.slice(elem.selectionEnd);
        elem.setSelectionRange(new_cursor_position, new_cursor_position);
    },
});

const ui_util = zrequire("ui_util");

run_test("potentially_collapse_quotes", ({override_rewire}) => {
    const $element = $.create("message-content");

    $element.set_children([
        $.create("normal paragraph 1")[0],
        $.create("blockquote")[0],
        $.create("normal paragraph 2")[0],
        $.create("user said paragraph")[0],
        $.create("message quote")[0],
        $.create("normal paragraph 3")[0],
    ]);
    override_rewire(ui_util, "get_collapsible_status_array", () => [
        false,
        true,
        false,
        true,
        true,
        false,
    ]);
    // When there are both collapsible and non-collapsible elements, for
    // multiple collapsible elements in a row, only the first element
    // should be collapsed, and the rest's text should be removed. Non-
    // collapsible elements should not be touched.
    let collapsed = ui_util.potentially_collapse_quotes($element);
    assert.equal(collapsed, true);
    let expected_texts = ["never-been-set", "[…]", "never-been-set", "[…]", "", "never-been-set"];
    assert.deepEqual(
        [...$element.children()].map((element) => element.textContent),
        expected_texts,
    );

    $element.set_children([
        $.create("normal paragraph 4")[0],
        $.create("normal paragraph 5")[0],
        $.create("normal paragraph 6")[0],
    ]);
    override_rewire(ui_util, "get_collapsible_status_array", () => [false, false, false]);
    // For all non-collapsible elements, none should be collapsed.
    collapsed = ui_util.potentially_collapse_quotes($element);
    assert.equal(collapsed, false);
    expected_texts = ["never-been-set", "never-been-set", "never-been-set"];
    assert.deepEqual(
        [...$element.children()].map((element) => element.textContent),
        expected_texts,
    );

    $element.set_children([
        $.create("blockquote 1")[0],
        $.create("blockquote 2")[0],
        $.create("blockquote 3")[0],
    ]);
    override_rewire(ui_util, "get_collapsible_status_array", () => [true, true, true]);
    // For all collapsible elements, none should be collapsed.
    collapsed = ui_util.potentially_collapse_quotes($element);
    assert.equal(collapsed, false);
    expected_texts = ["never-been-set", "never-been-set", "never-been-set"];
    assert.deepEqual(
        [...$element.children()].map((element) => element.textContent),
        expected_texts,
    );
});

run_test("topic search term parsing", ({override_rewire}) => {
    // get_left_sidebar_search_term() already trims, so each value
    // here stands in for an already-trimmed search input.
    function set_search_term(term) {
        override_rewire(ui_util, "get_left_sidebar_search_term", () => term);
    }

    // Without the "topic:" prefix, there is no topic search.
    set_search_term("foo");
    assert.equal(ui_util.get_left_sidebar_topic_search_term(), undefined);
    assert.equal(ui_util.is_topic_search(), false);

    // The "topic:" prefix yields the rest of the term as the query.
    set_search_term("topic:foo");
    assert.equal(ui_util.get_left_sidebar_topic_search_term(), "foo");
    assert.equal(ui_util.is_topic_search(), true);

    // Whitespace after the prefix is trimmed off the query.
    set_search_term("topic:   important");
    assert.equal(ui_util.get_left_sidebar_topic_search_term(), "important");

    // The prefix match is case-insensitive; the query keeps its case.
    set_search_term("TOPIC:Foo");
    assert.equal(ui_util.get_left_sidebar_topic_search_term(), "Foo");
    assert.equal(ui_util.is_topic_search(), true);

    // The prefix alone, with an empty query, still counts as a topic
    // search (so the sidebar switches to topic-filtering mode).
    set_search_term("topic:");
    assert.equal(ui_util.get_left_sidebar_topic_search_term(), "");
    assert.equal(ui_util.is_topic_search(), true);

    // "topic:" only counts as a prefix, not when it appears mid-term.
    set_search_term("mytopic:foo");
    assert.equal(ui_util.get_left_sidebar_topic_search_term(), undefined);
    assert.equal(ui_util.is_topic_search(), false);
});

run_test("enforce_max_code_points_on_input", () => {
    class InputEvent {
        constructor(inputType, {data = null, dataTransfer = null, isComposing = false} = {}) {
            this.inputType = inputType;
            this.data = data;
            this.dataTransfer = dataTransfer;
            this.isComposing = isComposing;
        }
    }
    set_global("InputEvent", InputEvent);

    const $input = $.create("input.topic");
    const elem = {
        value: "",
        selectionStart: 0,
        selectionEnd: 0,
        setSelectionRange(start, end) {
            this.selectionStart = start;
            this.selectionEnd = end;
        },
    };
    ui_util.enforce_max_code_points_on_input($input, 4);
    const beforeinput_handler = $input.get_on_handler("beforeinput");
    const compositionend_handler = $input.get_on_handler("compositionend");

    function set_input_state(value, selection_start, selection_end = selection_start) {
        elem.value = value;
        elem.setSelectionRange(selection_start, selection_end);
        $input.removeClass("input-validation-shake");
    }

    function trigger_beforeinput(original_event) {
        let default_prevented = false;
        beforeinput_handler.call(elem, {
            originalEvent: original_event,
            preventDefault() {
                default_prevented = true;
            },
        });
        return default_prevented;
    }

    // Each emoji counts as one code point.
    set_input_state("🐛🐛a", 5);
    assert.equal(trigger_beforeinput(new InputEvent("insertText", {data: "b"})), false);
    assert.equal(elem.value, "🐛🐛a");
    assert.ok(!$input.hasClass("input-validation-shake"));

    // Typing in a full input inserts nothing.
    set_input_state("abcd", 1);
    assert.equal(trigger_beforeinput(new InputEvent("insertText", {data: "x"})), true);
    assert.equal(elem.value, "abcd");
    assert.ok($input.hasClass("input-validation-shake"));

    // A paste is clipped to the room the selection leaves.
    set_input_state("abcd", 1, 3);
    const data_transfer = {
        getData(format) {
            assert.equal(format, "text/plain");
            return "🐛🐛🐛";
        },
    };
    assert.equal(
        trigger_beforeinput(new InputEvent("insertFromPaste", {dataTransfer: data_transfer})),
        true,
    );
    assert.equal(elem.value, "a🐛🐛d");
    assert.ok($input.hasClass("input-validation-shake"));

    // Deletions, undo and composition are left to the browser.
    set_input_state("abcdef", 6);
    assert.equal(trigger_beforeinput(new InputEvent("deleteContentBackward")), false);
    assert.equal(trigger_beforeinput(new InputEvent("historyUndo")), false);
    assert.equal(
        trigger_beforeinput(new InputEvent("insertText", {data: "x", isComposing: true})),
        false,
    );
    assert.equal(trigger_beforeinput(new InputEvent("insertCompositionText", {data: "x"})), false);
    assert.equal(trigger_beforeinput(undefined), false);
    assert.equal(elem.value, "abcdef");
    assert.ok(!$input.hasClass("input-validation-shake"));

    // Composed text is clipped from its end.
    set_input_state("ab日本語c", 5);
    compositionend_handler.call(elem);
    assert.equal(elem.value, "ab日c");
    assert.equal(elem.selectionStart, 3);
    assert.ok($input.hasClass("input-validation-shake"));

    set_input_state("ab日c", 3);
    compositionend_handler.call(elem);
    assert.equal(elem.value, "ab日c");
    assert.ok(!$input.hasClass("input-validation-shake"));

    $input.addClass("input-validation-shake");
    $input.get_on_handler("animationend")();
    assert.ok(!$input.hasClass("input-validation-shake"));
});

run_test("replace_emoji_name_with_emoji_unicode", () => {
    const $emoji = $.create("span").attr("class", "emoji emoji-1f419");
    $emoji.set_matches("img", false);

    const octopus_emoji = "🐙";
    assert.equal(octopus_emoji, ui_util.convert_emoji_element_to_unicode($emoji));

    $emoji.attr("class", "emoji emoji-1f468-200d-1f373");
    const man_cook_emoji = "👨‍🍳";
    assert.equal(man_cook_emoji, ui_util.convert_emoji_element_to_unicode($emoji));

    // An invalid codepoint falls back to the element's text.
    $emoji.attr("class", "emoji emoji-1f468-110000-1f373");
    $emoji.text(":man_cook:");
    blueslip.expect("error", "Invalid unicode codepoint for emoji");
    assert.equal(ui_util.convert_emoji_element_to_unicode($emoji), ":man_cook:");
});

run_test("is_caret_at_end", () => {
    const node = {};
    const element = {contains: (child) => child === node, childNodes: [node]};
    const selection = (text, startContainer = node) => ({
        isCollapsed: true,
        rangeCount: 1,
        getRangeAt: () => ({
            cloneRange: () => ({
                startContainer,
                setEnd(end, offset) {
                    assert.equal(end, element);
                    assert.equal(offset, 1);
                },
                toString: () => text,
            }),
        }),
    });

    assert.equal(ui_util.is_caret_at_end(element, selection("")), true);
    assert.equal(ui_util.is_caret_at_end(element, selection(" ".repeat(3))), true);
    assert.equal(ui_util.is_caret_at_end(element, selection(" next ")), false);
    assert.equal(ui_util.is_caret_at_end(element, selection("", {})), false);
    assert.equal(ui_util.is_caret_at_end(element, {isCollapsed: false}), false);
    assert.equal(ui_util.is_caret_at_end(element, {isCollapsed: true, rangeCount: 0}), false);
    assert.equal(ui_util.is_caret_at_end(element, null), false);
});
