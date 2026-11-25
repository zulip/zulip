"use strict";

const assert = require("node:assert/strict");

const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const browser_history = mock_esm("../src/browser_history");
const components = mock_esm("../src/components");
mock_esm("../src/popovers", {hide_all: noop});
mock_esm("../src/scroll_util", {reset_scrollbar: noop});
mock_esm("../src/settings_components", {resize_textareas_in_section: noop});
const settings_sections = mock_esm("../src/settings_sections");

const settings_panel_menu = zrequire("settings_panel_menu");

// The organization settings sidebar of a non-admin, which (unlike an
// admin's) has no "profile-field-settings" section.
const sections = [
    ["organization-profile", "Organization profile"],
    ["bots", "Bots"],
];

function make_org_settings_menu({override}) {
    const toggler_gotos = [];
    override(components, "toggle", () => ({
        get: noop,
        register_event_handlers: noop,
        goto(key) {
            toggler_gotos.push(key);
        },
    }));

    const $main_elem = $.create(".org-settings-list");
    const $lis = [];
    for (const [section, header_text] of sections) {
        const $li = $.create(`.org-settings-list li[data-section='${section}']`);
        $li.attr("data-section", section);
        $li.set_matches("li", true);
        $lis.push($li);
        $main_elem.set_find_results(`li[data-section='${section}']`, $li);

        const $text = $.create(`.org-settings-list [data-section='${section}'] .text`);
        $text.text(header_text);
        $main_elem.set_find_results(`[data-section='${section}'] .text`, $text);

        $(".organization-box").set_find_results(
            `.settings-section[data-name='${section}']`,
            $.create(`.settings-section[data-name='${section}']`),
        );
    }
    $main_elem.set_children($lis.map(($li) => $li[0]));
    $main_elem.set_find_results("li[data-section='profile-field-settings']", []);
    $main_elem.set_find_results("[data-section='profile-field-settings'] .text", []);

    $("#admin-bot-list").set_find_results(".tab-switcher", [$.create(".tab-switcher")[0]]);
    $("#settings_overlay_container").set_find_results(".right", []);
    $("#settings_overlay_container").set_find_results(".settings-header.mobile", []);
    $(".organization-box").set_find_results("textarea", []);

    const menu = new settings_panel_menu.SettingsPanelMenu({
        $main_elem,
        hash_prefix: "organization/",
    });
    return {menu, toggler_gotos};
}

run_test("inaccessible section falls back to previous section", ({override}) => {
    const {menu, toggler_gotos} = make_org_settings_menu({override});
    const loaded_sections = [];
    override(settings_sections, "load_settings_section", (section) => {
        loaded_sections.push(section);
    });

    menu.activate_section_or_default("bots", "all-bots");
    assert.equal(menu.get_current_tab(), "bots");

    // Mimic hashchange.ts, which computes the settings tab for the
    // requested section before calling activate_section_or_default.
    menu.activate_section_or_default(
        "profile-field-settings",
        menu.get_settings_tab("profile-field-settings"),
    );

    assert.equal(menu.get_current_tab(), "bots");
    assert.deepEqual(toggler_gotos, ["all-bots", "all-bots"]);
    assert.deepEqual(loaded_sections, ["bots", "bots"]);
});

run_test("inaccessible section on launch falls back to first section", ({override}) => {
    const {menu} = make_org_settings_menu({override});
    const loaded_sections = [];
    override(settings_sections, "load_settings_section", (section) => {
        loaded_sections.push(section);
    });
    const hashes = [];
    override(browser_history, "update_hash_internally_if_required", (hash) => {
        hashes.push(hash);
    });

    // Mimic admin.launch, which stores the requested section before the
    // menu is shown.
    menu.set_current_tab("profile-field-settings");
    menu.activate_section_or_default(menu.get_current_tab(), undefined);

    assert.equal(menu.get_current_tab(), "organization-profile");
    assert.deepEqual(loaded_sections, ["organization-profile"]);
    assert.deepEqual(hashes, ["#organization/organization-profile"]);
});
