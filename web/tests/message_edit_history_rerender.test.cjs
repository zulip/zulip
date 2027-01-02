"use strict";

// This uses the real jQuery, since zjquery can't replace the entries of
// the history overlay or track which one has focus.

const assert = require("node:assert/strict");

const {jQueryFactory} = require("jquery/factory");
const {JSDOM} = require("jsdom");

const {make_realm} = require("./lib/example_realm.cjs");
const {make_user} = require("./lib/example_user.cjs");
const {mock_esm, mock_jquery, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");

const {window} = new JSDOM(
    '<div id="message-edit-history-overlay-container"></div><button id="outside"></button>',
);
set_global("document", window.document);
set_global("HTMLElement", window.HTMLElement);
const $ = mock_jquery(jQueryFactory(window));

const channel = mock_esm("../src/channel");
mock_esm("../src/loading", {make_indicator: noop, destroy_indicator: noop});
const overlays = mock_esm("../src/overlays");
const scroll_util = mock_esm("../src/scroll_util");

const message_edit_history = zrequire("message_edit_history");
const message_store = zrequire("message_store");
const messages_overlay_ui = zrequire("messages_overlay_ui");
const people = zrequire("people");
const settings_config = zrequire("settings_config");
const {set_current_user, set_realm} = zrequire("state_data");
const {initialize_user_settings} = zrequire("user_settings");

const realm = make_realm();
set_realm(realm);
set_current_user({is_guest: false});
initialize_user_settings({user_settings: {}});

const iago = make_user({user_id: 5});
people.add_active_user(iago);

function make_history(num_edits) {
    const message_history = [
        {rendered_content: "<p>version 0</p>", timestamp: 1000, topic: "", user_id: iago.user_id},
    ];
    for (let i = 1; i <= num_edits; i += 1) {
        message_history.push({
            prev_content: `version ${i - 1}`,
            content_html_diff: `<p>version ${i}</p>`,
            timestamp: 1000 + i,
            topic: "",
            user_id: iago.user_id,
        });
    }
    return {message_history};
}

run_test("rerender history entries", ({override}) => {
    override(
        realm,
        "realm_message_edit_history_visibility_policy",
        settings_config.message_edit_history_visibility_policy_values.always.code,
    );
    const message = {id: 10, type: "private", is_stream: false, last_edit_timestamp: 1001};
    message_store.update_message_cache({type: "server_message", message});
    override(overlays, "any_active", () => true);
    override(overlays, "message_edit_history_open", () => true);
    let request;
    channel.get = (opts) => {
        request = opts;
    };
    let num_scrolls = 0;
    override(scroll_util, "scroll_element_into_container", () => {
        num_scrolls += 1;
    });

    const $boxes = () => $("#message-history-overlay .message-edit-message-info-box");
    function focus_entry(index) {
        messages_overlay_ui.activate_element($boxes()[index], {
            box_item_selector: "message-edit-message-info-box",
        });
    }
    function rerender(num_edits) {
        message_edit_history.maybe_rerender_overlay([message.id]);
        request.success(make_history(num_edits));
        assert.equal($boxes().length, num_edits + 1);
        assert.equal($boxes().filter(".active").length, 1);
    }

    // Opening the overlay focuses the first entry and scrolls to it.
    message_edit_history.fetch_and_render_message_history(message);
    request.success(make_history(2));
    assert.equal($boxes().length, 3);
    assert.equal(document.activeElement, $boxes()[0]);
    assert.equal(num_scrolls, 1);

    // Rerendering keeps focus on the same entry, without scrolling to it.
    focus_entry(1);
    rerender(3);
    assert.equal($boxes().last().text().includes("version 3"), true);
    assert.equal(document.activeElement, $boxes()[1]);
    assert.ok($boxes().eq(1).hasClass("active"));

    // If the user clicked outside the entries, the active entry stays
    // active, so that the arrow keys resume from it, but doesn't take
    // focus.
    $("#outside")[0].focus();
    rerender(4);
    assert.equal(document.activeElement, $("#outside")[0]);
    assert.ok($boxes().eq(1).hasClass("active"));

    // If the focused entry is gone, the first entry gets focus.
    focus_entry(4);
    rerender(1);
    assert.equal(document.activeElement, $boxes()[0]);
    assert.equal(num_scrolls, 1);
});
