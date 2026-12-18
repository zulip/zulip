"use strict";

const assert = require("node:assert/strict");

const {JSDOM} = require("jsdom");

const render_realm_emoji = require("../templates/realm_emoji.hbs");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const {initialize_user_settings} = zrequire("user_settings");
const emoji_hover_animation = zrequire("emoji_hover_animation");

const user_settings = {web_animate_image_previews: "on_hover"};
initialize_user_settings({user_settings});

const TRIGGER_SELECTOR = ".emoji-animation-hover-area, img.emoji[data-animated-url]";
const ANIMATED_EMOJI_SELECTOR = "img.emoji[data-animated-url]";

const {window} = new JSDOM("");

function render_emoji_img(context) {
    const template = window.document.createElement("template");
    template.innerHTML = render_realm_emoji(context);
    // The partial is used inline next to text, so it must emit the
    // <img> alone, with no whitespace around it.
    assert.equal(template.content.childNodes.length, 1);
    const img = template.content.firstChild;
    assert.equal(img.tagName, "IMG");
    return img;
}

run_test("realm_emoji partial", () => {
    // An animated emoji starts on its still frame unless the setting is
    // "always", and carries both URLs whatever the setting, so that the
    // hover handler can swap between them, including after the setting
    // changes.
    for (const [emoji_animation_setting, expected_src] of [
        ["always", "/animated.gif"],
        ["on_hover", "/still.png"],
        ["never", "/still.png"],
        [undefined, "/still.png"],
    ]) {
        const img = render_emoji_img({
            url: "/animated.gif",
            still_url: "/still.png",
            emoji_animation_setting,
        });
        assert.equal(img.getAttribute("src"), expected_src);
        assert.equal(img.getAttribute("data-animated-url"), "/animated.gif");
        assert.equal(img.getAttribute("data-still-url"), "/still.png");
    }

    // An emoji with no still frame isn't animated, so it shows its only
    // image, and has nothing for the hover handler to swap.
    for (const emoji_animation_setting of ["always", "on_hover", "never"]) {
        const img = render_emoji_img({
            url: "/static.png",
            still_url: null,
            emoji_animation_setting,
        });
        assert.equal(img.getAttribute("src"), "/static.png");
        assert.ok(!img.hasAttribute("data-animated-url"));
        assert.ok(!img.hasAttribute("data-still-url"));
    }

    // A surface that always animates must not give the hover handler
    // anything to swap, or it would follow the user's setting after all.
    for (const emoji_animation_setting of ["always", "on_hover", "never", undefined]) {
        const img = render_emoji_img({
            url: "/animated.gif",
            still_url: "/still.png",
            emoji_animation_setting,
            always_animate: true,
        });
        assert.equal(img.getAttribute("src"), "/animated.gif");
        assert.ok(!img.hasAttribute("data-animated-url"));
        assert.ok(!img.hasAttribute("data-still-url"));
    }

    // Optional attributes are emitted only when given.
    const plain = render_emoji_img({url: "/static.png"});
    assert.equal(plain.getAttribute("class"), "emoji");
    for (const attribute of ["alt", "data-tippy-content", "loading"]) {
        assert.ok(!plain.hasAttribute(attribute));
    }

    const decorated = render_emoji_img({
        url: "/static.png",
        custom_classes: "status-emoji status-emoji-name",
        alt: "party parrot",
        tippy_emoji_name: "party_parrot",
        lazy: true,
    });
    assert.equal(decorated.getAttribute("class"), "emoji status-emoji status-emoji-name");
    assert.equal(decorated.getAttribute("alt"), "party parrot");
    assert.equal(decorated.getAttribute("data-tippy-content"), ":party_parrot:");
    assert.equal(decorated.getAttribute("loading"), "lazy");
});

function get_trigger_handler() {
    emoji_hover_animation.initialize();
    return $("body").get_on_handler("mouseenter mouseleave focusin focusout", TRIGGER_SELECTOR);
}

// Builds an animated emoji stub in the state the `realm_emoji` partial
// renders for `on_hover` mode: showing the still frame, with both URLs
// available for the swap.
function make_animated_emoji(name, {inside_hover_area = false} = {}) {
    const $emoji = $.create(name);
    $emoji.attr("src", `${name}-still.png`);
    $emoji.attr("data-still-url", `${name}-still.png`);
    $emoji.attr("data-animated-url", `${name}-animated.png`);
    $emoji.set_matches(".emoji-animation-hover-area", false);
    $emoji.set_matches(ANIMATED_EMOJI_SELECTOR, true);
    $emoji.set_matches(":hover", false);
    $emoji.set_matches(":focus-visible", false);
    $emoji.set_find_results(":focus-visible", []);
    $emoji.set_closest_results(
        ".emoji-animation-hover-area",
        inside_hover_area ? [$.create(`${name}-ancestor-area`)] : [],
    );
    return $emoji;
}

function make_hover_area(name, emojis) {
    const $area = $.create(name);
    $area.set_matches(".emoji-animation-hover-area", true);
    $area.set_matches(ANIMATED_EMOJI_SELECTOR, false);
    $area.set_matches(":hover", false);
    $area.set_matches(":focus-visible", false);
    $area.set_find_results(":focus-visible", []);
    $area.set_find_results(ANIMATED_EMOJI_SELECTOR, emojis);
    return $area;
}

function hover(handler, $trigger) {
    $trigger.set_matches(":hover", true);
    handler.call($trigger[0]);
}

function unhover(handler, $trigger) {
    $trigger.set_matches(":hover", false);
    handler.call($trigger[0]);
}

function focus_in(handler, $trigger) {
    $trigger.set_matches(":focus-visible", true);
    handler.call($trigger[0]);
}

function focus_out(handler, $trigger) {
    $trigger.set_matches(":focus-visible", false);
    handler.call($trigger[0]);
}

function focus_in_descendant(handler, $trigger) {
    $trigger.set_find_results(":focus-visible", [$.create("focused-descendant")]);
    handler.call($trigger[0]);
}

function focus_out_descendant(handler, $trigger) {
    $trigger.set_find_results(":focus-visible", []);
    handler.call($trigger[0]);
}

run_test("emoji is its own trigger", () => {
    const handler = get_trigger_handler();
    const $emoji = make_animated_emoji("img.solo-emoji");

    hover(handler, $emoji);
    assert.equal($emoji.attr("src"), "img.solo-emoji-animated.png");

    unhover(handler, $emoji);
    assert.equal($emoji.attr("src"), "img.solo-emoji-still.png");
});

run_test("ancestor hover area owns the swap", () => {
    const handler = get_trigger_handler();
    const $first = make_animated_emoji("img.first-emoji", {inside_hover_area: true});
    const $second = make_animated_emoji("img.second-emoji", {inside_hover_area: true});
    const $area = make_hover_area(".reaction-pill", [...$first, ...$second]);

    // Hovering the area animates every animated emoji inside it.
    hover(handler, $area);
    assert.equal($first.attr("src"), "img.first-emoji-animated.png");
    assert.equal($second.attr("src"), "img.second-emoji-animated.png");

    unhover(handler, $area);
    assert.equal($first.attr("src"), "img.first-emoji-still.png");
    assert.equal($second.attr("src"), "img.second-emoji-still.png");

    // The emoji's own event is a no-op, so the same pointer movement
    // doesn't run the swap twice.
    hover(handler, $area);
    hover(handler, $first);
    assert.equal($first.attr("src"), "img.first-emoji-animated.png");
    unhover(handler, $first);
    assert.equal(
        $first.attr("src"),
        "img.first-emoji-animated.png",
        "leaving the emoji for elsewhere in the hover area keeps it animating",
    );
});

run_test("keyboard focus animates too", () => {
    const handler = get_trigger_handler();
    const $emoji = make_animated_emoji("img.focusable-emoji");
    // A set-status option is itself the keyboard target.
    const $area = make_hover_area(".user-status-value", [...$emoji]);

    focus_in(handler, $area);
    assert.equal($emoji.attr("src"), "img.focusable-emoji-animated.png");

    // Moving the mouse off a still-focused trigger must not stop it.
    hover(handler, $area);
    unhover(handler, $area);
    assert.equal($emoji.attr("src"), "img.focusable-emoji-animated.png");

    focus_out(handler, $area);
    assert.equal($emoji.attr("src"), "img.focusable-emoji-still.png");

    // A buddy list row instead wraps a focusable link.
    focus_in_descendant(handler, $area);
    assert.equal($emoji.attr("src"), "img.focusable-emoji-animated.png");

    focus_out_descendant(handler, $area);
    assert.equal($emoji.attr("src"), "img.focusable-emoji-still.png");
});

run_test("emoji with no animated URL is left alone", () => {
    const handler = get_trigger_handler();
    const $area = make_hover_area(".pill-with-static-emoji", []);
    const $static_emoji = $.create("img.static-emoji");
    $static_emoji.attr("src", "static.png");
    $static_emoji.set_matches(".emoji-animation-hover-area", false);
    $static_emoji.set_matches(ANIMATED_EMOJI_SELECTOR, false);
    $static_emoji.set_matches(":hover", false);
    $static_emoji.set_matches(":focus-visible", false);
    $static_emoji.set_find_results(":focus-visible", []);

    hover(handler, $area);
    hover(handler, $static_emoji);
    assert.equal($static_emoji.attr("src"), "static.png");
});

run_test("other animation settings ignore hover", ({override}) => {
    const handler = get_trigger_handler();

    // Surfaces that aren't rerendered when the setting changes keep their
    // markup from the previous setting, so the handler has to follow the
    // current setting rather than the markup.
    override(user_settings, "web_animate_image_previews", "always");
    const $always = make_animated_emoji("img.always-emoji");
    hover(handler, $always);
    assert.equal($always.attr("src"), "img.always-emoji-animated.png");
    unhover(handler, $always);
    assert.equal($always.attr("src"), "img.always-emoji-animated.png");

    override(user_settings, "web_animate_image_previews", "never");
    const $never = make_animated_emoji("img.never-emoji");
    hover(handler, $never);
    assert.equal($never.attr("src"), "img.never-emoji-still.png");
    unhover(handler, $never);
    assert.equal($never.attr("src"), "img.never-emoji-still.png");
});

run_test("update_all_rendered_emojis", ({override}) => {
    const $emoji = make_animated_emoji("img.rendered-emoji");
    $.set_results(ANIMATED_EMOJI_SELECTOR, [...$emoji]);

    override(user_settings, "web_animate_image_previews", "always");
    emoji_hover_animation.update_all_rendered_emojis();
    assert.equal($emoji.attr("src"), "img.rendered-emoji-animated.png");

    override(user_settings, "web_animate_image_previews", "never");
    emoji_hover_animation.update_all_rendered_emojis();
    assert.equal($emoji.attr("src"), "img.rendered-emoji-still.png");

    override(user_settings, "web_animate_image_previews", "always");
    emoji_hover_animation.update_all_rendered_emojis();
    override(user_settings, "web_animate_image_previews", "on_hover");
    emoji_hover_animation.update_all_rendered_emojis();
    assert.equal($emoji.attr("src"), "img.rendered-emoji-still.png");
});
