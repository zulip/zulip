"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const widget_modal = zrequire("widget_modal");

function frame_message_with_title(title) {
    $.reset_selector("input#todo-title-input");
    $.reset_selector(".option-row");
    $.create("input#todo-title-input").val(title);
    $.set_results(".option-row", []);
    return widget_modal.frame_todo_message_content();
}

run_test("default title and existing task content", () => {
    const $row = $.create("todo-list-row");
    $row.set_find_results("input.todo-input", $.create("todo-name-input").val("test").get());
    $row.set_find_results(
        "input.todo-description-input",
        $.create("todo-description-input").val("details").get(),
    );
    $.set_results(".option-row", $row.get());
    $.create("input#todo-title-input").val("");

    assert.equal(
        widget_modal.frame_todo_message_content(),
        "/todo translated: Task list\ntest: details",
    );
});

run_test("default title for whitespace-only and missing titles", () => {
    assert.equal(frame_message_with_title(" \t "), "/todo translated: Task list\n");

    $.reset_selector("input#todo-title-input");
    $.reset_selector(".option-row");
    $.set_results("input#todo-title-input", []);
    $.set_results(".option-row", []);
    assert.equal(widget_modal.frame_todo_message_content(), "/todo translated: Task list\n");
});

run_test("custom title is preserved", () => {
    assert.equal(frame_message_with_title("  My list  "), "/todo My list\n");
});
