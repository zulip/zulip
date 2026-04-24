"use strict";

const assert = require("node:assert/strict");

const {set_global, with_overrides, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const navigator = {};
set_global("navigator", navigator);

const {initialize_user_settings} = zrequire("user_settings");

const user_settings = {};
initialize_user_settings({user_settings});

/*
    Note that the test runner automatically registers
    all of our handlers.
*/

run_test("and", () => {
    const args = {
        last: true,
    };

    const html = require("./templates/and.hbs")(args);
    assert.equal(html, "<p>empty and</p>\n<p>last and</p>\n\n");
});

run_test("or", () => {
    const args = {
        last: true,
    };

    const html = require("./templates/or.hbs")(args);
    assert.equal(html, "\n<p>last or</p>\n<p>true or</p>\n");
});

run_test("map_entries", () => {
    const html = require("./templates/map_entries.hbs")({
        m: new Map([
            ["a", "b"],
            ["c", "d"],
        ]),
    });
    assert.equal(html, "a:b\nc:d\n");
});

run_test("object_entries", () => {
    const html = require("./templates/object_entries.hbs")({
        o: {a: "b", c: "d"},
    });
    assert.equal(html, "a:b\nc:d\n");
});

run_test("object_values", () => {
    const html = require("./templates/object_values.hbs")({
        o: {a: "b", c: "d"},
    });
    assert.equal(html, "b\nd\n");
});

run_test("rendered_markdown", () => {
    const html = require("./templates/rendered_markdown.hbs")();
    const expected_html =
        '<a href="http://example.com" target="_blank" rel="noopener noreferrer" title="http://example.com/">good</a>\n';
    assert.equal(html, expected_html);
});

run_test("numberFormat", () => {
    const args = {
        number: 1000000,
    };

    const html = require("./templates/numberFormat.hbs")(args);
    assert.equal(html, "1,000,000\n");
});

run_test("loading_shimmer_width_class", () => {
    const template = require("./templates/loading_shimmer_width_class.hbs");
    assert.equal(template({user_id: 40}), "loading-shimmer-width-0\n");
    assert.equal(template({user_id: 42}), "loading-shimmer-width-2\n");
    assert.equal(template({user_id: 44}), "loading-shimmer-width-4\n");
    assert.equal(template({user_id: 45}), "loading-shimmer-width-0\n");
});

run_test("user_full_name placeholder", () => {
    const args = {
        is_placeholder_user: true,
        is_hidden: false,
        shimmer_width_class: "loading-shimmer-width-2",
    };

    const html = require("../templates/user_full_name.hbs")(args);
    assert.equal(
        html,
        '<span class="user-name"><span class="loading-shimmer loading-shimmer-width-2"></span></span>\n',
    );
});

run_test("presence_row placeholder", () => {
    const template = require("../templates/presence_row.hbs");
    for (const user_list_style of [
        {COMPACT: true, WITH_STATUS: false, WITH_AVATAR: false},
        {COMPACT: false, WITH_STATUS: true, WITH_AVATAR: false},
        {COMPACT: false, WITH_STATUS: false, WITH_AVATAR: true},
    ]) {
        const html = template({
            href: "#narrow/dm/42-Loading",
            name: "Loading…",
            user_id: 42,
            is_current_user: false,
            is_placeholder_user: true,
            num_unread: 0,
            profile_picture: "/avatar/42",
            user_circle_class: "user-circle-offline",
            status_emoji_info: undefined,
            status_text: undefined,
            has_status_text: false,
            user_list_style,
            should_add_guest_user_indicator: false,
            is_unsubscribed_participant: false,
        });
        assert.ok(html.includes('<span class="loading-shimmer loading-shimmer-width-2">'));
        assert.ok(!html.includes("Loading…</span>"));
    }
});

run_test("user_names_with_loading_state", () => {
    const args = {
        users: [
            {user_id: 1, name: "Alice", is_full_name_loading: false},
            {user_id: 42, name: "Loading…", is_full_name_loading: true},
        ],
        use_long_list_style: true,
    };

    const html = require("../templates/user_names_with_loading_state.hbs")(args);
    assert.equal(html, 'Alice and <span class="loading-shimmer loading-shimmer-width-2"></span>');
});

run_test("tooltip_hotkey_hints", () => {
    const args = {
        hotkey_one: "Ctrl",
        hotkey_two: "C",
    };

    const html = require("./templates/tooltip_hotkey_hints.hbs")(args);
    const expected_html = `<span class="tooltip-hotkey-hints"><span class="tooltip-hotkey-hint">${args.hotkey_one}</span><span class="tooltip-hotkey-hint">${args.hotkey_two}</span></span>\n`;
    assert.equal(html, expected_html);
});

run_test("popover_hotkey_hints", () => {
    const args = {
        hotkey_one: "Ctrl",
        hotkey_two: "[",
    };

    const html = require("./templates/popover_hotkey_hints.hbs")(args);
    const expected_html = `<span class="popover-menu-hotkey-hints"><span class="popover-menu-hotkey-hint">${args.hotkey_one}</span><span class="popover-menu-hotkey-hint">${args.hotkey_two}</span></span>\n`;
    assert.equal(html, expected_html);
});

run_test("popover_hotkey_hints mac command", () => {
    const args = {
        hotkey_one: "Ctrl",
        hotkey_two: "[",
    };

    with_overrides(({override}) => {
        override(navigator, "platform", "MacIntel");
        const html = require("./templates/popover_hotkey_hints.hbs")(args);
        const expected_html =
            '<span class="popover-menu-hotkey-hints"><span class="popover-menu-hotkey-hint"><i class="zulip-icon zulip-icon-mac-command" aria-hidden="true"></i></span><span class="popover-menu-hotkey-hint">[</span></span>\n';
        assert.equal(html, expected_html);
    });
});

run_test("popover_hotkey_hints_shift_hotkey", () => {
    const args = {
        hotkey_one: "Shift",
        hotkey_two: "V",
    };

    const html = require("./templates/popover_hotkey_hints.hbs")(args);
    args.hotkey_one = "⇧"; // adjust_shift_hotkey
    const expected_html = `<span class="popover-menu-hotkey-hints popover-contains-shift-hotkey" data-hotkey-hints="${args.hotkey_one},${args.hotkey_two}"><span class="popover-menu-hotkey-hint">${args.hotkey_one}</span><span class="popover-menu-hotkey-hint">${args.hotkey_two}</span></span>\n`;
    assert.equal(html, expected_html);
});

run_test("list_each", ({override}) => {
    assert.equal(
        require("./templates/list_each.hbs")({stuff: [{name: "x"}, {name: "y"}, {name: "z"}]}),
        `\
<b>x</b>, <b>y</b>, and <b>z</b>
<b>x</b> <b>y</b> <b>z</b>
`,
    );
    assert.equal(
        require("./templates/list_each.hbs")({stuff: []}),
        `\
empty

`,
    );
    override(user_settings, "default_language", "zh-Hans");
    assert.equal(
        require("./templates/list_each.hbs")({stuff: [{name: "水"}, {name: "粥"}, {name: "粥"}]}),
        `\
<b>水</b>、<b>粥</b>和<b>粥</b>
<b>水</b><b>粥</b><b>粥</b>
`,
    );
});
