"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {is_zcommand} = zrequire("moi/zcommand");

run_test("is_zcommand", () => {
    for (const command of ["/ping", "/day", "/light", "/night", "/dark", " /ping\n"]) {
        assert.ok(is_zcommand(command));
    }
    for (const content of ["/me waves", "/poll Lunch?", "/pingx", "ping", "/dark theme"]) {
        assert.ok(!is_zcommand(content));
    }
});
