"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {parse_search} = zrequire("moi/search");

const my_user_id = 5;

function parse(query) {
    return parse_search(query, my_user_id);
}

run_test("plain words", () => {
    assert.deepEqual(parse(""), []);
    assert.deepEqual(parse("lunch  plans"), [
        {operator: "search", operand: "lunch plans", negated: false},
    ]);
    assert.deepEqual(parse("“exact phrase”"), [
        {operator: "search", operand: '"exact phrase"', negated: false},
    ]);
});

run_test("operators", () => {
    assert.deepEqual(parse("from:iago@zulip.com has:links is:Unread budget"), [
        {operator: "sender", operand: "iago@zulip.com", negated: false},
        {operator: "has", operand: "link", negated: false},
        {operator: "is", operand: "unread", negated: false},
        {operator: "search", operand: "budget", negated: false},
    ]);
    assert.deepEqual(parse('stream:"Phòng kế toán" subject:báo+cáo -is:resolved'), [
        {operator: "channel", operand: "Phòng kế toán", negated: false},
        {operator: "topic", operand: "báo cáo", negated: false},
        {operator: "is", operand: "resolved", negated: true},
    ]);
    assert.deepEqual(parse("is:private pm-with:a+b@zulip.com"), [
        {operator: "is", operand: "dm", negated: false},
        {operator: "dm", operand: "a+b@zulip.com", negated: false},
    ]);
});

run_test("me", () => {
    assert.deepEqual(parse("sender:me mentions:me"), [
        {operator: "sender", operand: my_user_id, negated: false},
        {operator: "is", operand: "mentioned", negated: false},
    ]);
});

run_test("text that is not an operator", () => {
    assert.deepEqual(parse("meet 10:30 sender: foo:bar"), [
        {operator: "search", operand: "meet 10:30 sender: foo:bar", negated: false},
    ]);
    assert.deepEqual(parse("before topic:x after"), [
        {operator: "search", operand: "before", negated: false},
        {operator: "topic", operand: "x", negated: false},
        {operator: "search", operand: "after", negated: false},
    ]);
});
