"use strict";

const assert = require("node:assert/strict");

const render_navbar_personal_menu_popover = require("../templates/popovers/navbar/navbar_personal_menu_popover.hbs");
const render_user_card_popover = require("../templates/popovers/user_card/user_card_popover.hbs");
const render_set_status_overlay = require("../templates/set_status_overlay.hbs");
const render_status_emoji = require("../templates/status_emoji.hbs");
const render_status_emoji_selector = require("../templates/status_emoji_selector.hbs");

const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const channel = mock_esm("../src/channel");
const emojisets = mock_esm("../src/emojisets");

const user_status = zrequire("user_status");
const emoji_codes = zrequire("../../static/generated/emoji/emoji_codes.json");
const emoji = zrequire("emoji");
const {initialize: initialize_realm_user_settings_defaults} = zrequire(
    "realm_user_settings_defaults",
);
const settings_preferences = zrequire("settings_preferences");
const {initialize_user_settings} = zrequire("user_settings");

const realm_user_settings_defaults = {emojiset: "google"};
initialize_realm_user_settings_defaults({realm_user_settings_defaults});

const user_settings = {emojiset: "google"};
initialize_user_settings({user_settings});

const emoji_params = {
    realm_emoji: {
        991: {
            id: "991",
            name: "example_realm_emoji",
            source_url: "/url/for/991",
            still_url: "/url/still/991",
            deactivated: false,
        },
        992: {
            id: "992",
            name: "deactivated_realm_emoji",
            source_url: "/url/for/992",
            still_url: "/url/still/992",
            deactivated: true,
        },
    },
    emoji_codes,
};

emoji.initialize(emoji_params);

function initialize() {
    const params = {
        user_status: {
            1: {status_text: "in a meeting"},
            4: {emoji_name: "smiley", emoji_code: "1f603", reaction_type: "unicode_emoji"},
            5: {
                emoji_name: "deactivated_realm_emoji",
                emoji_code: "992",
                reaction_type: "realm_emoji",
            },
        },
    };
    user_status.initialize(params);
}

run_test("basics", () => {
    initialize();

    assert.deepEqual(user_status.get_status_emoji(5), {
        emoji_code: "992",
        emoji_name: "deactivated_realm_emoji",
        reaction_type: "realm_emoji",
        url: "/url/for/992",
        still_url: "/url/still/992",
    });

    user_status.set_status_emoji({
        id: 1,
        user_id: 5,
        type: "user_status",
        emoji_code: "991",
        emoji_name: "example_realm_emoji",
        reaction_type: "realm_emoji",
        status_text: "",
    });

    assert.deepEqual(user_status.get_status_emoji(5), {
        emoji_code: "991",
        emoji_name: "example_realm_emoji",
        reaction_type: "realm_emoji",
        still_url: "/url/still/991",
        url: "/url/for/991",
    });

    assert.equal(user_status.get_status_text(1), "in a meeting");

    user_status.set_status_text({
        id: 2,
        user_id: 2,
        type: "user_status",
        status_text: "out to lunch",
        emoji_name: "",
        emoji_code: "",
        reaction_type: "",
    });
    assert.equal(user_status.get_status_text(2), "out to lunch");

    user_status.set_status_text({
        user_id: 2,
        status_text: "",
    });
    assert.equal(user_status.get_status_text(2), undefined);

    user_status.set_status_emoji({
        id: 3,
        user_id: 2,
        type: "user_status",
        emoji_name: "smiley",
        emoji_code: "1f603",
        reaction_type: "unicode_emoji",
        status_text: "",
    });
    assert.deepEqual(user_status.get_status_emoji(2), {
        emoji_name: "smiley",
        emoji_code: "1f603",
        reaction_type: "unicode_emoji",
    });

    user_status.set_status_emoji({
        id: 4,
        user_id: 2,
        type: "user_status",
        emoji_name: "",
        emoji_code: "",
        reaction_type: "unicode_emoji",
        status_text: "",
    });
    assert.deepEqual(user_status.get_status_emoji(2), undefined);
});

run_test("server", () => {
    initialize();

    let sent_data;
    let success;

    channel.post = (opts) => {
        sent_data = opts.data;
        assert.equal(opts.url, "/json/users/me/status");
        success = opts.success;
    };

    assert.equal(sent_data, undefined);

    let called;

    user_status.server_update_status({
        status_text: "out to lunch",
        success() {
            called = true;
        },
    });

    success();
    assert.ok(called);
});

run_test("defensive checks", () => {
    assert.throws(
        () =>
            user_status.set_status_emoji({
                id: 1,
                status_text: "",
                type: "user_status",
                user_id: 5,
                emoji_name: "emoji",
                // no status code or reaction type.
            }),
        {
            name: "$ZodError",
        },
    );

    assert.throws(
        () =>
            user_status.set_status_emoji({
                id: 2,
                type: "user_status",
                user_id: 5,
                reaction_type: "realm_emoji",
                emoji_name: "does_not_exist",
                emoji_code: "fake_code",
                status_text: "",
            }),
        {
            name: "Error",
            message: "Cannot find realm emoji for code 'fake_code'.",
        },
    );
});

run_test("status emojis render as images even under text emojiset", ({override}) => {
    initialize();
    override(user_settings, "emojiset", "text");

    const unicode_emoji_info = user_status.get_status_emoji(4);
    assert.deepEqual(unicode_emoji_info, {
        emoji_name: "smiley",
        emoji_code: "1f603",
        reaction_type: "unicode_emoji",
    });
    const realm_emoji_info = user_status.get_status_emoji(5);
    assert.deepEqual(realm_emoji_info, {
        emoji_code: "992",
        emoji_name: "deactivated_realm_emoji",
        reaction_type: "realm_emoji",
        url: "/url/for/992",
        still_url: "/url/still/992",
    });

    for (const html of [
        render_status_emoji(unicode_emoji_info),
        render_status_emoji_selector({selected_emoji: unicode_emoji_info}),
        render_set_status_overlay({
            default_status_messages_and_emoji_info: [
                {status_text: "Busy", emoji: unicode_emoji_info},
            ],
            selected_emoji: unicode_emoji_info,
        }),
        render_navbar_personal_menu_popover({
            user_id: 4,
            user_avatar: "/avatar/4",
            user_is_guest: false,
            is_active: true,
            user_circle_class: "user-circle-active",
            user_last_seen_time_status: "Active now",
            user_full_name: "Alice",
            user_type: "Member",
            status_content_available: true,
            status_emoji_info: unicode_emoji_info,
            show_placeholder_for_status_text: false,
            status_text: "Busy",
            invisible_mode: false,
            color_scheme_values: {
                automatic: {code: 1},
                light: {code: 2},
                dark: {code: 3},
            },
            user_color_scheme: 1,
            web_font_size_px: 14,
            web_line_height_percent: 122,
        }),
        render_user_card_popover({
            user_id: 4,
            user_avatar: "/avatar/4",
            user_is_guest: false,
            is_active: true,
            is_bot: false,
            is_system_bot: false,
            user_circle_class: "user-circle-active",
            user_full_name: "Alice",
            user_type: "Member",
            status_content_available: true,
            status_emoji_info: unicode_emoji_info,
            show_placeholder_for_status_text: false,
            status_text: "Busy",
            is_me: false,
            invisible_mode: false,
            show_last_active_status: false,
            user_last_seen_time_status: "Active now",
            user_time: undefined,
            is_imported_stub: false,
            spectator_view: false,
            user_email: "alice@example.com",
            display_profile_fields: [],
            can_send_private_message: true,
            private_message_class: "send_dm",
            has_message_context: false,
            user_mention_syntax: "@**Alice**",
            pm_with_url: "#narrow/dm/4-Alice",
            sent_by_url: "#narrow/sender/4",
            show_manage_section: false,
            can_mute: false,
            can_unmute: false,
            can_manage_user: false,
        }),
    ]) {
        assert.ok(!html.includes("emoji_alt_code"));
        assert.ok(html.includes("emoji-1f603"));
    }

    const realm_html = render_status_emoji(realm_emoji_info);
    assert.ok(!realm_html.includes("emoji_alt_code"));
    assert.ok(realm_html.includes('src="/url/still/992"'));
});

run_test("text emojiset falls back to org default emojiset or google", async ({override}) => {
    override(user_settings, "emojiset", "twitter");
    override(realm_user_settings_defaults, "emojiset", "google");
    assert.equal(settings_preferences.get_effective_emojiset(), "twitter");

    override(user_settings, "emojiset", "text");
    override(realm_user_settings_defaults, "emojiset", "twitter");
    assert.equal(settings_preferences.get_effective_emojiset(), "twitter");

    const selected = [];
    override(emojisets, "select", async (name) => {
        selected.push(name);
    });
    settings_preferences.select_effective_emojiset();
    $("#user-emoji-settings").set_find_results(".emoji-preferences-settings-status", []);
    await settings_preferences.report_emojiset_change({
        container: "#user-emoji-settings",
        settings_object: user_settings,
        for_realm_settings: false,
    });

    override(realm_user_settings_defaults, "emojiset", "text");
    assert.equal(settings_preferences.get_effective_emojiset(), "google");
    settings_preferences.select_effective_emojiset();

    assert.deepEqual(selected, ["twitter", "twitter", "google"]);
});
