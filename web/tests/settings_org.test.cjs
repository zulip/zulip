"use strict";

const assert = require("node:assert/strict");

const {make_realm} = require("./lib/example_realm.cjs");
const {$t} = require("./lib/i18n.cjs");
const {mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const realm_icon = mock_esm("../src/realm_icon");

const channel = mock_esm("../src/channel");

mock_esm("../src/csrf", {csrf_token: "token-stub"});
mock_esm("../src/loading", {
    make_indicator: noop,
    destroy_indicator: noop,
});
mock_esm("../src/settings_banner", {set_up_upgrade_banners: noop});
mock_esm("../src/buttons", {
    show_button_loading_indicator: noop,
    hide_button_loading_indicator: noop,
    modify_action_button_style: noop,
});
mock_esm("../src/scroll_util", {scroll_element_into_container: noop});
mock_esm("../src/ui_util", {
    disable_element_and_add_tooltip: noop,
    enable_element_and_remove_tooltip($element) {
        $element.prop("disabled", false);
    },
});
set_global("document", "document-stub");

set_global("requestAnimationFrame", (func) => func());

const settings_account = zrequire("settings_account");
const settings_components = zrequire("settings_components");
const settings_config = zrequire("settings_config");
const settings_org = zrequire("settings_org");
const {set_current_user, set_realm} = zrequire("state_data");
const pygments_data = zrequire("pygments_data");
const {initialize: initialize_realm_user_settings_defaults} = zrequire(
    "realm_user_settings_defaults",
);
const {initialize_user_settings} = zrequire("user_settings");

const current_user = {};
set_current_user(current_user);
const realm = make_realm();
set_realm(realm);
const realm_user_settings_defaults = {};
initialize_realm_user_settings_defaults({realm_user_settings_defaults});
initialize_user_settings({user_settings: {}});

function test(label, f) {
    run_test(label, (helpers) => {
        helpers.override(current_user, "is_admin", false);
        helpers.override(realm, "realm_domains", [
            {domain: "example.com", allow_subdomains: true},
            {domain: "example.org", allow_subdomains: false},
        ]);
        helpers.override(realm, "realm_authentication_methods", {});
        settings_org.reset();
        f(helpers);
    });
}

test("unloaded", () => {
    // This test mostly gets us line coverage, and makes
    // sure things don't explode before set_up is called.

    settings_org.reset();
    settings_org.populate_realm_domains_label();
    settings_org.populate_auth_methods();
});

function createSaveButtons(subsection) {
    const $stub_save_button_header = $(`#org-${CSS.escape(subsection)}`);
    const $save_button_controls = $(".save-button-controls");
    const $stub_save_button = $(".save-button");
    const $stub_discard_button = $(".discard-button");
    const $stub_save_button_text = $(".action-button-label");
    $stub_save_button_header.set_find_results(".alert-notification", $("<failed-status-stub>"));
    $stub_save_button.set_closest_results(".settings-subsection-parent", $stub_save_button_header);
    $save_button_controls.set_parent($stub_save_button_header);
    $save_button_controls.set_find_results(".save-button", $stub_save_button);
    $stub_save_button.set_find_results(".action-button-label", $stub_save_button_text);
    $stub_save_button_header.set_find_results(".save-button-controls", $save_button_controls);
    $stub_save_button_header.set_find_results(
        ".subsection-changes-discard button",
        $stub_discard_button,
    );
    $save_button_controls.set_find_results(".discard-button", $stub_discard_button);

    $save_button_controls.set_closest_results(
        ".settings-subsection-parent",
        $stub_save_button_header,
    );
    $stub_save_button_header.set_find_results(".time-limit-setting", []);
    $stub_save_button_header.set_find_results(".pill-container.prop-element", []);
    $stub_save_button_header.set_find_results(".subsection-changes-save button", $stub_save_button);
    $stub_save_button_header.set_find_results(".save-button", $stub_save_button);

    return {
        $save_button: $stub_save_button,
        $discard_button: $stub_discard_button,
        $save_button_header: $stub_save_button_header,
        $save_button_controls,
        $save_button_text: $stub_save_button_text,
    };
}

function test_submit_settings_form(override, submit_form) {
    Object.assign(realm, {
        realm_waiting_period_threshold: 1,
        realm_default_language: '"es"',
    });

    override(global, "setTimeout", (func) => func());
    const ev = {
        preventDefault: noop,
        stopPropagation: noop,
    };

    let patched;
    let data;
    let success_callback;
    override(channel, "patch", (req) => {
        patched = true;
        assert.equal(req.url, "/json/realm");
        data = req.data;
        success_callback = req.success;
    });

    let subsection = "other-permissions";
    let stubs = createSaveButtons(subsection);
    let $save_button_header = stubs.$save_button_header;
    $save_button_header.attr("id", `org-${subsection}`);

    $("#id_realm_waiting_period_threshold").val(10);

    subsection = "user-defaults";
    stubs = createSaveButtons(subsection);
    const $save_button = stubs.$save_button;
    $save_button_header = stubs.$save_button_header;
    $save_button_header.attr("id", `org-${subsection}`);

    const $realm_topics_policy_elem = $("#id_realm_topics_policy");
    $realm_topics_policy_elem.val("disable_empty_topic");
    $realm_topics_policy_elem.attr("id", "id_realm_topics_policy");

    const $subsection_elem = $(`#org-${CSS.escape(subsection)}`);
    $subsection_elem.set_find_results(".prop-element", [$realm_topics_policy_elem]);

    submit_form.call({to_$: () => $(".save-button")}, ev);
    assert.ok(patched);

    const expected_value = {
        topics_policy: "disable_empty_topic",
    };
    assert.deepEqual(data, expected_value);

    // Testing only once for since callback is same for all cases
    success_callback();
    assert.equal(stubs.$save_button_controls.visible(), false);
    assert.equal($save_button.attr("data-status"), "saved");
    assert.equal(stubs.$save_button_text.text(), "translated: Saved");
}

function test_change_save_button_state() {
    const {
        $save_button_controls,
        $save_button_text,
        $save_button,
        $save_button_header,
        $discard_button,
    } = createSaveButtons("msg-editing");
    $save_button_header.attr("id", "org-msg-editing");
    $save_button_header.set_matches(".subsection-header", true);
    $save_button_header.set_closest_results(".channel-permissions", {});

    {
        settings_components.change_save_button_state($save_button_controls, "unsaved");
        assert.equal($save_button_text.text(), "translated: Save changes");
        assert.equal($save_button_controls.visible(), true);
        assert.equal($save_button.attr("data-status"), "unsaved");
        assert.equal($discard_button.visible(), true);
    }
    {
        settings_components.change_save_button_state($save_button_controls, "discarded");
        assert.equal($save_button_controls.visible(), false);
    }
    {
        settings_components.change_save_button_state($save_button_controls, "saving");
        assert.equal($save_button.attr("data-status"), "saving");
        assert.equal($discard_button.visible(), false);
    }
    {
        // The "discarded" state should not interfere during the saving stage.
        settings_components.change_save_button_state($save_button_controls, "discarded");
        assert.equal($save_button_controls.visible(), true);
    }
    {
        settings_components.change_save_button_state($save_button_controls, "succeeded");
        assert.equal($save_button_controls.visible(), false);
        assert.equal($save_button.attr("data-status"), "saved");
        assert.equal($save_button_text.text(), "translated: Saved");
    }
    {
        let error_callback_called = false;
        function error_callback() {
            error_callback_called = true;
        }
        settings_components.change_save_button_state(
            $save_button_controls,
            "failed",
            error_callback,
        );
        assert.equal($save_button_controls.visible(), false);
        assert.equal(error_callback_called, true);
    }
}

function test_upload_realm_icon(override, upload_realm_logo_or_icon) {
    const file = "image1.png";

    let posted;
    override(channel, "post", (req) => {
        posted = true;
        assert.equal(req.url, "/json/realm/icon");
        assert.equal(req.data.get("csrfmiddlewaretoken"), "token-stub");
        assert.deepEqual(req.data.get("file"), file);
    });

    upload_realm_logo_or_icon(file, null, true);
    assert.ok(posted);
}

function test_extract_property_name() {
    $("#id_realm_allow_message_editing").attr("id", "id_realm_allow_message_editing");
    assert.equal(
        settings_components.extract_property_name($("#id_realm_allow_message_editing")),
        "realm_allow_message_editing",
    );

    $("#id_realm_message_content_edit_limit_minutes_label").attr(
        "id",
        "id_realm_message_content_edit_limit_minutes_label",
    );
    assert.equal(
        settings_components.extract_property_name(
            $("#id_realm_message_content_edit_limit_minutes_label"),
        ),
        "realm_message_content_edit_limit_minutes_label",
    );

    $("#id-realm-allow-message-deleting").attr("id", "id-realm-allow-message-deleting");
    assert.equal(
        settings_components.extract_property_name($("#id-realm-allow-message-deleting")),
        "realm_allow_message_deleting",
    );
}

function test_sync_realm_settings({override}) {
    const $subsection_stub = $.create("org-subsection-stub");
    $subsection_stub.set_find_results(
        ".save-button-controls",
        $.create("save-button-controls-stub").addClass("hide"),
    );

    {
        /* Test message content edit limit minutes sync */
        const $property_elem = $("#id_realm_message_content_edit_limit_minutes");
        const $property_dropdown_elem = $("#id_realm_message_content_edit_limit_seconds");
        $property_elem.attr("id", "id_realm_message_content_edit_limit_minutes");
        $property_dropdown_elem.attr("id", "id_realm_message_content_edit_limit_seconds");
        $property_dropdown_elem.set_closest_results(
            ".settings-subsection-parent",
            $subsection_stub,
        );

        override(realm, "realm_message_content_edit_limit_seconds", 120);

        // An error shown for an invalid custom value is cleared when the
        // saved value is synced to the page.
        $property_elem.addClass("invalid-input");
        const $property_error_elem = $("#id_realm_message_content_edit_limit_minutes_error");
        $property_error_elem.text("translated: Time limit must be a positive number.");
        $property_error_elem.show();

        settings_org.sync_realm_settings("message_content_edit_limit_seconds");
        assert.equal($("#id_realm_message_content_edit_limit_minutes").val(), "2");
        assert.equal($("#id_realm_message_content_edit_limit_unit").val(), "minutes");
        assert.ok(!$property_elem.hasClass("invalid-input"));
        assert.ok(!$property_error_elem.visible());

        override(realm, "realm_message_content_edit_limit_seconds", 1209600);
        settings_org.sync_realm_settings("message_content_edit_limit_seconds");
        assert.equal($("#id_realm_message_content_edit_limit_seconds").val(), "custom_period");
        assert.equal($("#id_realm_message_content_edit_limit_minutes").val(), "2");
        assert.equal($("#id_realm_message_content_edit_limit_unit").val(), "weeks");
    }

    {
        /* Test message content edit limit dropdown value sync */
        override(realm, "realm_message_content_edit_limit_seconds", 120);
        settings_org.sync_realm_settings("message_content_edit_limit_seconds");
        assert.equal($("#id_realm_message_content_edit_limit_seconds").val(), "120");
        assert.equal($("#id_realm_message_content_edit_limit_unit").val(), "minutes");

        override(realm, "realm_message_content_edit_limit_seconds", 130);
        settings_org.sync_realm_settings("message_content_edit_limit_seconds");
        assert.equal($("#id_realm_message_content_edit_limit_seconds").val(), "custom_period");
        assert.equal($("#id_realm_message_content_edit_limit_minutes").val(), "2.2");
        assert.equal($("#id_realm_message_content_edit_limit_unit").val(), "minutes");
    }

    {
        /* Test organization joining restrictions settings sync */
        const $property_elem = $("#id_realm_org_join_restrictions");
        $property_elem.attr("id", "id_realm_org_join_restrictions");
        $property_elem.set_closest_results(".settings-subsection-parent", $subsection_stub);

        override(realm, "realm_emails_restricted_to_domains", true);
        override(realm, "realm_disallow_disposable_email_addresses", false);
        settings_org.sync_realm_settings("emails_restricted_to_domains");
        assert.equal($("#id_realm_org_join_restrictions").val(), "only_selected_domain");

        override(realm, "realm_emails_restricted_to_domains", false);

        override(realm, "realm_disallow_disposable_email_addresses", true);
        settings_org.sync_realm_settings("emails_restricted_to_domains");
        assert.equal($("#id_realm_org_join_restrictions").val(), "no_disposable_email");

        override(realm, "realm_disallow_disposable_email_addresses", false);
        settings_org.sync_realm_settings("emails_restricted_to_domains");
        assert.equal($("#id_realm_org_join_restrictions").val(), "no_restriction");
    }
}

function test_parse_time_limit() {
    const $elem = $("#id_realm_message_content_edit_limit_minutes");
    const test_function = (value, expected_seconds) => {
        $elem.val(value);
        assert.equal(settings_components.parse_time_limit($elem), expected_seconds);
    };

    test_function("0.01", 0);
    test_function("0.1", 6);
    test_function("0.122", 6);
    test_function("0.155", 12);
    test_function("0.150", 6);
    test_function("0.5", 30);
    test_function("1", 60);
    test_function("1.1", 66);
    test_function("10.5", 630);
    test_function("50.3", 3018);
    test_function("100", 6000);
    test_function("100.1", 6006);
    test_function("127.79", 7668);
    test_function("201.1", 12066);
    test_function("501.15", 30066);
    test_function("501.34", 30078);
}

function test_discard_changes_button({override}, discard_changes) {
    const ev = {
        preventDefault: noop,
        stopPropagation: noop,
    };

    override(
        realm,
        "realm_message_edit_history_visibility_policy",
        settings_config.message_edit_history_visibility_policy_values.always.code,
    );
    override(realm, "realm_allow_message_editing", true);
    override(realm, "realm_message_content_edit_limit_seconds", 3600);
    override(realm, "realm_message_content_delete_limit_seconds", 120);

    const $message_edit_history_visibility_policy = $(
        "#id_realm_message_edit_history_visibility_policy",
    ).val(settings_config.message_edit_history_visibility_policy_values.never.code);
    const $msg_edit_limit_setting = $("#id_realm_message_content_edit_limit_seconds").val(
        "custom_period",
    );
    const $message_content_edit_limit_minutes = $(
        "#id_realm_message_content_edit_limit_minutes",
    ).val(130);
    const $message_content_edit_limit_unit = $("#id_realm_message_content_edit_limit_unit").val(
        "days",
    );
    const $msg_delete_limit_setting = $("#id_realm_message_content_delete_limit_seconds").val(
        "custom_period",
    );
    const $message_content_delete_limit_minutes = $(
        "#id_realm_message_content_delete_limit_minutes",
    ).val(130);
    const $message_content_delete_limit_unit = $("#id_realm_message_content_delete_limit_unit").val(
        "weeks",
    );

    $message_edit_history_visibility_policy.attr(
        "id",
        "id_realm_message_edit_history_visibility_policy",
    );
    $msg_edit_limit_setting.attr("id", "id_realm_message_content_edit_limit_seconds");
    $msg_delete_limit_setting.attr("id", "id_realm_message_content_delete_limit_seconds");
    $message_content_edit_limit_minutes.attr("id", "id_realm_message_content_edit_limit_minutes");
    $message_content_delete_limit_minutes.attr(
        "id",
        "id_realm_message_content_delete_limit_minutes",
    );

    const $discard_button_parent = $(".settings-subsection-parent");
    $discard_button_parent.set_find_results(".prop-element", [
        $message_edit_history_visibility_policy,
        $msg_edit_limit_setting,
        $msg_delete_limit_setting,
    ]);

    // An error shown for an invalid custom value is cleared by discarding.
    $message_content_edit_limit_minutes.addClass("invalid-input");
    const $edit_limit_error_elem = $("#id_realm_message_content_edit_limit_minutes_error");
    $edit_limit_error_elem.text("translated: Time limit must be a positive number.");
    $edit_limit_error_elem.show();

    const {$discard_button, $save_button_controls} = createSaveButtons("msg-editing");
    $discard_button.set_closest_results(".settings-subsection-parent", $discard_button_parent);

    $discard_button_parent.set_find_results(".save-button-controls", $save_button_controls);

    discard_changes.call({to_$: () => $(".discard-button")}, ev);

    assert.equal(
        $message_edit_history_visibility_policy.val(),
        settings_config.message_edit_history_visibility_policy_values.always.code,
    );
    assert.equal($msg_edit_limit_setting.val(), "3600");
    assert.equal($message_content_edit_limit_minutes.val(), "1");
    assert.equal($message_content_edit_limit_unit.val(), "hours");
    assert.ok(!$message_content_edit_limit_minutes.hasClass("invalid-input"));
    assert.ok(!$edit_limit_error_elem.visible());
    assert.equal($msg_delete_limit_setting.val(), "120");
    assert.equal($message_content_delete_limit_minutes.val(), "2");
    assert.equal($message_content_delete_limit_unit.val(), "minutes");
    assert.equal($save_button_controls.visible(), false);

    // Discarding edits to a saved custom value (2 weeks) restores Custom + 2 + weeks,
    // and discarding an unchecked "Allow message editing" re-enables all 3 sub-settings.
    override(realm, "realm_allow_message_editing", true);
    override(realm, "realm_message_content_edit_limit_seconds", 1209600);
    const $allow_message_editing = $("#id_realm_allow_message_editing");
    $allow_message_editing.attr("id", "id_realm_allow_message_editing");
    $allow_message_editing.prop("checked", false);
    $msg_edit_limit_setting.prop("disabled", true);
    $message_content_edit_limit_minutes.val("5").prop("disabled", true);
    $message_content_edit_limit_unit.val("days").prop("disabled", true);

    $discard_button_parent.set_find_results(".prop-element", [
        $allow_message_editing,
        $msg_edit_limit_setting,
    ]);
    discard_changes.call({to_$: () => $(".discard-button")}, ev);

    assert.equal($allow_message_editing.prop("checked"), true);
    assert.equal($msg_edit_limit_setting.prop("disabled"), false);
    assert.equal($message_content_edit_limit_minutes.prop("disabled"), false);
    assert.equal($message_content_edit_limit_unit.prop("disabled"), false);
    assert.equal($msg_edit_limit_setting.val(), "custom_period");
    assert.equal($message_content_edit_limit_minutes.val(), "2");
    assert.equal($message_content_edit_limit_unit.val(), "weeks");
}

test("set_up", ({override, override_rewire}) => {
    override(realm, "realm_available_video_chat_providers", {
        jitsi_meet: {
            id: 1,
            name: "Jitsi Meet",
        },
        zoom: {
            id: 3,
            name: "Zoom",
        },
        big_blue_button: {
            id: 4,
            name: "BigBlueButton",
        },
        constructor_groups: {
            id: 6,
            name: "Constructor Groups",
        },
        nextcloud_talk: {
            id: 7,
            name: "Nextcloud Talk",
        },
        webex: {
            id: 8,
            name: "Webex",
        },
        google_meet: {
            id: 9,
            name: "Google Meet",
        },
    });
    override(realm, "realm_message_retention_days", null);

    let upload_realm_logo_or_icon;
    realm_icon.build_realm_icon_widget = (f) => {
        upload_realm_logo_or_icon = f;
    };

    override_rewire(settings_org, "init_dropdown_widgets", noop);
    override_rewire(settings_org, "initialize_group_setting_widgets", noop);
    $("#id_realm_message_content_edit_limit_minutes").set_parent(
        $.create("<stub edit limit custom input parent>"),
    );
    $("#id_realm_move_messages_within_stream_limit_minutes").set_parent(
        $.create("<stub move within stream custom input parent>"),
    );
    $("#id_realm_move_messages_between_streams_limit_minutes").set_parent(
        $.create("<stub move between streams custom input parent>"),
    );
    $("#id_realm_message_content_delete_limit_minutes").set_parent(
        $.create("<stub delete limit custom input parent>"),
    );
    // The custom input and unit dropdown of a time limit setting are looked up
    // from the element with class "time-limit-setting" that contains the
    // setting's dropdown.
    const stub_time_limit_setting = (property_name, custom_input_id, unit_id) => {
        const $setting_elem = $.create(`<stub ${property_name} setting>`);
        const $custom_input_elem = $(`#${custom_input_id}`);
        $(`#id_${property_name}`).set_closest_results(".time-limit-setting", $setting_elem);
        $setting_elem.set_find_results(".time-limit-custom-input", $custom_input_elem);
        $setting_elem.set_find_results(".custom-time-input-unit", $(`#${unit_id}`));
        $custom_input_elem.attr("id", custom_input_id);
    };

    stub_time_limit_setting(
        "realm_message_content_edit_limit_seconds",
        "id_realm_message_content_edit_limit_minutes",
        "id_realm_message_content_edit_limit_unit",
    );
    stub_time_limit_setting(
        "realm_move_messages_within_stream_limit_seconds",
        "id_realm_move_messages_within_stream_limit_minutes",
        "id_realm_move_messages_within_stream_limit_unit",
    );
    stub_time_limit_setting(
        "realm_move_messages_between_streams_limit_seconds",
        "id_realm_move_messages_between_streams_limit_minutes",
        "id_realm_move_messages_between_streams_limit_unit",
    );
    stub_time_limit_setting(
        "realm_message_content_delete_limit_seconds",
        "id_realm_message_content_delete_limit_minutes",
        "id_realm_message_content_delete_limit_unit",
    );

    const $stub_realm_message_retention_parent = $.create(
        "<stub message retention setting parent>",
    );
    const $realm_message_retention_custom_input = $("#id_realm_message_retention_custom_input");
    $("#id_realm_message_retention_days").set_parent($stub_realm_message_retention_parent);
    $realm_message_retention_custom_input.set_parent($stub_realm_message_retention_parent);
    $stub_realm_message_retention_parent.set_find_results(
        ".message-retention-setting-custom-input",
        $realm_message_retention_custom_input,
    );
    $realm_message_retention_custom_input.attr("id", "id_realm_message_retention_custom_input");

    const $stub_realm_waiting_period_threshold_parent = $.create(
        "<stub waiting period threshold setting parent>",
    );
    const $realm_waiting_period_threshold_custom_input = $(
        "#id_realm_waiting_period_threshold_custom_input",
    );
    $("#id_realm_waiting_period_threshold").set_parent($stub_realm_waiting_period_threshold_parent);
    $realm_waiting_period_threshold_custom_input.set_parent(
        $stub_realm_waiting_period_threshold_parent,
    );
    $stub_realm_waiting_period_threshold_parent.set_find_results(
        ".time-limit-custom-input",
        $realm_waiting_period_threshold_custom_input,
    );
    $realm_waiting_period_threshold_custom_input.attr(
        "id",
        "id_realm_waiting_period_threshold_custom_input",
    );

    $("#message_content_in_email_notifications_label").set_parent(
        $.create("<stub in-content setting checkbox>"),
    );
    $("#enable_digest_emails_label").set_parent($.create("<stub digest setting checkbox>"));
    $("#id_realm_digest_weekday").set_parent($.create("<stub digest weekday setting dropdown>"));
    $("#allowed_domains_label").set_parent($.create("<stub-allowed-domain-label-parent>"));
    const $waiting_period_parent_elem = $.create("waiting-period-parent-stub");
    $("#id_realm_waiting_period_threshold").set_parent($waiting_period_parent_elem);
    $("#id_realm_can_create_web_public_channel_group").set_parent(
        $.create("<stub-can-create-web-public-channel-group-parent>"),
    );
    override(realm, "realm_welcome_message_custom_text", "");
    $("#id_realm_welcome_message_custom_text").set_parent(
        $.create("<stub welcome message custom text>"),
    );
    override_rewire(settings_components, "resize_textareas_in_subsection", noop);

    override_rewire(settings_org, "set_two_tier_billing_settings_visibility", noop);

    // Make our plan not limited so we don't have to stub all the
    // elements involved in disabling the can_create_groups input.
    override(realm, "zulip_plan_is_not_limited", true);

    override_rewire(settings_components, "get_input_element_value", (elem) => $(elem).val());

    // TEST set_up() here, but this mostly just allows us to
    // get access to the click handlers.
    override(current_user, "is_owner", true);
    settings_org.set_up();

    test_submit_settings_form(
        override,
        $(".admin-realm-form").get_on_handler(
            "click",
            ".subsection-header .subsection-changes-save .save-button[data-status='unsaved']",
        ),
    );
    test_upload_realm_icon(override, upload_realm_logo_or_icon);
    test_extract_property_name();
    test_change_save_button_state();
    test_sync_realm_settings({override});
    test_parse_time_limit();
    test_discard_changes_button(
        {override},
        $(".admin-realm-form").get_on_handler(
            "click",
            ".subsection-header .subsection-changes-discard button",
        ),
    );

    // Toggling "Allow message editing" synchronizes disabled state on the unit dropdown.
    const allow_edit_change_handler = $("input#id_realm_allow_message_editing").get_on_handler(
        "change",
    );
    allow_edit_change_handler.call({checked: false});
    assert.equal($("#id_realm_message_content_edit_limit_seconds").prop("disabled"), true);
    assert.equal($("#id_realm_message_content_edit_limit_minutes").prop("disabled"), true);
    assert.equal($("#id_realm_message_content_edit_limit_unit").prop("disabled"), true);
    allow_edit_change_handler.call({checked: true});
    assert.equal($("#id_realm_message_content_edit_limit_seconds").prop("disabled"), false);
    assert.equal($("#id_realm_message_content_edit_limit_minutes").prop("disabled"), false);
    assert.equal($("#id_realm_message_content_edit_limit_unit").prop("disabled"), false);

    // Switching the main dropdown to Custom populates both custom value and unit.
    override(realm, "realm_message_content_edit_limit_seconds", 1209600);
    $("#id_realm_message_content_edit_limit_seconds").val("custom_period");
    $("#id_realm_message_content_edit_limit_minutes").val("");
    $("#id_realm_message_content_edit_limit_unit").val("minutes");
    settings_components.update_custom_value_input("realm_message_content_edit_limit_seconds");
    assert.equal($("#id_realm_message_content_edit_limit_minutes").val(), "2");
    assert.equal($("#id_realm_message_content_edit_limit_unit").val(), "weeks");
});

test("custom time limit save validation", ({override}) => {
    // get_input_element_value asserts that its argument is a select element.
    // The stubs standing for a <select> are instances of no class, so
    // HTMLSelectElement is replaced with one that recognizes exactly them.
    const select_elements = new Set();
    override(global, "HTMLSelectElement", {
        [Symbol.hasInstance]: (instance) => select_elements.has(instance),
    });
    // Discarding changes hides the save button controls in a setTimeout callback.
    override(global, "setTimeout", (func) => func());
    const {$save_button, $save_button_controls, $save_button_header} =
        createSaveButtons("msg-editing");
    $save_button_header.attr("id", "org-msg-editing");
    $save_button_header.set_matches(".subsection-header", true);
    $save_button_header.set_closest_results(".channel-permissions", []);
    $save_button_header.set_closest_results(".advanced-configurations-container", []);

    const $setting_elem = $.create("<time-limit-setting-stub>");
    const $dropdown_elem = $("#id_realm_message_content_edit_limit_seconds");
    const $custom_input_elem = $("#id_realm_message_content_edit_limit_minutes");
    const $unit_elem = $("#id_realm_message_content_edit_limit_unit");
    const $error_elem = $("#id_realm_message_content_edit_limit_minutes_error");
    const $settings_section = $.create("<settings-section-stub>");

    select_elements.add($dropdown_elem);
    $dropdown_elem.attr("id", "id_realm_message_content_edit_limit_seconds");
    // A message time limit setting is recognized by the name of its dropdown.
    $dropdown_elem.attr("name", "realm_message_content_edit_limit_seconds");
    $dropdown_elem.attr("data-setting-widget-type", "time-limit");
    // set_time_limit_setting shows and hides the custom input by its id.
    $custom_input_elem.set_parent($.create("<custom-input-parent-stub>"));
    $custom_input_elem.attr("id", "id_realm_message_content_edit_limit_minutes");
    $dropdown_elem.set_closest_results(".time-limit-setting", $setting_elem);
    $dropdown_elem.set_closest_results(".settings-section.show", $settings_section);

    $setting_elem.set_find_results(
        "select:not([multiple]):not(.custom-time-input-unit)",
        $dropdown_elem,
    );
    $setting_elem.set_find_results(".time-limit-custom-input", $custom_input_elem);
    $setting_elem.set_find_results(".custom-time-input-unit", $unit_elem);
    $save_button_header.set_find_results(".time-limit-setting", [$setting_elem]);
    $save_button_header.set_find_results(".prop-element", [$dropdown_elem]);
    $save_button_header.set_find_results(
        ".subsection-header .save-button-controls",
        $save_button_controls,
    );
    $save_button_header.set_find_results(".alert-notification", $.create("<alert-stub>"));
    $save_button_header.set_find_results(".save-button", $save_button);

    override(realm, "realm_message_content_edit_limit_seconds", 600);
    $dropdown_elem.val("custom_period");

    const positive_number_error = "translated: Time limit must be a positive number.";
    const whole_seconds_error = "translated: Time limit must be a whole number of seconds.";
    const too_large_error = "translated: Time limit is too large.";

    const check_state = (value, unit = "minutes") => {
        $custom_input_elem.val(value);
        $unit_elem.val(unit);
        settings_components.save_discard_realm_settings_widget_status_handler($save_button_header);
    };

    // An invalid value is highlighted and explained; anything else is not.
    const check_error = (expected_error) => {
        assert.equal($custom_input_elem.hasClass("invalid-input"), expected_error !== undefined);
        assert.equal($error_elem.visible(), expected_error !== undefined);
        if (expected_error !== undefined) {
            assert.equal($error_elem.text(), expected_error);
        }
    };

    // A changed limit can be saved and is read as the exact number of seconds.
    check_state("20");
    assert.equal($save_button_controls.visible(), true);
    assert.equal($save_button.prop("disabled"), false);
    check_error(undefined);
    assert.equal(settings_components.get_input_element_value($dropdown_elem), 1200);

    // Same duration as the saved limit (10 minutes = 600s): no unsaved changes.
    check_state("10");
    assert.equal($save_button_controls.visible(), false);
    assert.equal($save_button.prop("disabled"), false);

    check_state("1.25");
    assert.equal($save_button.prop("disabled"), false);
    assert.equal(settings_components.get_input_element_value($dropdown_elem), 75);

    // A limit below 1 minute can be saved.
    check_state("0.25");
    assert.equal($save_button.prop("disabled"), false);
    assert.equal(settings_components.get_input_element_value($dropdown_elem), 15);

    // Changing only the unit is a change that can be saved.
    check_state("10", "hours");
    assert.equal($save_button_controls.visible(), true);
    assert.equal($save_button.prop("disabled"), false);
    assert.equal(settings_components.get_input_element_value($dropdown_elem), 36000);

    // Limits in other units are read as the exact number of seconds.
    check_state("0.5", "hours");
    assert.equal($save_button.prop("disabled"), false);
    assert.equal(settings_components.get_input_element_value($dropdown_elem), 1800);

    check_state("1.25", "hours");
    assert.equal($save_button.prop("disabled"), false);
    assert.equal(settings_components.get_input_element_value($dropdown_elem), 4500);

    check_state("2.", "hours");
    assert.equal($save_button.prop("disabled"), false);
    assert.equal(settings_components.get_input_element_value($dropdown_elem), 7200);

    check_state("1.0625", "hours");
    assert.equal($save_button.prop("disabled"), false);
    assert.equal(settings_components.get_input_element_value($dropdown_elem), 3825);

    check_state("1.3", "weeks");
    assert.equal($save_button.prop("disabled"), false);
    assert.equal(settings_components.get_input_element_value($dropdown_elem), 786240);

    check_state("1.01", "weeks");
    assert.equal($save_button.prop("disabled"), false);
    assert.equal(settings_components.get_input_element_value($dropdown_elem), 610848);

    // A unit dropdown without a valid value is read as minutes.
    check_state("2", "");
    assert.equal($save_button.prop("disabled"), false);
    assert.equal(settings_components.get_input_element_value($dropdown_elem), 120);

    check_state("2", "bogus");
    assert.equal($save_button.prop("disabled"), false);
    assert.equal(settings_components.get_input_element_value($dropdown_elem), 120);

    // Inputs that are not a whole number of seconds disable Save rather
    // than being rounded silently.
    check_state("0.125");
    assert.equal($save_button.prop("disabled"), true);
    check_error(whole_seconds_error);
    // An input that is not a whole number of seconds is read as NaN.
    assert.ok(Number.isNaN(settings_components.get_input_element_value($dropdown_elem)));

    // The same value can be valid or invalid when only the unit changes.
    check_state("0.125", "hours");
    assert.equal($save_button.prop("disabled"), false);
    check_error(undefined);
    check_state("0.125", "minutes");
    assert.equal($save_button.prop("disabled"), true);
    check_error(whole_seconds_error);

    check_state("0.122");
    assert.equal($save_button.prop("disabled"), true);
    check_error(whole_seconds_error);

    check_state("0.12345678");
    assert.equal($save_button.prop("disabled"), true);
    check_error(whole_seconds_error);

    check_state("1.22");
    assert.equal($save_button.prop("disabled"), true);
    check_error(whole_seconds_error);

    check_state("1.001", "hours");
    assert.equal($save_button.prop("disabled"), true);
    check_error(whole_seconds_error);

    check_state("0.123", "weeks");
    assert.equal($save_button.prop("disabled"), true);
    check_error(whole_seconds_error);

    // Upper bound (32-bit signed integer seconds = 2147483647) and invalid inputs.
    check_state("35791394.1");
    assert.equal($save_button.prop("disabled"), false);
    assert.equal(settings_components.get_input_element_value($dropdown_elem), 2147483646);
    check_error(undefined);

    check_state("35791394.15");
    assert.equal($save_button.prop("disabled"), true);
    check_error(too_large_error);

    check_state("3550", "weeks");
    assert.equal($save_button.prop("disabled"), false);
    check_error(undefined);

    check_state("3551", "weeks");
    assert.equal($save_button.prop("disabled"), true);
    check_error(too_large_error);

    check_state("0");
    assert.equal($save_button.prop("disabled"), true);
    check_error(positive_number_error);

    check_state("0.0");
    assert.equal($save_button.prop("disabled"), true);
    check_error(positive_number_error);

    check_state("-5");
    assert.equal($save_button.prop("disabled"), true);
    check_error(positive_number_error);

    check_state("24a");
    assert.equal($save_button.prop("disabled"), true);
    check_error(positive_number_error);

    check_state("abc");
    assert.equal($save_button.prop("disabled"), true);
    check_error(positive_number_error);

    // An empty input is not an error: Save stays disabled, but the input is
    // neither highlighted nor explained.
    check_state("");
    assert.equal($save_button_controls.visible(), true);
    assert.equal($save_button.prop("disabled"), true);
    check_error(undefined);

    // A whitespace-only value is treated like an empty one. Like an empty
    // value, it is an unsaved change while the saved limit is a number...
    check_state(" ".repeat(3));
    assert.equal($save_button_controls.visible(), true);
    assert.equal($save_button.prop("disabled"), true);
    check_error(undefined);
    assert.equal(settings_components.check_realm_settings_property_changed($dropdown_elem), true);

    // ...and not an unsaved change when the saved limit is "Any time".
    override(realm, "realm_message_content_edit_limit_seconds", null);
    $custom_input_elem.val(" ".repeat(3));
    assert.equal(settings_components.check_realm_settings_property_changed($dropdown_elem), false);

    // An invalid input that would be rounded to the saved value (60.01
    // minutes is close to 3600s) must remain a pending change with Save
    // disabled and Discard visible.
    override(realm, "realm_message_content_edit_limit_seconds", 3600);
    check_state("60.01");
    assert.equal($save_button_controls.visible(), true);
    assert.equal($save_button.prop("disabled"), true);
    check_error(whole_seconds_error);

    // A saved limit is loaded back as the same text, so it is not a pending change.
    override(realm, "realm_message_content_edit_limit_seconds", 75);
    settings_components.set_time_limit_setting("realm_message_content_edit_limit_seconds");
    assert.equal($dropdown_elem.val(), "custom_period");
    assert.equal($custom_input_elem.val(), "1.25");
    assert.equal($unit_elem.val(), "minutes");
    assert.equal(settings_components.check_realm_settings_property_changed($dropdown_elem), false);

    // Each setting shows the error for its own value.
    const $delete_setting_elem = $.create("<delete-time-limit-setting-stub>");
    const $delete_dropdown_elem = $("#id_realm_message_content_delete_limit_seconds");
    const $delete_custom_input_elem = $("#id_realm_message_content_delete_limit_minutes");
    const $delete_unit_elem = $("#id_realm_message_content_delete_limit_unit");
    const $delete_error_elem = $("#id_realm_message_content_delete_limit_minutes_error");

    select_elements.add($delete_dropdown_elem);
    $delete_dropdown_elem.attr("id", "id_realm_message_content_delete_limit_seconds");
    $delete_dropdown_elem.attr("name", "realm_message_content_delete_limit_seconds");
    $delete_dropdown_elem.attr("data-setting-widget-type", "time-limit");
    $delete_dropdown_elem.val("custom_period");
    $delete_custom_input_elem.attr("id", "id_realm_message_content_delete_limit_minutes");
    $delete_dropdown_elem.set_closest_results(".time-limit-setting", $delete_setting_elem);
    $delete_dropdown_elem.set_closest_results(".settings-section.show", $settings_section);

    $delete_setting_elem.set_find_results(
        "select:not([multiple]):not(.custom-time-input-unit)",
        $delete_dropdown_elem,
    );
    $delete_setting_elem.set_find_results(".time-limit-custom-input", $delete_custom_input_elem);
    $delete_setting_elem.set_find_results(".custom-time-input-unit", $delete_unit_elem);
    override(realm, "realm_message_content_delete_limit_seconds", 120);

    $save_button_header.set_find_results(".time-limit-setting", [
        $setting_elem,
        $delete_setting_elem,
    ]);
    $save_button_header.set_find_results(".prop-element", [$dropdown_elem, $delete_dropdown_elem]);
    $unit_elem.val("weeks");
    $custom_input_elem.val("0.123");
    $delete_unit_elem.val("minutes");
    $delete_custom_input_elem.val("0");
    settings_components.save_discard_realm_settings_widget_status_handler($save_button_header);
    assert.ok($custom_input_elem.hasClass("invalid-input"));
    assert.ok($delete_custom_input_elem.hasClass("invalid-input"));
    assert.ok($error_elem.visible());
    assert.ok($delete_error_elem.visible());
    assert.equal($error_elem.text(), whole_seconds_error);
    assert.equal($delete_error_elem.text(), positive_number_error);

    $save_button_header.set_find_results(".time-limit-setting", [$setting_elem]);
    $save_button_header.set_find_results(".prop-element", [$dropdown_elem]);

    // Choosing a preset instead of Custom clears the error along with the highlight.
    $custom_input_elem.addClass("invalid-input");
    $error_elem.show();
    $dropdown_elem.val("600");
    settings_components.update_custom_value_input("realm_message_content_edit_limit_seconds");
    assert.ok(!$custom_input_elem.hasClass("invalid-input"));
    assert.ok(!$error_elem.visible());

    // The email notifications batching period is read in minutes with the
    // old rounding.
    const $batch_section = $.create("<realm-default-settings-section>");
    $batch_section.attr("id", "realm-user-default-settings");
    const $batch_setting_elem = $.create("<batch-time-limit-setting-stub>");
    const $batch_dropdown = $("#realm_email_notifications_batching_period_seconds");
    const $batch_input = $("#realm_email_notification_batching_period_edit_minutes");

    select_elements.add($batch_dropdown);
    $batch_dropdown.attr("id", "realm_email_notifications_batching_period_seconds");
    $batch_dropdown.attr("name", "email_notifications_batching_period_seconds");
    $batch_dropdown.attr("data-setting-widget-type", "time-limit");
    $batch_dropdown.val("custom_period");
    $batch_dropdown.set_closest_results(".time-limit-setting", $batch_setting_elem);
    $batch_dropdown.set_closest_results(".settings-section.show", $batch_section);

    $batch_setting_elem.set_find_results(
        "select:not([multiple]):not(.custom-time-input-unit)",
        $batch_dropdown,
    );
    $batch_setting_elem.set_find_results(".time-limit-custom-input", $batch_input);
    $save_button_header.set_find_results(".time-limit-setting", [$batch_setting_elem]);
    $save_button_header.set_find_results(".prop-element", [$batch_dropdown]);

    override(realm_user_settings_defaults, "email_notifications_batching_period_seconds", 120);
    // 1.25 minutes is allowed and rounded to 1.3 min (78s), while values
    // below 1 minute (like 0.5 or 0.122) remain disabled.
    $batch_input.val("1.25");
    assert.equal(settings_components.get_input_element_value($batch_dropdown), 78);
    settings_components.save_discard_default_realm_settings_widget_status_handler(
        $save_button_header,
    );
    assert.equal($save_button.prop("disabled"), false);

    $batch_input.val("0.5");
    settings_components.save_discard_default_realm_settings_widget_status_handler(
        $save_button_header,
    );
    assert.equal($save_button.prop("disabled"), true);

    $batch_input.val("0.122");
    settings_components.save_discard_default_realm_settings_widget_status_handler(
        $save_button_header,
    );
    assert.equal($save_button.prop("disabled"), true);

    $batch_input.val("0");
    settings_components.save_discard_default_realm_settings_widget_status_handler(
        $save_button_header,
    );
    assert.equal($save_button.prop("disabled"), true);

    // The same setting on the personal notifications page has a "user_"
    // prefix in its id and is read with the old rounding too.
    $batch_dropdown.attr("id", "user_email_notifications_batching_period_seconds");
    $batch_input.val("1.25");
    assert.equal(settings_components.get_input_element_value($batch_dropdown), 78);

    // Waiting period threshold (days) keeps allowing 0 and rejecting negative/invalid values.
    const $waiting_setting_elem = $.create("<waiting-time-limit-setting-stub>");
    const $waiting_dropdown = $("#id_realm_waiting_period_threshold");
    const $waiting_input = $("#id_realm_waiting_period_threshold_custom_input");
    select_elements.add($waiting_dropdown);
    $waiting_dropdown.attr("id", "id_realm_waiting_period_threshold");
    $waiting_dropdown.attr("name", "realm_waiting_period_threshold");
    $waiting_dropdown.attr("data-setting-widget-type", "time-limit");
    $waiting_dropdown.val("custom_period");
    $waiting_dropdown.set_closest_results(".time-limit-setting", $waiting_setting_elem);
    $waiting_dropdown.set_closest_results(".settings-section.show", $settings_section);

    $waiting_setting_elem.set_find_results(
        "select:not([multiple]):not(.custom-time-input-unit)",
        $waiting_dropdown,
    );
    $waiting_setting_elem.set_find_results(".time-limit-custom-input", $waiting_input);
    $save_button_header.set_find_results(".time-limit-setting", [$waiting_setting_elem]);
    $save_button_header.set_find_results(".prop-element", [$waiting_dropdown]);
    override(realm, "realm_waiting_period_threshold", 3);

    $waiting_input.val("0");
    settings_components.save_discard_realm_settings_widget_status_handler($save_button_header);
    assert.equal($save_button.prop("disabled"), false);

    $waiting_input.val("-1");
    settings_components.save_discard_realm_settings_widget_status_handler($save_button_header);
    assert.equal($save_button.prop("disabled"), true);
});

test("test get_organization_settings_options", () => {
    const sorted_option_values = settings_org.get_organization_settings_options();
    const sorted_common_policy_values = sorted_option_values.common_policy_values;
    const expected_common_policy_values = [
        {
            key: "by_admins_only",
            order: 1,
            code: 2,
            description: $t({defaultMessage: "Admins"}),
        },
        {
            key: "by_moderators_only",
            order: 2,
            code: 4,
            description: $t({defaultMessage: "Admins and moderators"}),
        },
        {
            key: "by_full_members",
            order: 3,
            code: 3,
            description: $t({defaultMessage: "Admins, moderators and full members"}),
        },
        {
            key: "by_members",
            order: 4,
            code: 1,
            description: $t({defaultMessage: "Admins, moderators and members"}),
        },
    ];
    assert.deepEqual(sorted_common_policy_values, expected_common_policy_values);
});

test("test get_sorted_options_list", () => {
    const option_values_1 = {
        by_admins_only: {
            order: 3,
            code: 2,
            description: $t({defaultMessage: "Admins"}),
        },
        by_members: {
            order: 2,
            code: 1,
            description: $t({defaultMessage: "Admins, moderators and members"}),
        },
        by_full_members: {
            order: 1,
            code: 3,
            description: $t({defaultMessage: "Admins, moderators and full members"}),
        },
    };
    let expected_option_values = [
        {
            key: "by_full_members",
            order: 1,
            code: 3,
            description: $t({defaultMessage: "Admins, moderators and full members"}),
        },
        {
            key: "by_members",
            order: 2,
            code: 1,
            description: $t({defaultMessage: "Admins, moderators and members"}),
        },
        {
            key: "by_admins_only",
            order: 3,
            code: 2,
            description: $t({defaultMessage: "Admins"}),
        },
    ];
    assert.deepEqual(
        settings_components.get_sorted_options_list(option_values_1),
        expected_option_values,
    );

    const option_values_2 = {
        by_admins_only: {
            code: 1,
            description: $t({defaultMessage: "Admins"}),
        },
        by_members: {
            code: 2,
            description: $t({defaultMessage: "Admins, moderators and members"}),
        },
        by_full_members: {
            code: 3,
            description: $t({defaultMessage: "Admins, moderators and full members"}),
        },
    };
    expected_option_values = [
        {
            key: "by_admins_only",
            code: 1,
            description: $t({defaultMessage: "Admins"}),
        },
        {
            key: "by_full_members",
            code: 3,
            description: $t({defaultMessage: "Admins, moderators and full members"}),
        },
        {
            key: "by_members",
            code: 2,
            description: $t({defaultMessage: "Admins, moderators and members"}),
        },
    ];
    assert.deepEqual(
        settings_components.get_sorted_options_list(option_values_2),
        expected_option_values,
    );
});

test("test combined_code_language_options", ({override}) => {
    const default_options = Object.keys(pygments_data.langs).map((x) => ({
        name: x,
        unique_id: x,
    }));

    const expected_options_without_realm_playgrounds = [
        {
            is_setting_disabled: true,
            unique_id: "",
            name: $t({defaultMessage: "No language set"}),
        },
        ...default_options,
    ];

    const options_without_realm_playgrounds = settings_components.combined_code_language_options();
    assert.deepEqual(options_without_realm_playgrounds, expected_options_without_realm_playgrounds);

    override(realm, "realm_playgrounds", [
        {pygments_language: "custom_lang_1"},
        {pygments_language: "custom_lang_2"},
    ]);

    const expected_options_with_realm_playgrounds = [
        {
            is_setting_disabled: true,
            unique_id: "",
            name: $t({defaultMessage: "No language set"}),
        },
        {unique_id: "custom_lang_1", name: "custom_lang_1"},
        {unique_id: "custom_lang_2", name: "custom_lang_2"},
        ...default_options,
    ];

    const options_with_realm_playgrounds = settings_components.combined_code_language_options();
    assert.deepEqual(options_with_realm_playgrounds, expected_options_with_realm_playgrounds);
});

test("misc", ({override}) => {
    override(current_user, "is_admin", false);

    override(realm, "realm_name_changes_disabled", false);
    override(realm, "server_name_changes_disabled", false);
    settings_account.update_name_change_display();
    assert.ok(!$("#full_name").prop("disabled"));
    assert.ok(!$("#full_name_input_container").hasClass("disabled_setting_tooltip"));
    assert.ok(!$("label[for='full_name']").hasClass("cursor-text"));

    override(realm, "realm_name_changes_disabled", true);
    override(realm, "server_name_changes_disabled", false);
    settings_account.update_name_change_display();
    assert.ok($("#full_name").prop("disabled"));
    assert.ok($("#full_name_input_container").hasClass("disabled_setting_tooltip"));
    assert.ok($("label[for='full_name']").hasClass("cursor-text"));

    override(realm, "realm_name_changes_disabled", true);
    override(realm, "server_name_changes_disabled", true);
    settings_account.update_name_change_display();
    assert.ok($("#full_name").prop("disabled"));
    assert.ok($("#full_name_input_container").hasClass("disabled_setting_tooltip"));
    assert.ok($("label[for='full_name']").hasClass("cursor-text"));

    override(realm, "realm_name_changes_disabled", false);
    override(realm, "server_name_changes_disabled", true);
    settings_account.update_name_change_display();
    assert.ok($("#full_name").prop("disabled"));
    assert.ok($("#full_name_input_container").hasClass("disabled_setting_tooltip"));
    assert.ok($("label[for='full_name']").hasClass("cursor-text"));

    override(realm, "realm_email_changes_disabled", false);
    settings_account.update_email_change_display();
    assert.ok(!$("#change_email_button").hasClass("hide"));
    assert.ok(!$("label[for='change_email_button']").hasClass("cursor-text"));

    override(realm, "realm_email_changes_disabled", true);
    settings_account.update_email_change_display();
    assert.ok($("#change_email_button").hasClass("hide"));
    assert.ok($("label[for='change_email_button']").hasClass("cursor-text"));

    override(realm, "realm_avatar_changes_disabled", false);
    override(realm, "server_avatar_changes_disabled", false);
    settings_account.update_avatar_change_display();
    assert.ok(!$("#user-avatar-upload-widget .image_upload_button").hasClass("hide"));
    override(realm, "realm_avatar_changes_disabled", true);
    override(realm, "server_avatar_changes_disabled", false);
    settings_account.update_avatar_change_display();
    assert.ok($("#user-avatar-upload-widget .image_upload_button").hasClass("hide"));
    override(realm, "realm_avatar_changes_disabled", false);
    override(realm, "server_avatar_changes_disabled", true);
    settings_account.update_avatar_change_display();
    assert.ok($("#user-avatar-upload-widget .image_upload_button").hasClass("hide"));
    override(realm, "realm_avatar_changes_disabled", true);
    override(realm, "server_avatar_changes_disabled", true);
    settings_account.update_avatar_change_display();
    assert.ok($("#user-avatar-upload-widget .image_upload_button").hasClass("hide"));

    // If organization admin, these UI elements are never disabled.
    override(current_user, "is_admin", true);
    settings_account.update_name_change_display();
    assert.ok(!$("#full_name").prop("disabled"));
    assert.ok(!$("#full_name_input_container").hasClass("disabled_setting_tooltip"));
    assert.ok(!$("label[for='full_name']").hasClass("cursor-text"));

    settings_account.update_email_change_display();
    assert.ok(!$("#change_email_button").hasClass("hide"));

    settings_account.update_avatar_change_display();
    assert.ok(!$("#user-avatar-upload-widget .image_upload_button").hasClass("hide"));
});
