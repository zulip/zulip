"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {source_description, title_from_text} = zrequire("moi/task_from_message");

run_test("title_from_text", () => {
    assert.equal(title_from_text("  Gửi báo giá\n\ncho Phúc An  "), "Gửi báo giá cho Phúc An");
    const long = "từ ".repeat(50);
    const title = title_from_text(long);
    assert.ok(title.length <= 100);
    assert.ok(title.endsWith("từ…"));
    assert.equal(title_from_text("x".repeat(120)), `${"x".repeat(99)}…`);
});

run_test("source_description", () => {
    assert.equal(
        source_description("Lê Thu Hà", "https://chat.uway.asia/#narrow/dm/1,2-dm/near/42"),
        "Từ tin của Lê Thu Hà: https://chat.uway.asia/#narrow/dm/1,2-dm/near/42",
    );
});
