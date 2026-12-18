"use strict";

const assert = require("node:assert/strict");

const {clock, mock_esm, zrequire} = require("./lib/namespace.cjs");
const {noop, run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const loading = mock_esm("../src/loading", {
    make_indicator: noop,
});

const banners = mock_esm("../src/banners", {open: noop, open_and_close: noop});
const ui_report = mock_esm("../src/ui_report", {error: noop, success: noop});
const settings_ui = zrequire("settings_ui");

run_test("settings save failure uses the shared banner", ({override}) => {
    const $banner_container = $("#banner-container");
    const xhr = {status: 400, responseJSON: {msg: "Cannot save <folder>"}};
    const shown_banners = [];
    let restored = false;

    override(banners, "open", (banner, $container) => {
        assert.equal($container, $banner_container);
        shown_banners.push([banner.intent, banner.loading, String(banner.label)]);
    });

    settings_ui.do_settings_change(
        ({error}) => error(xhr),
        "/json/channel_folders",
        {},
        $banner_container,
        {
            use_banner: true,
            error_continuation(response) {
                assert.equal(response, xhr);
                restored = true;
            },
        },
    );

    assert.deepEqual(shown_banners, [
        ["success", true, settings_ui.strings.saving],
        ["danger", undefined, `${settings_ui.strings.failure_html}: Cannot save &lt;folder&gt;`],
    ]);
    assert.ok(restored);
});

run_test("settings save success uses a temporary shared banner", ({override}) => {
    const $banner_container = $("#banner-container");
    let pending_banner;
    let shown_label;

    override(
        banners,
        "open",
        (banner, $container) => {
            assert.equal($container, $banner_container);
            pending_banner = [banner.intent, banner.loading, banner.label];
        },
        {unused: false},
    );
    override(
        banners,
        "open_and_close",
        (banner, $container, duration) => {
            assert.equal(banner.intent, "success");
            assert.equal($container, $banner_container);
            assert.equal(duration, 1000);
            shown_label = String(banner.label);
        },
        {unused: false},
    );

    settings_ui.do_settings_change(
        ({success}) => success({}),
        "/json/channel_folders",
        {},
        $banner_container,
        {use_banner: true},
    );
    assert.deepEqual(pending_banner, ["success", true, settings_ui.strings.saving]);
    assert.equal(shown_label, undefined);
    clock.tick(500);
    assert.equal(shown_label, settings_ui.strings.success_html);
});

run_test("an earlier save does not replace the latest banner", ({override}) => {
    const $banner_container = $("#banner-container");
    const shown_intents = [];
    const options = {use_banner: true};

    override(banners, "open", (banner) => {
        shown_intents.push(banner.intent);
    });
    override(banners, "open_and_close", assert.fail, {unused: false});

    settings_ui.do_settings_change(
        ({success}) => success({}),
        "/json/channel_folders",
        {},
        $banner_container,
        options,
    );
    settings_ui.do_settings_change(
        ({error}) => error({status: 500}),
        "/json/channel_folders",
        {},
        $banner_container,
        options,
    );
    clock.tick(500);

    assert.deepEqual(shown_intents, ["success", "success", "danger"]);
});

run_test("settings without a banner container keep the legacy error", ({override}) => {
    const $spinner = $("#spinner");
    const xhr = {status: 500};
    override(loading, "make_indicator", ($container, {text}) => {
        assert.equal($container, $spinner);
        assert.equal(text, settings_ui.strings.saving);
    });
    override(ui_report, "error", (label, response, $container) => {
        assert.equal(label, settings_ui.strings.failure_html);
        assert.equal(response, xhr);
        assert.equal($container, $spinner);
    });

    settings_ui.do_settings_change(({error}) => error(xhr), "/json/settings", {}, $spinner);
});
