"use strict";

const assert = require("node:assert/strict");

const {make_realm} = require("./lib/example_realm.cjs");
const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const channel = mock_esm("../src/channel");
const loading = mock_esm("../src/loading");
const overlays = mock_esm("../src/overlays");

const message_edit_history = zrequire("message_edit_history");
const message_store = zrequire("message_store");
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
    const edited_message_with_edit_history_disabled = {
        last_edit_timestamp: 123,
        edit_history_disabled: true,
    };
    const moved_message_with_edit_history_disabled = {
        last_moved_timestamp: 123,
        edit_history_disabled: true,
    };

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
        assert.equal(
            message_edit_history.can_view_message_history(
                edited_message_with_edit_history_disabled,
            ),
            false,
        );
        assert.equal(
            message_edit_history.can_view_message_history(moved_message_with_edit_history_disabled),
            can_view_moved,
        );
    }
});

run_test("shows_content_edit_history", ({override}) => {
    const policy_values = settings_config.message_edit_history_visibility_policy_values;
    const message = {};
    const message_with_edit_history_disabled = {edit_history_disabled: true};

    for (const [policy, shows_content_edits] of [
        [policy_values.always, true],
        [policy_values.moves_only, false],
        [policy_values.never, false],
    ]) {
        override(realm, "realm_message_edit_history_visibility_policy", policy.code);
        assert.equal(message_edit_history.shows_content_edit_history(message), shows_content_edits);
        assert.equal(
            message_edit_history.shows_content_edit_history(message_with_edit_history_disabled),
            false,
        );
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
        [
            policy_values.always,
            {
                id: 5,
                last_edit_timestamp: 123,
                last_moved_timestamp: 456,
                edit_history_disabled: true,
            },
            "Message move history",
        ],
    ]) {
        override(realm, "realm_message_edit_history_visibility_policy", policy.code);
        message_edit_history.fetch_and_render_message_history(message);
        assert.equal(heading, `translated: ${expected_heading}`);
        assert.equal(requested_url, `/json/messages/${message.id}/history`);
    }
});

run_test("maybe_rerender_overlay", ({override}) => {
    const policy_values = settings_config.message_edit_history_visibility_policy_values;
    override(realm, "realm_message_edit_history_visibility_policy", policy_values.always.code);
    message_store.update_message_cache({
        type: "server_message",
        message: {id: 10, last_edit_timestamp: 123},
    });
    $("#message-edit-history-overlay-container").attr("data-message-id", "10");
    const requests = [];
    channel.get = (opts) => {
        requests.push(opts);
    };

    override(overlays, "message_edit_history_open", () => false);
    message_edit_history.maybe_rerender_overlay([10]);
    assert.equal(requests.length, 0);

    override(overlays, "message_edit_history_open", () => true);
    message_edit_history.maybe_rerender_overlay([11]);
    assert.equal(requests.length, 0);

    message_edit_history.maybe_rerender_overlay([9, 10]);
    message_edit_history.maybe_rerender_overlay([10]);
    assert.deepEqual(
        requests.map((request) => request.url),
        ["/json/messages/10/history", "/json/messages/10/history"],
    );

    // Responses to the earlier request are ignored, and so are any
    // responses after the overlay is closed; rendering them would fail
    // with these empty responses.
    requests[0].success({});
    requests[0].error({});
    override(overlays, "message_edit_history_open", () => false);
    requests[1].success({});
    requests[1].error({});

    // The overlay closes if the message's history can't be viewed
    // anymore.
    let closed_overlay;
    override(overlays, "message_edit_history_open", () => true);
    override(overlays, "close_overlay", (name) => {
        closed_overlay = name;
    });
    override(realm, "realm_message_edit_history_visibility_policy", policy_values.moves_only.code);
    message_edit_history.maybe_rerender_overlay([10]);
    assert.equal(closed_overlay, "message_edit_history");
    assert.equal(requests.length, 2);

    // With edit history disabled, that depends on whether the message
    // was moved.
    override(realm, "realm_message_edit_history_visibility_policy", policy_values.always.code);
    const message = message_store.get(10);
    message.edit_history_disabled = true;
    closed_overlay = undefined;
    message_edit_history.maybe_rerender_overlay([10]);
    assert.equal(closed_overlay, "message_edit_history");
    assert.equal(requests.length, 2);

    message.last_moved_timestamp = 456;
    closed_overlay = undefined;
    message_edit_history.maybe_rerender_overlay([10]);
    assert.equal(closed_overlay, undefined);
    assert.equal(requests.length, 3);
});
