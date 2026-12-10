"use strict";

const assert = require("node:assert/strict");

const {make_realm} = require("./lib/example_realm.cjs");
const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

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
