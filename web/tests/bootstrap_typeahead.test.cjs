"use strict";

const assert = require("node:assert/strict");

const {clock, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const bootstrap_typeahead = zrequire("bootstrap_typeahead");

let stub_counter = 0;

function make_stub_typeahead() {
    stub_counter += 1;
    const typeahead = Object.create(bootstrap_typeahead.Typeahead.prototype);
    typeahead.input_element = {
        $element: $.create(`typeahead-input-${stub_counter}`),
        type: "input",
    };
    typeahead.in_ime_composition = false;
    typeahead.ignore_next_enter_for_selection = false;
    typeahead.ignore_enter_timer = undefined;
    typeahead.shown = true;
    typeahead.mouse_moved_since_typeahead = false;
    typeahead.tabIsEnter = true;
    typeahead.suppressKeyPressRepeat = false;
    typeahead.hideOnEmptyAfterBackspace = false;
    typeahead.showOnClick = false;
    typeahead.advanceKeys = [];
    typeahead.stopAdvance = false;
    typeahead.trigger_selection = () => false;
    typeahead.select_on_escape_condition = () => false;
    typeahead.maybeStopAdvance = () => {};
    typeahead.move = () => {
        typeahead._moved = true;
    };
    typeahead.lookup = () => {
        typeahead._looked_up = true;
    };
    typeahead.hide = () => {
        typeahead._hidden = true;
        return typeahead;
    };
    typeahead.select = () => {
        typeahead._selected = true;
        return typeahead;
    };
    typeahead._moved = false;
    typeahead._looked_up = false;
    typeahead._hidden = false;
    typeahead._selected = false;
    return typeahead;
}

function make_key_event(key, overrides = {}) {
    const {originalEvent: original_overrides, ...rest} = overrides;
    let prevented = false;
    return {
        key,
        preventDefault() {
            prevented = true;
        },
        is_prevented: () => prevented,
        ...rest,
        originalEvent: {
            isComposing: false,
            keyCode: 13,
            ...original_overrides,
        },
    };
}

run_test("is_ime_provider_input", () => {
    assert.ok(
        bootstrap_typeahead.is_ime_provider_input(
            make_key_event("Enter", {originalEvent: {isComposing: true, keyCode: 13}}),
            false,
        ),
    );
    assert.ok(
        bootstrap_typeahead.is_ime_provider_input(
            make_key_event("Enter", {originalEvent: {isComposing: false, keyCode: 229}}),
            false,
        ),
    );
    assert.ok(
        bootstrap_typeahead.is_ime_provider_input(
            make_key_event("Enter", {originalEvent: {isComposing: false, keyCode: 13}}),
            true,
        ),
    );
    assert.ok(
        !bootstrap_typeahead.is_ime_provider_input(
            make_key_event("Enter", {originalEvent: {isComposing: false, keyCode: 13}}),
            false,
        ),
    );
    assert.ok(!bootstrap_typeahead.is_ime_provider_input({key: "Enter"}, false));
});

run_test("keyup Enter during IME does not select", () => {
    const typeahead = make_stub_typeahead();

    const event_composing = make_key_event("Enter", {
        originalEvent: {isComposing: true, keyCode: 13},
    });
    typeahead.keyup(event_composing);
    assert.ok(!typeahead._selected);
    assert.ok(!event_composing.is_prevented());

    const event_229 = make_key_event("Enter", {
        originalEvent: {isComposing: false, keyCode: 229},
    });
    typeahead.keyup(event_229);
    assert.ok(!typeahead._selected);
    assert.ok(!event_229.is_prevented());
});

run_test(
    "compositionend clears ignore_next_enter_for_selection on next tick when no Enter arrives",
    () => {
        const typeahead = make_stub_typeahead();

        typeahead.compositionstart();
        assert.ok(typeahead.in_ime_composition);

        typeahead.compositionend();
        assert.ok(!typeahead.in_ime_composition);
        assert.ok(typeahead.ignore_next_enter_for_selection);
        assert.ok(typeahead.ignore_enter_timer !== undefined);
        assert.ok(typeahead._looked_up);

        // Non-Enter IME commits (e.g. Space/digit/mouse click) receive no Enter right
        // after compositionend; the timer clears the flag so a later Enter selects normally.
        clock.tick(0);
        assert.ok(!typeahead.ignore_next_enter_for_selection);
        assert.equal(typeahead.ignore_enter_timer, undefined);

        typeahead.keyup(make_key_event("Enter"));
        assert.ok(typeahead._selected);
    },
);

run_test("compositionend same-turn Enter does not select and cancels timer", () => {
    const typeahead = make_stub_typeahead();

    typeahead.compositionstart();
    typeahead.compositionend();
    assert.ok(typeahead.ignore_enter_timer !== undefined);

    typeahead.keyup(make_key_event("Enter"));
    assert.ok(!typeahead._selected);
    assert.ok(!typeahead.ignore_next_enter_for_selection);
    assert.equal(typeahead.ignore_enter_timer, undefined);

    typeahead.keyup(make_key_event("Enter"));
    assert.ok(typeahead._selected);
});

run_test("new compositionstart clears pending ignore_enter_timer", () => {
    const typeahead = make_stub_typeahead();

    typeahead.compositionstart();
    typeahead.compositionend();
    assert.ok(typeahead.ignore_next_enter_for_selection);
    assert.ok(typeahead.ignore_enter_timer !== undefined);

    typeahead.compositionstart();
    assert.ok(!typeahead.ignore_next_enter_for_selection);
    assert.equal(typeahead.ignore_enter_timer, undefined);
});

run_test("non-Enter key or click after compositionend allows next Enter to select", () => {
    const typeahead = make_stub_typeahead();

    typeahead.compositionstart();
    typeahead.compositionend();
    assert.ok(typeahead.ignore_next_enter_for_selection);

    typeahead.keyup(make_key_event(" ", {originalEvent: {isComposing: false, keyCode: 32}}));
    assert.ok(!typeahead.ignore_next_enter_for_selection);

    typeahead.keyup(make_key_event("Enter"));
    assert.ok(typeahead._selected);

    const typeahead2 = make_stub_typeahead();
    typeahead2.compositionstart();
    typeahead2.compositionend();
    assert.ok(typeahead2.ignore_next_enter_for_selection);
    typeahead2.element_click();
    assert.ok(!typeahead2.ignore_next_enter_for_selection);
});

run_test("lookup still runs during composition without preventDefault", () => {
    const typeahead = make_stub_typeahead();

    typeahead.compositionstart();
    const keyup_event = make_key_event("a", {
        originalEvent: {isComposing: true, keyCode: 229},
    });
    typeahead.keyup(keyup_event);
    assert.ok(typeahead._looked_up);
    assert.ok(!typeahead._selected);
    assert.ok(!keyup_event.is_prevented());
});

run_test("Tab, Escape, and arrows during IME do not select or hide", () => {
    const typeahead = make_stub_typeahead();
    typeahead.compositionstart();

    typeahead.keyup(make_key_event("Tab"));
    assert.ok(!typeahead._selected);

    typeahead.keyup(make_key_event("Escape"));
    assert.ok(!typeahead._selected);
    assert.ok(!typeahead._hidden);

    const arrow_event = make_key_event("ArrowDown");
    typeahead.keyup(arrow_event);
    assert.ok(!arrow_event.is_prevented());

    // After composition finishes, Escape hides when select_on_escape_condition is false,
    // and selects + hides when it is true; non-IME keydown respects trigger_selection=false.
    typeahead.compositionend();
    typeahead.keydown(make_key_event("a", {originalEvent: {isComposing: false, keyCode: 65}}));
    assert.ok(!typeahead._selected);

    typeahead.keyup(make_key_event("Escape"));
    assert.ok(!typeahead._selected);
    assert.ok(typeahead._hidden);

    typeahead._hidden = false;
    typeahead.shown = true;
    typeahead.select_on_escape_condition = () => true;
    typeahead.keyup(make_key_event("Escape"));
    assert.ok(typeahead._selected);
    assert.ok(typeahead._hidden);
});

run_test("keydown and keypress skip IME and confirming Enter", () => {
    const typeahead = make_stub_typeahead();
    typeahead.trigger_selection = () => true;

    const ime_keydown = make_key_event("Enter", {
        originalEvent: {isComposing: true, keyCode: 13},
    });
    typeahead.keydown(ime_keydown);
    assert.ok(!typeahead._selected);
    assert.ok(!typeahead._moved);

    typeahead.compositionstart();
    typeahead.compositionend();
    typeahead.keydown(make_key_event("Enter"));
    typeahead.keypress(make_key_event("Enter"));
    assert.ok(!typeahead._selected);
    assert.ok(!typeahead._moved);
    assert.ok(typeahead.ignore_next_enter_for_selection);

    // Non-Enter keydown clears ignore_next_enter_for_selection and runs normally.
    typeahead.keydown(
        make_key_event("ArrowDown", {originalEvent: {isComposing: false, keyCode: 40}}),
    );
    assert.ok(!typeahead.ignore_next_enter_for_selection);
    assert.ok(typeahead._selected);
    assert.ok(typeahead._moved);
});

run_test("reset_ime_state clears composition flags", () => {
    const typeahead = make_stub_typeahead();
    typeahead.in_ime_composition = true;
    typeahead.ignore_next_enter_for_selection = true;
    typeahead.reset_ime_state();
    assert.ok(!typeahead.in_ime_composition);
    assert.ok(!typeahead.ignore_next_enter_for_selection);
});
