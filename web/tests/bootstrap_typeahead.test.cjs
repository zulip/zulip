"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const bootstrap_typeahead = zrequire("bootstrap_typeahead");

const guarded_input_selector =
    "#stream_message_recipient_topic, .add_subscribers_container, .add_members_container";

function shift_keyup_calls_lookup($input) {
    const typeahead = Object.create(bootstrap_typeahead.Typeahead.prototype);
    typeahead.input_element = {$element: $input, type: "contenteditable"};
    typeahead.advanceKeys = [];

    let lookup_called = false;
    typeahead.lookup = () => {
        lookup_called = true;
    };

    typeahead.keyup({
        key: "Shift",
        preventDefault() {},
        stopPropagation() {},
    });

    return lookup_called;
}

function test_guarded_input(input_selector, label) {
    run_test(`Shift keyup does not trigger lookup for ${label} input`, () => {
        const $input = $(input_selector);
        $input.set_closest_results(guarded_input_selector, [{}]);
        assert.equal(shift_keyup_calls_lookup($input), false);
    });
}

test_guarded_input("#subscriber-input", "subscriber");
test_guarded_input("#group-member-input", "group member");

run_test("Shift keyup still triggers lookup for unguarded typeaheads", () => {
    const $input = $("#unguarded-input");
    $input.set_closest_results(guarded_input_selector, []);
    assert.equal(shift_keyup_calls_lookup($input), true);
});
