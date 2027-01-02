"use strict";

const assert = require("node:assert/strict");

const {mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const browser_history = mock_esm("../src/browser_history");
const hash_util = mock_esm("../src/hash_util");
const message_lists = mock_esm("../src/message_lists");
const narrow_state = mock_esm("../src/narrow_state");

const narrow_history = zrequire("narrow_history");

function make_mock_filter(terms) {
    let current_terms = [...terms];
    return {
        is_in_home: () => false,
        terms: () => current_terms,
        has_exactly_channel_topic_operators() {
            return (
                current_terms.length === 2 &&
                current_terms.some((term) => term.operator === "channel") &&
                current_terms.some((term) => term.operator === "topic")
            );
        },
        adjust_with_operand_to_message(msg_id) {
            current_terms = [
                ...current_terms.filter((term) => term.operator !== "with"),
                {operator: "with", operand: `${msg_id}`},
            ];
        },
    };
}

function terms_to_hash(terms) {
    return "#narrow/" + terms.map((term) => `${term.operator}/${term.operand}`).join("/");
}

function setup_message_list(selected_id, offset_top = 42) {
    message_lists.current = {
        selected_id: () => selected_id,
        selected_row: () => ({
            length: 1,
            get_offset_to_window: () => ({top: offset_top}),
        }),
    };
}

run_test("save_narrow_state_adds_with_operator_for_channel_topic_narrow", ({override}) => {
    const window_obj = {
        location: {hash: "#narrow/channel/1-general/topic/hello"},
    };
    set_global("window", window_obj);

    const filter = make_mock_filter([
        {operator: "channel", operand: "1-general"},
        {operator: "topic", operand: "hello"},
    ]);
    override(narrow_state, "filter", () => filter);
    override(hash_util, "search_terms_to_hash", terms_to_hash);
    setup_message_list(123, 55);

    const calls = [];
    override(browser_history, "update_current_history_state_data", (...args) => {
        calls.push(args);
    });

    narrow_history.save_narrow_state_and_flush();

    assert.deepEqual(calls, [
        [
            {narrow_pointer: 123, narrow_offset: 55},
            "#narrow/channel/1-general/topic/hello/with/123",
        ],
    ]);
    assert.deepEqual(filter.terms(), [
        {operator: "channel", operand: "1-general"},
        {operator: "topic", operand: "hello"},
        {operator: "with", operand: "123"},
    ]);

    // Subsequent saves after the `with` operator is already added should not
    // replace the URL again.
    window_obj.location.hash = "#narrow/channel/1-general/topic/hello/with/123";
    setup_message_list(456, 80);
    narrow_history.save_narrow_state_and_flush();

    assert.deepEqual(calls[1], [{narrow_pointer: 456, narrow_offset: 80}]);
});

run_test("save_narrow_state_does_not_add_with_for_channel_only_narrow", ({override}) => {
    set_global("window", {
        location: {hash: "#narrow/channel/1-general"},
    });

    const filter = make_mock_filter([{operator: "channel", operand: "1-general"}]);
    override(narrow_state, "filter", () => filter);
    override(hash_util, "search_terms_to_hash", terms_to_hash);
    setup_message_list(123, 10);

    const calls = [];
    override(browser_history, "update_current_history_state_data", (...args) => {
        calls.push(args);
    });

    narrow_history.save_narrow_state_and_flush();

    assert.deepEqual(calls, [[{narrow_pointer: 123, narrow_offset: 10}]]);
});

run_test("save_narrow_state_does_not_add_with_for_locally_echoed_message", ({override}) => {
    const window_obj = {
        location: {hash: "#narrow/channel/1-general/topic/hello"},
    };
    set_global("window", window_obj);

    const filter = make_mock_filter([
        {operator: "channel", operand: "1-general"},
        {operator: "topic", operand: "hello"},
    ]);
    override(narrow_state, "filter", () => filter);
    override(hash_util, "search_terms_to_hash", terms_to_hash);

    const calls = [];
    override(browser_history, "update_current_history_state_data", (...args) => {
        calls.push(args);
    });

    setup_message_list(123.01, 55);
    narrow_history.save_narrow_state_and_flush();

    assert.deepEqual(calls, [[{narrow_pointer: 123.01, narrow_offset: 55}]]);
    assert.ok(filter.has_exactly_channel_topic_operators());

    // Once the message has its server ID, the `with` operator is added.
    setup_message_list(124, 55);
    narrow_history.save_narrow_state_and_flush();

    assert.deepEqual(calls[1], [
        {narrow_pointer: 124, narrow_offset: 55},
        "#narrow/channel/1-general/topic/hello/with/124",
    ]);
});
