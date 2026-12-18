"use strict";

const assert = require("node:assert/strict");

const render_input_pill = require("../templates/input_pill.hbs");
const render_pm_list_item = require("../templates/pm_list_item.hbs");
const render_presence_row = require("../templates/presence_row.hbs");
const render_users_with_status_icons = require("../templates/users_with_status_icons.hbs");

const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const channel = mock_esm("../src/channel");

const user_status = zrequire("user_status");
const emoji_codes = zrequire("../../static/generated/emoji/emoji_codes.json");
const emoji = zrequire("emoji");
const {initialize_user_settings} = zrequire("user_settings");

const user_settings = {emojiset: "google", web_animate_image_previews: "on_hover"};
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
        emoji_alt_code: false,
        emoji_animation_setting: "on_hover",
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
        emoji_alt_code: false,
        emoji_animation_setting: "on_hover",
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
        emoji_alt_code: false,
        emoji_animation_setting: "on_hover",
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

run_test("emoji_alt_code follows the current emojiset", ({override}) => {
    // The `text` emojiset renders a status emoji as `:name:` text
    // rather than an image, which status_emoji.hbs decides from
    // emoji_alt_code; this has to track the emojiset setting both at
    // page load and after it changes.
    initialize();
    assert.equal(user_status.get_status_emoji(5).emoji_alt_code, false);

    override(user_settings, "emojiset", "text");
    assert.equal(user_status.get_status_emoji(5).emoji_alt_code, true);
    assert.equal(user_status.get_status_emoji(4).emoji_alt_code, true);

    override(user_settings, "emojiset", "google");
    assert.equal(user_status.get_status_emoji(5).emoji_alt_code, false);
});

run_test("emoji_animation_setting follows the current setting", ({override}) => {
    // realm_emoji.hbs decides whether to show the animated or still
    // image from emoji_animation_setting; this has to track the
    // web_animate_image_previews setting both at page load and after
    // it changes.
    initialize();
    assert.equal(user_status.get_status_emoji(5).emoji_animation_setting, "on_hover");

    override(user_settings, "web_animate_image_previews", "always");
    assert.equal(user_status.get_status_emoji(5).emoji_animation_setting, "always");
    assert.equal(user_status.get_status_emoji(4).emoji_animation_setting, "always");

    override(user_settings, "web_animate_image_previews", "never");
    assert.equal(user_status.get_status_emoji(5).emoji_animation_setting, "never");
});

run_test("only an animated status emoji makes a hover area", () => {
    // emoji_hover_animation.ts searches a hover area for animated emoji
    // on every mouseenter and mouseleave, so only a status emoji that
    // can animate turns its surroundings into one.
    initialize();
    const animated = user_status.get_status_emoji(5);
    const static_custom = {...animated, url: "/static.png", still_url: null};
    const unicode = user_status.get_status_emoji(4);
    const no_status = user_status.get_status_emoji(1);
    assert.equal(no_status, undefined);

    const renderers = [
        (status_emoji_info) =>
            render_presence_row({
                user_id: 1,
                name: "Iago",
                href: "#",
                user_circle_class: "user-circle-active",
                status_text: "",
                num_unread: 0,
                user_list_style: {WITH_STATUS: true},
                status_emoji_info,
            }),
        (status_emoji_info) =>
            render_pm_list_item({
                user_ids_string: "1",
                url: "#",
                user_circle_class: "user-circle-active",
                recipients: "Iago",
                unread: 0,
                status_emoji_info,
            }),
        (status_emoji_info) =>
            render_input_pill({
                display_value: "Iago",
                user_id: 1,
                has_status: status_emoji_info !== undefined,
                status_emoji_info,
            }),
        (status_emoji_info) =>
            render_users_with_status_icons({users: [{name: "Iago", status_emoji_info}]}),
    ];
    for (const render of renderers) {
        assert.ok(render(animated).includes("emoji-animation-hover-area"));
        assert.ok(!render(static_custom).includes("emoji-animation-hover-area"));
        assert.ok(!render(unicode).includes("emoji-animation-hover-area"));
        assert.ok(!render(no_status).includes("emoji-animation-hover-area"));
    }
});
