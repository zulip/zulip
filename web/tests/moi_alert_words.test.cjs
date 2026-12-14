"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {highlight_alert_words} = zrequire("moi/alert_words");

const mark = (word) => `<span class="alert-word">${word}</span>`;

run_test("highlights a whole word, ignoring case", () => {
    assert.equal(
        highlight_alert_words("<p>The Deploy is done.</p>", ["deploy"]),
        `<p>The ${mark("Deploy")} is done.</p>`,
    );
});

run_test("does not highlight part of a word", () => {
    assert.equal(highlight_alert_words("<p>redeployed</p>", ["deploy"]), "<p>redeployed</p>");
});

run_test("does not highlight inside an HTML tag", () => {
    const html = '<p><a href="/deploy">link</a></p>';
    assert.equal(highlight_alert_words(html, ["deploy"]), html);
});

run_test("highlights words with regexp characters and quotes", () => {
    assert.equal(
        highlight_alert_words("<p>a+b and it&#39;s</p>", ["a+b", "it's"]),
        `<p>${mark("a+b")} and ${mark("it&#39;s")}</p>`,
    );
});
