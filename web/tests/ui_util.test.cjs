"use strict";

const assert = require("node:assert/strict");

const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const blueslip = require("./lib/zblueslip.cjs");
const {$} = require("./lib/zjquery.cjs");

mock_esm("text-field-edit", {
    insertTextIntoField(elem, text) {
        elem.value =
            elem.value.slice(0, elem.selectionStart) + text + elem.value.slice(elem.selectionEnd);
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

run_test("truncate_input_to_max_code_points", () => {
    function make_input(value, cursor_position) {
        return {
            value,
            selectionStart: cursor_position,
            selectionEnd: cursor_position,
            setSelectionRange(start, end) {
                this.selectionStart = start;
                this.selectionEnd = end;
            },
        };
    }

    let elem = make_input("abc", 3);
    assert.equal(ui_util.truncate_input_to_max_code_points(elem, 3), false);
    assert.equal(elem.value, "abc");

    elem = make_input("🐛🐛ab", 6);
    assert.equal(ui_util.truncate_input_to_max_code_points(elem, 4), false);
    assert.equal(elem.value, "🐛🐛ab");

    elem = make_input("🐛🐛abc", 4);
    assert.equal(ui_util.truncate_input_to_max_code_points(elem, 4), true);
    assert.equal(elem.value, "🐛🐛ab");
    assert.equal(elem.selectionStart, 4);

    elem = make_input("abcdef", 6);
    assert.equal(ui_util.truncate_input_to_max_code_points(elem, 4), true);
    assert.equal(elem.value, "abcd");
    assert.equal(elem.selectionStart, 4);

    elem = make_input("abcdef", 2);
    assert.equal(ui_util.truncate_input_to_max_code_points(elem, 4), true);
    assert.equal(elem.value, "abcd");
    assert.equal(elem.selectionStart, 2);

    // A 60-code-point channel name ending in an emoji is left untouched.
    elem = make_input("a".repeat(59) + "😀", 60);
    assert.equal(ui_util.truncate_input_to_max_code_points(elem, 60), false);
    assert.equal(elem.value, "a".repeat(59) + "😀");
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
