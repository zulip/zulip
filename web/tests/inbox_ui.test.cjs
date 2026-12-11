"use strict";

const assert = require("node:assert/strict");

const {JSDOM} = require("jsdom");

const render_inbox_view = require("../templates/inbox_view/inbox_view.hbs");

const {clock, mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {noop, run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

set_global("document", "document-stub");

const {initialize_user_settings} = zrequire("user_settings");

const user_settings = {};
initialize_user_settings({user_settings});

mock_esm("../src/compose_actions", {
    register_compose_cancel_hook: noop,
});
const compose_closed_ui = mock_esm("../src/compose_closed_ui", {
    set_standard_text_for_reply_button: noop,
});
mock_esm("../src/topic_list", {
    TopicListWidget: class {},
});

zrequire("inputs");
const shared_clear_handler = $("body").get_on_handler(
    "click",
    ".filter-input .input-close-filter-button",
);

const inbox_ui = zrequire("inbox_ui");

run_test("inbox filter input and clear button accessible names", () => {
    const html = render_inbox_view({
        INBOX_SEARCH_ID: "inbox-search",
        search_val: "",
        unknown_channel: false,
        normal_view: false,
        show_channel_folder_toggle: false,
    });
    const doc = new JSDOM(html).window.document;

    const search_input = doc.querySelector("#inbox-search");
    assert.ok(search_input !== null);
    assert.equal(search_input.getAttribute("aria-label"), "translated: Filter inbox");
    assert.equal(search_input.getAttribute("placeholder"), "translated: Filter");

    const clear_button = doc.querySelector(
        ":scope .inbox-search-wrapper .input-close-filter-button",
    );
    assert.ok(clear_button !== null);
    assert.equal(clear_button.getAttribute("type"), "button");
    assert.equal(clear_button.getAttribute("aria-label"), "translated: Clear filter");

    const clear_icon = clear_button.querySelector("i.zulip-icon-close");
    assert.ok(clear_icon !== null);
    assert.equal(clear_icon.getAttribute("aria-hidden"), "true");
});

run_test("clearing inbox search restores focus to #inbox-search synchronously", ({override}) => {
    inbox_ui.initialize({hide_other_views: noop});

    const inbox_clear_handler = $("body").get_on_handler(
        "click",
        ".inbox-search-wrapper .input-close-filter-button",
    );
    const inbox_input_handler = $("body").get_on_handler("input", "#inbox-search");

    const $input = $("#inbox-search").val("meeting");
    $input.set_matches(".input-element", true);
    $input.on("input", inbox_input_handler);
    $input.trigger("focus");
    assert.equal($input.is_focused(), true);
    assert.equal(inbox_ui.current_navigated_id, undefined);

    const $clear_button = $.create("inbox-clear-button");
    $clear_button.set_prev($input);

    let reply_button_reset_count = 0;
    override(compose_closed_ui, "set_standard_text_for_reply_button", () => {
        reply_button_reset_count += 1;
    });

    shared_clear_handler.call($clear_button[0], {});
    assert.equal($input.val(), "");
    assert.equal($input.is_focused(), false);
    assert.equal(inbox_ui.current_navigated_id, undefined);

    inbox_clear_handler.call($clear_button[0], {});
    assert.equal($input.is_focused(), true);
    assert.equal(inbox_ui.current_navigated_id, "inbox-search");
    assert.equal(reply_button_reset_count, 1);

    clock.tick(300);
    assert.equal($input.is_focused(), true);
    assert.equal(inbox_ui.current_navigated_id, "inbox-search");
});
