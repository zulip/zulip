"use strict";

const assert = require("node:assert/strict");

const {make_realm} = require("./lib/example_realm.cjs");
const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");

const channel = mock_esm("../src/channel");
const loading = mock_esm("../src/loading");
const overlays = mock_esm("../src/overlays");

const message_edit_history = zrequire("message_edit_history");
const settings_config = zrequire("settings_config");
const {set_realm} = zrequire("state_data");

const realm = make_realm();
set_realm(realm);

run_test("can_view_message_history", ({override}) => {
    const policy_values = settings_config.message_edit_history_visibility_policy_values;
    const unedited_message = {};
    const locally_edited_message = {local_edit_timestamp: 123};
    const edited_message = {last_edit_timestamp: 123};
    const moved_message = {last_moved_timestamp: 123};

    for (const [policy, can_view_edited, can_view_moved] of [
        [policy_values.always, true, true],
        [policy_values.moves_only, false, true],
        [policy_values.never, false, false],
    ]) {
        override(realm, "realm_message_edit_history_visibility_policy", policy.code);
        assert.equal(message_edit_history.can_view_message_history(unedited_message), false);
        assert.equal(message_edit_history.can_view_message_history(locally_edited_message), false);
        assert.equal(
            message_edit_history.can_view_message_history(edited_message),
            can_view_edited,
        );
        assert.equal(message_edit_history.can_view_message_history(moved_message), can_view_moved);
    }
});

run_test("fetch_and_render_message_history", ({mock_template, override}) => {
    const policy_values = settings_config.message_edit_history_visibility_policy_values;
    override(loading, "make_indicator", noop);
    override(overlays, "any_active", () => true);
    let requested_url;
    channel.get = (opts) => {
        requested_url = opts.url;
    };
    let heading;
    mock_template("message_history_overlay.hbs", true, (data, html) => {
        heading = data.heading;
        return html;
    });

    for (const [policy, message, expected_heading] of [
        [policy_values.always, {id: 1, last_edit_timestamp: 123}, "Message edit history"],
        [policy_values.always, {id: 2, last_moved_timestamp: 123}, "Message move history"],
        [
            policy_values.always,
            {id: 3, last_edit_timestamp: 123, last_moved_timestamp: 456},
            "Message edit and move history",
        ],
        [
            policy_values.moves_only,
            {id: 4, last_edit_timestamp: 123, last_moved_timestamp: 456},
            "Message move history",
        ],
    ]) {
        override(realm, "realm_message_edit_history_visibility_policy", policy.code);
        message_edit_history.fetch_and_render_message_history(message);
        assert.equal(heading, `translated: ${expected_heading}`);
        assert.equal(requested_url, `/json/messages/${message.id}/history`);
    }
});
