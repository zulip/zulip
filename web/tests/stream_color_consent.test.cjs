"use strict";

const assert = require("node:assert/strict");

const {clock, mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const dialog_widget = mock_esm("../src/dialog_widget");
mock_esm("../src/i18n", {
    $t: ({defaultMessage}) => defaultMessage,
    $t_html: ({defaultMessage}) => defaultMessage,
});
const modals = mock_esm("../src/modals", {close_if_open() {}});
const stream_color_events = mock_esm("../src/stream_color_events", {
    update_stream_color() {},
});
const stream_data = mock_esm("../src/stream_data", {subscribed_subs: () => []});
const stream_settings_api = mock_esm("../src/stream_settings_api", {
    set_default_color_decision() {},
});
const sub_store = mock_esm("../src/sub_store", {get: () => undefined});
const ui_report = mock_esm("../src/ui_report", {error() {}});

const stream_color_consent = zrequire("../src/stream_color_consent");

run_test("pending color consent is restored and handled", ({override}) => {
    const sub = {
        color: "#123456",
        name: "design",
        pending_color: "#abcdef",
        stream_id: 123,
    };
    override(stream_data, "subscribed_subs", () => [sub]);

    let launch_config;
    let launch_count = 0;
    override(dialog_widget, "launch", (config) => {
        launch_config = config;
        launch_count += 1;
        return "stream-default-color-consent";
    });

    stream_color_consent.initialize();
    clock.tick(1000);

    assert.equal(launch_count, 1);
    assert.equal(launch_config.hide_footer, true);
    assert.equal(launch_config.close_on_overlay_click, false);
    assert.ok(launch_config.modal_content_html.includes("#123456"));
    assert.ok(launch_config.modal_content_html.includes("#abcdef"));
    assert.ok(launch_config.modal_content_html.includes("Use new default"));
    assert.ok(launch_config.modal_content_html.includes("Keep current color"));

    const $dialog = $.create("#stream-color-consent-test");
    $dialog.set_find_results(".modal__close", []);
    const use_default_button = $.create(".use-default-button").addClass(
        "stream-default-color-consent-choice stream-default-color-consent-use-default",
    );
    const keep_current_button = $.create(".keep-current-button").addClass(
        "stream-default-color-consent-choice stream-default-color-consent-keep-current",
    );
    const $error = $.create("#dialog-error");
    $dialog.set_find_results(".stream-default-color-consent-choice", [
        use_default_button.get(0),
        keep_current_button.get(0),
    ]);
    $dialog.set_find_results("#dialog_error", [$error.get(0)]);
    launch_config.post_render("stream-color-consent-test");

    const decisions = [];
    override(stream_settings_api, "set_default_color_decision", (stream_id, decision, options) => {
        decisions.push({stream_id, decision, options});
    });
    override(sub_store, "get", () => sub);
    override(stream_color_events, "update_stream_color", (subscription, color) => {
        subscription.color = color;
    });
    let close_count = 0;
    override(modals, "close_if_open", () => {
        close_count += 1;
        launch_config.on_hidden();
    });
    let error_count = 0;
    override(ui_report, "error", () => {
        error_count += 1;
    });

    const click_handler = $dialog.get_on_handler(
        "click",
        ".stream-default-color-consent-choice",
    );
    click_handler({currentTarget: keep_current_button.get(0)});
    assert.equal(decisions[0].decision, "keep_current");
    decisions[0].options.success();
    assert.equal(sub.pending_color, null);
    assert.equal(sub.color, "#123456");
    assert.equal(close_count, 1);

    // A later pending event opens a fresh prompt. A failed request keeps the
    // proposal in local state and reports the error for retry.
    stream_color_consent.update_pending_color(sub, "#fedcba");
    const next_launch_config = launch_config;
    const $next_dialog = $.create("#stream-color-consent-retry-test");
    $next_dialog.set_find_results(".modal__close", []);
    $next_dialog.set_find_results(".stream-default-color-consent-choice", [
        use_default_button.get(0),
        keep_current_button.get(0),
    ]);
    $next_dialog.set_find_results("#dialog_error", [$error.get(0)]);
    next_launch_config.post_render("stream-color-consent-retry-test");
    const next_click_handler = $next_dialog.get_on_handler(
        "click",
        ".stream-default-color-consent-choice",
    );
    next_click_handler({currentTarget: use_default_button.get(0)});
    assert.equal(decisions[1].decision, "use_default");
    decisions[1].options.error({status: 500});
    assert.equal(sub.pending_color, "#fedcba");
    assert.equal(error_count, 1);
    next_click_handler({currentTarget: use_default_button.get(0)});
    stream_color_consent.note_subscription_color_update(sub);
    sub.color = "#123abc";
    decisions[2].options.success();
    assert.equal(sub.pending_color, null);
    assert.equal(sub.color, "#123abc");

    // When no newer color event arrives, accepting the default updates the
    // current session immediately on the successful response.
    stream_color_consent.update_pending_color(sub, "#998877");
    const final_dialog_config = launch_config;
    const $final_dialog = $.create("#stream-color-consent-final-test");
    $final_dialog.set_find_results(".modal__close", []);
    $final_dialog.set_find_results(".stream-default-color-consent-choice", [
        use_default_button.get(0),
        keep_current_button.get(0),
    ]);
    $final_dialog.set_find_results("#dialog_error", [$error.get(0)]);
    final_dialog_config.post_render("stream-color-consent-final-test");
    const final_click_handler = $final_dialog.get_on_handler(
        "click",
        ".stream-default-color-consent-choice",
    );
    final_click_handler({currentTarget: use_default_button.get(0)});
    decisions[3].options.success();
    assert.equal(sub.color, "#998877");
    assert.equal(sub.pending_color, null);
});