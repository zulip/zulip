"use strict";

const assert = require("node:assert/strict");

const {JSDOM} = require("jsdom");

const {mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");
const {page_params} = require("./lib/zpage_params.cjs");

const {window} = new JSDOM("");
set_global("document", window.document);

const fake_message = {id: 42};
let toggled_reaction;
let picker_started;
let login_prompted = false;

const emoji_picker = mock_esm("../src/emoji_picker", {
    get_frequently_used_emojis: () => [
        {
            name: "100",
            display_name: "100",
            aliases: ["100", "hundred"],
            is_realm_emoji: false,
            emoji_code: "1f4af",
            has_reacted: false,
        },
        {
            name: "tada",
            display_name: "tada",
            aliases: ["tada"],
            is_realm_emoji: false,
            emoji_code: "1f389",
            has_reacted: false,
        },
        {
            name: "green_tick",
            display_name: "green_tick",
            aliases: ["green_tick"],
            is_realm_emoji: true,
            url: "/static/emoji/green_tick.png",
            has_reacted: false,
        },
        {
            name: "heart",
            display_name: "heart",
            aliases: ["heart"],
            is_realm_emoji: false,
            emoji_code: "2764",
            has_reacted: false,
        },
        {
            name: "rocket",
            display_name: "rocket",
            aliases: ["rocket"],
            is_realm_emoji: false,
            emoji_code: "1f680",
            has_reacted: false,
        },
        {
            name: "octopus",
            display_name: "octopus",
            aliases: ["octopus"],
            is_realm_emoji: false,
            emoji_code: "1f419",
            has_reacted: false,
        },
    ],
    start_picker_for_message_reaction(reference, message_id) {
        picker_started = {reference, message_id};
    },
});

mock_esm("../src/emoji", {
    get_emoji_details_by_name(emoji_name) {
        if (emoji_name === "green_tick") {
            return {
                emoji_name,
                reaction_type: "realm_emoji",
                emoji_code: "31",
            };
        }
        const code_map = {
            100: "1f4af",
            tada: "1f389",
            heart: "2764",
            rocket: "1f680",
        };
        return {
            emoji_name,
            reaction_type: "unicode_emoji",
            emoji_code: code_map[emoji_name],
        };
    },
});

mock_esm("../src/reactions", {
    get_local_reaction_id: (details) => `${details.reaction_type},${details.emoji_code}`,
    current_user_has_reacted_to_emoji: (message, local_id) =>
        message === fake_message &&
        (local_id === "unicode_emoji,1f4af" || local_id === "realm_emoji,31"),
    toggle_emoji_reaction(message, emoji_name) {
        toggled_reaction = {message, emoji_name};
    },
});

mock_esm("../src/message_store", {
    get: (message_id) => (message_id === 42 ? fake_message : undefined),
});

mock_esm("../src/spectators", {
    login_to_access() {
        login_prompted = true;
    },
});

const message_list_tooltips = zrequire("message_list_tooltips");

run_test("build_quick_emoji_reactions_content renders top 5 emojis and reacted state", () => {
    const fragment = message_list_tooltips.build_quick_emoji_reactions_content(42);
    const bar = fragment.querySelector(".quick-emoji-reactions-bar");
    assert.ok(bar !== null);
    assert.equal(bar.getAttribute("data-message-id"), "42");

    const items = [...fragment.querySelectorAll(".quick-emoji-reaction-item")];
    assert.equal(items.length, 5);
    assert.deepEqual(
        items.map((item) => item.getAttribute("data-emoji-name")),
        ["100", "tada", "green_tick", "heart", "rocket"],
    );
    assert.deepEqual(
        items.map((item) => item.classList.contains("reacted")),
        [true, false, true, false, false],
    );
    assert.deepEqual(
        items.map((item) => item.getAttribute("aria-pressed")),
        ["true", "false", "true", "false", "false"],
    );
    assert.ok(items[0].querySelector(".emoji.emoji-1f4af") !== null);
    const custom_img = items[2].querySelector("img.emoji");
    assert.ok(custom_img !== null);
    assert.equal(custom_img.getAttribute("src"), "/static/emoji/green_tick.png");
    assert.ok(fragment.querySelector(".quick-emoji-more-button") !== null);
});

run_test("quick emoji click handlers toggle reaction or open full picker", () => {
    message_list_tooltips.register_quick_emoji_reaction_handlers();
    const emoji_click_handler = $("body").get_on_handler("click", ".quick-emoji-reaction-item");
    const more_click_handler = $("body").get_on_handler("click", ".quick-emoji-more-button");

    const $bar = $.create("quick-bar-stub");
    $bar.attr("data-message-id", "42");

    let hidden_count = 0;
    const container_el = {stub: "container"};
    const $container = $.create("container-stub", {elements: [container_el]});
    const $reference = $.create("reference-stub");
    $reference.set_find_results(".emoji-message-control-button-container", $container);

    const $tippy_root = $.create("tippy-root-stub", {
        elements: [
            {
                _tippy: {
                    reference: $reference[0],
                    hide() {
                        hidden_count += 1;
                    },
                },
            },
        ],
    });

    const $item = $.create("emoji-item-stub");
    $item.attr("data-emoji-name", "heart");
    $item.set_closest_results(".quick-emoji-reactions-bar", $bar);
    $item.set_closest_results(".quick-emoji-reactions-tooltip-root", $tippy_root);

    const $more = $.create("more-button-stub");
    $more.set_closest_results(".quick-emoji-reactions-bar", $bar);
    $more.set_closest_results(".quick-emoji-reactions-tooltip-root", $tippy_root);

    const event = {preventDefault() {}, stopPropagation() {}};
    page_params.is_spectator = false;
    toggled_reaction = undefined;
    emoji_click_handler.call($item[0], event);
    assert.deepEqual(toggled_reaction, {message: fake_message, emoji_name: "heart"});
    assert.equal(hidden_count, 1);

    picker_started = undefined;
    more_click_handler.call($more[0], event);
    assert.deepEqual(picker_started, {reference: container_el, message_id: 42});
    assert.equal(hidden_count, 2);

    page_params.is_spectator = true;
    toggled_reaction = undefined;
    picker_started = undefined;
    login_prompted = false;
    emoji_click_handler.call($item[0], event);
    assert.equal(login_prompted, true);
    assert.equal(toggled_reaction, undefined);

    login_prompted = false;
    more_click_handler.call($more[0], event);
    assert.equal(login_prompted, true);
    assert.equal(picker_started, undefined);
    page_params.is_spectator = false;

    assert.ok(emoji_picker);
});
