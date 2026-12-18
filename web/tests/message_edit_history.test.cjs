"use strict";

const assert = require("node:assert/strict");

const {make_realm} = require("./lib/example_realm.cjs");
const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {noop, run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const channel = mock_esm("../src/channel");
mock_esm("../src/loading", {make_indicator: noop, destroy_indicator: noop});
const message_lists = mock_esm("../src/message_lists");
const messages_overlay_ui = mock_esm("../src/messages_overlay_ui");
mock_esm("../src/overlays", {
    any_active: () => false,
    open_overlay: noop,
    message_edit_history_open: () => true,
});
mock_esm("../src/people", {get_user_by_id_assert_valid: () => ({full_name: "Alice"})});
const {set_realm} = zrequire("state_data");
mock_esm("../src/timerender", {get_full_datetime: () => "same second"});

const message_edit_history = zrequire("message_edit_history");

run_test("entries_with_identical_timestamps", ({mock_template}) => {
    set_realm(make_realm());
    message_lists.current = {
        view: {message_containers: new Map([[1, {moved: false, edited: true}]])},
    };
    let success;
    channel.get = (options) => {
        success = options.success;
    };
    mock_template("message_history_overlay.hbs", false, () => "<history-overlay>");
    let entry_ids;
    mock_template("message_edit_history.hbs", true, (_data, html) => {
        entry_ids = html
            .matchAll(/data-message-edit-history-id="([^"]+)"/g)
            .map((match) => match[1])
            .toArray();
        assert.deepEqual(entry_ids, ["0", "1"]);
        return "<history-rows>";
    });
    const $empty = $.create(".empty-history-elements", {elements: []});
    $("#message-history-overlay").set_find_results(".rendered_markdown", $empty);
    $("#message-history-overlay").set_find_results("img.image-loading-placeholder", $empty);
    let focused_id;
    messages_overlay_ui.set_initial_element = (id) => {
        focused_id = id;
    };

    message_edit_history.fetch_and_render_message_history({id: 1, is_stream: false});
    success({
        message_history: [
            {timestamp: 100, topic: "", user_id: 1, rendered_content: "original"},
            {
                timestamp: 100,
                topic: "",
                user_id: 1,
                prev_content: "original",
                content_html_diff: "edited",
            },
        ],
    });
    assert.equal(focused_id, entry_ids[0]);
});
