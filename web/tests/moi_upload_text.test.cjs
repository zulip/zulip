"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {insert_block, insert_inline, is_image_type, upload_syntax, with_attachments} =
    zrequire("moi/upload_text");

// The text is written with `|` for the cursor.
function state(text_representation) {
    const cursor = text_representation.indexOf("|");
    return {text: text_representation.replace("|", ""), start: cursor, end: cursor};
}

function show({text, start}) {
    return text.slice(0, start) + "|" + text.slice(start);
}

run_test("is_image_type", () => {
    assert.ok(is_image_type("image/png"));
    assert.ok(!is_image_type("image/svg+xml"));
    assert.ok(!is_image_type("application/pdf"));
});

run_test("upload_syntax", () => {
    assert.equal(
        upload_syntax("a.png", "/user_uploads/1/a.png", "image/png"),
        "![a.png](/user_uploads/1/a.png)",
    );
    assert.equal(
        upload_syntax("a.mp3", "/user_uploads/1/a.mp3", "audio/mpeg"),
        "![a.mp3](/user_uploads/1/a.mp3)",
    );
    assert.equal(
        upload_syntax("[a].pdf", "/user_uploads/1/a.pdf", "application/pdf"),
        "[a.pdf](/user_uploads/1/a.pdf)",
    );
    // SVG is not thumbnailed by the server, so it is linked.
    assert.equal(
        upload_syntax("a.svg", "/user_uploads/1/a.svg", "image/svg+xml"),
        "[a.svg](/user_uploads/1/a.svg)",
    );
});

run_test("insert_block", () => {
    assert.equal(show(insert_block(state("|"), "X")), "X\n|");
    assert.equal(show(insert_block(state("abc|"), "X")), "abc\nX\n|");
    assert.equal(show(insert_block(state("abc\n|"), "X")), "abc\nX\n|");
    assert.equal(show(insert_block(state("ab|c"), "X")), "ab\nX\n|c");
    assert.equal(show(insert_block(state("ab|\nc"), "X")), "ab\nX|\nc");
    assert.equal(show(insert_block(state("ab|c"), "X", 2)), "ab\n\nX\n\n|c");
    // A selection is replaced.
    assert.equal(show(insert_block({text: "abcd", start: 1, end: 3}, "X")), "a\nX\n|d");
});

run_test("insert_inline", () => {
    assert.equal(show(insert_inline(state("|"), "X")), "X |");
    assert.equal(show(insert_inline(state("abc|"), "X")), "abc X |");
    assert.equal(show(insert_inline(state("abc |def"), "X")), "abc X |def");
    assert.equal(show(insert_inline(state("abc| def"), "X")), "abc X| def");
    assert.equal(show(insert_inline(state("abc\n|"), "X ")), "abc\nX |");
    // A selection is replaced.
    assert.equal(show(insert_inline({text: "abcd", start: 1, end: 3}, "X")), "a X |d");
});

run_test("with_attachments", () => {
    assert.equal(with_attachments("hi", []), "hi");
    assert.equal(
        with_attachments("  hi\n", ["![a](/u/a)", "[b](/u/b)"]),
        "hi\n![a](/u/a)\n[b](/u/b)",
    );
    // A message can be only attachments.
    assert.equal(with_attachments(" ", ["![a](/u/a)"]), "![a](/u/a)");
});
