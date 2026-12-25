"use strict";

const assert = require("node:assert/strict");

const Handlebars = require("handlebars/runtime.js");

const {make_realm} = require("./lib/example_realm.cjs");
const {make_user} = require("./lib/example_user.cjs");
const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {noop, run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const banners = mock_esm("../src/banners", {
    open: noop,
    open_and_close: noop,
});
const channel = mock_esm("../src/channel", {
    get: noop,
    post: noop,
    xhr_error_message: noop,
});
const components = mock_esm("../src/components", {
    toggle: noop,
});
const dialog_widget = mock_esm("../src/dialog_widget", {
    close: noop,
    hide_dialog_spinner: noop,
    launch: noop,
    show_dialog_spinner: noop,
});

const settings_exports = zrequire("settings_exports");
const {set_current_user, set_realm} = zrequire("state_data");
const {initialize_user_settings} = zrequire("user_settings");

set_current_user(make_user({is_owner: false}));
set_realm(make_realm({realm_owner_full_content_access: false}));
initialize_user_settings({user_settings: {}});

run_test("start_export uses shared banners for success and error", ({mock_template, override}) => {
    override(components, "toggle", () => ({
        get: () => ({prependTo: noop}),
        goto: noop,
    }));
    override(channel, "get", noop);
    override(channel, "xhr_error_message", (message, xhr) =>
        xhr.responseJSON
            ? `${message}: ${Handlebars.escapeExpression(xhr.responseJSON.msg)}`
            : message,
    );

    settings_exports.set_up();

    mock_template("start_export_modal.hbs", true, (_data, html) => {
        assert.ok(html.includes('id="export_type"'));
        return html;
    });

    let launch_opts;
    override(dialog_widget, "launch", (opts) => {
        launch_opts = opts;
    });

    let close_calls = 0;
    let hide_spinner_calls = 0;
    override(dialog_widget, "close", () => {
        close_calls += 1;
    });
    override(dialog_widget, "hide_dialog_spinner", () => {
        hide_spinner_calls += 1;
    });

    const click_handler = $("#start-export-button").get_on_handler("click");
    click_handler({preventDefault: noop, stopPropagation: noop});
    assert.ok(launch_opts !== undefined);

    $("select:not([multiple])#export_type").val("public");

    let post_opts;
    override(channel, "post", (opts) => {
        post_opts = opts;
    });

    const $export_status_banner = $("#export-status-banner");
    const open_and_close_calls = [];
    override(banners, "open_and_close", (banner, $container, remove_after) => {
        open_and_close_calls.push({banner, $container, remove_after});
    });

    const open_calls = [];
    override(banners, "open", (banner, $container) => {
        open_calls.push({banner, $container});
        return $("<banner-stub>");
    });

    launch_opts.on_click();
    assert.equal(post_opts.url, "/json/export/realm");
    assert.deepEqual(post_opts.data, {export_type: "public"});

    post_opts.success();
    assert.equal(hide_spinner_calls, 1);
    assert.equal(close_calls, 1);
    assert.equal(open_and_close_calls.length, 1);
    assert.deepEqual(open_and_close_calls[0].banner, {
        intent: "success",
        label: "translated: Export started. Check back in a few minutes.",
        buttons: [],
        close_button: false,
    });
    assert.equal(open_and_close_calls[0].$container[0], $export_status_banner[0]);
    assert.equal(open_and_close_calls[0].remove_after, 4000);

    post_opts.error({
        status: 400,
        responseJSON: {msg: "Cannot export <private> & restricted"},
    });
    assert.equal(hide_spinner_calls, 2);
    assert.equal(close_calls, 2);
    assert.equal(open_calls.length, 1);
    assert.equal(open_calls[0].banner.intent, "danger");
    assert.ok(open_calls[0].banner.label instanceof Handlebars.SafeString);
    assert.equal(
        open_calls[0].banner.label.toString(),
        "translated: Export failed: Cannot export &lt;private&gt; &amp; restricted",
    );
    assert.deepEqual(open_calls[0].banner.buttons, []);
    assert.equal(open_calls[0].banner.close_button, false);
    assert.equal(open_calls[0].$container[0], $export_status_banner[0]);

    post_opts.error({status: 500});
    assert.equal(open_calls.length, 2);
    assert.equal(open_calls[1].banner.label.toString(), "translated: Export failed");
});
