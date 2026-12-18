import assert from "node:assert/strict";

import type {Page} from "puppeteer";

import * as common from "./lib/common.ts";

type FeedState = {
    scroll_top: number;
    selected_id: number;
    selected_top: number;
    selected_bottom: number;
    feed_top: number;
    feed_bottom: number;
};

async function get_feed_state(page: Page): Promise<FeedState> {
    return await page.evaluate(() => {
        const msg_list = zulip_test.current_msg_list!;
        const selected_rect = msg_list.selected_row()[0]!.getBoundingClientRect();
        const navbar_rect = document
            .querySelector("#navbar-fixed-container")!
            .getBoundingClientRect();
        const sticky_header_rect = document
            .querySelector(".sticky_header")
            ?.getBoundingClientRect();
        return {
            scroll_top: document.documentElement.scrollTop,
            selected_id: msg_list.selected_id(),
            selected_top: selected_rect.top,
            selected_bottom: selected_rect.bottom,
            feed_top: navbar_rect.bottom + (sticky_header_rect?.height ?? 0),
            feed_bottom: document.querySelector("#compose")!.getBoundingClientRect().top,
        };
    });
}

// The selection follows a scroll only once scrolling stops, so the
// tests let scrolling stop before checking the selection or resizing.
async function wait_for_scrolling_to_stop(page: Page): Promise<void> {
    // Any pending scroll event fires before the next animation frame.
    await page.evaluate(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    await page.waitForFunction(() => !zulip_test.actively_scrolling);
}

async function select_message(page: Page, index: number): Promise<number> {
    const message_id = await page.evaluate((index) => {
        const msg_list = zulip_test.current_msg_list!;
        const message_id = msg_list.all_messages().at(index)!.id;
        msg_list.select_id(message_id, {then_scroll: true});
        return message_id;
    }, index);
    await wait_for_scrolling_to_stop(page);
    return message_id;
}

async function scroll_by(page: Page, distance: number): Promise<void> {
    await page.evaluate((distance) => {
        document.documentElement.scrollTop += distance;
    }, distance);
    await wait_for_scrolling_to_stop(page);
}

// The resize handler sets this CSS variable from the window height.
const max_compose_height_property = "--max-unmaximized-compose-height";

async function resize_window(
    page: Page,
    {width_change = 0, height_change = 0}: {width_change?: number; height_change?: number},
): Promise<void> {
    // The resize handler also records the window width, so a change in
    // either means that the handler has run.
    const before_resize = await page.evaluate(
        (property) => ({
            window_width: window.innerWidth,
            window_height: window.innerHeight,
            handler_width: zulip_test.resize_handler_width,
            max_compose_height: document.documentElement.style.getPropertyValue(property),
        }),
        max_compose_height_property,
    );
    await page.setViewport({
        width: before_resize.window_width + width_change,
        height: before_resize.window_height + height_change,
    });
    await page.waitForFunction(
        (property, before_resize) =>
            zulip_test.resize_handler_width !== before_resize.handler_width ||
            document.documentElement.style.getPropertyValue(property) !==
                before_resize.max_compose_height,
        {},
        max_compose_height_property,
        before_resize,
    );
    await wait_for_scrolling_to_stop(page);
}

// Fires a resize event that doesn't change the window size, like the
// ones for navbar banners.
async function dispatch_resize_event(page: Page): Promise<void> {
    // The resize handler sets this CSS variable again, which shows when
    // it has run.
    await page.evaluate((property) => {
        document.documentElement.style.removeProperty(property);
        window.dispatchEvent(new Event("resize"));
    }, max_compose_height_property);
    await page.waitForFunction(
        (property) => document.documentElement.style.getPropertyValue(property) !== "",
        {},
        max_compose_height_property,
    );
    await wait_for_scrolling_to_stop(page);
}

async function set_scroll_anchoring(page: Page, enabled: boolean): Promise<void> {
    await page.evaluate((enabled) => {
        document.documentElement.style.overflowAnchor = enabled ? "" : "none";
    }, enabled);
}

// Re-laying out the feed for a new window size can fire scroll events
// before the resize event, as WebKit does when widening clamps the
// scroll position. Firing scroll events until the next resize event
// keeps the feed scrolling when the resize handler runs.
async function keep_feed_scrolling_until_resize(page: Page): Promise<void> {
    await page.evaluate(() => {
        const fire_scroll = (): void => {
            document.dispatchEvent(new Event("scroll"));
        };
        fire_scroll();
        const interval = setInterval(fire_scroll, 20);
        window.addEventListener(
            "resize",
            () => {
                clearInterval(interval);
            },
            {once: true},
        );
    });
    assert.ok(await page.evaluate(() => zulip_test.actively_scrolling));
}

// How far past the edge of the feed the tests below move the
// relevant edge of the selected message.
const hidden_part_height = 60;
// How much of the selected message the tests below leave visible
// before a resize that hides it.
const visible_part_height = 130;

async function check_resize_does_not_scroll(page: Page, selected_id: number): Promise<void> {
    const check_feed_does_not_move = async (resize: () => Promise<void>): Promise<void> => {
        const before_resize = await get_feed_state(page);
        assert.equal(before_resize.selected_id, selected_id);
        await resize();
        const after_resize = await get_feed_state(page);
        assert.equal(after_resize.selected_id, selected_id);
        assert.equal(after_resize.scroll_top, before_resize.scroll_top);
    };

    await check_feed_does_not_move(async () => {
        await dispatch_resize_event(page);
    });

    await check_feed_does_not_move(async () => {
        await resize_window(page, {height_change: -10});
    });
    await resize_window(page, {height_change: 10});

    // Without scroll anchoring, rewrapping the feed leaves the scroll
    // position alone.
    await set_scroll_anchoring(page, false);
    await check_feed_does_not_move(async () => {
        await resize_window(page, {width_change: -10});
    });
    await resize_window(page, {width_change: 10});
    await set_scroll_anchoring(page, true);
}

async function test_resize_with_selected_message_bottom_hidden(page: Page): Promise<void> {
    console.log("Testing a resize when the bottom of the selected message is hidden");

    const selected_id = await select_message(page, -1);
    const {selected_bottom, feed_bottom} = await get_feed_state(page);
    await scroll_by(page, selected_bottom - (feed_bottom + hidden_part_height));

    const state = await get_feed_state(page);
    assert.ok(state.selected_top < state.feed_bottom);
    assert.ok(state.selected_bottom > state.feed_bottom);
    await check_resize_does_not_scroll(page, selected_id);
}

async function test_resize_with_selected_message_top_hidden(page: Page): Promise<void> {
    console.log("Testing a resize when the top of the selected message is hidden");

    const selected_id = await select_message(page, 0);
    const {selected_top, feed_top} = await get_feed_state(page);
    await scroll_by(page, selected_top - (feed_top - hidden_part_height));

    const state = await get_feed_state(page);
    assert.ok(state.selected_top < state.feed_top);
    assert.ok(state.selected_bottom > state.feed_top);
    await check_resize_does_not_scroll(page, selected_id);
}

async function test_resize_hiding_selected_message_below_feed(
    page: Page,
    {while_scrolling}: {while_scrolling: boolean},
): Promise<void> {
    console.log(
        "Testing a resize that hides the whole selected message below the feed" +
            (while_scrolling ? " during a scroll" : ""),
    );

    const selected_id = await select_message(page, -1);
    const {selected_top, feed_bottom} = await get_feed_state(page);
    await scroll_by(page, selected_top - (feed_bottom - visible_part_height));

    const before_resize = await get_feed_state(page);
    assert.equal(before_resize.selected_id, selected_id);
    assert.ok(before_resize.selected_top < before_resize.feed_bottom);

    // The compose box moves up by as much as the window shrinks.
    const height_change = -(visible_part_height + hidden_part_height);
    if (while_scrolling) {
        await keep_feed_scrolling_until_resize(page);
    }
    await resize_window(page, {height_change});

    const after_resize = await get_feed_state(page);
    assert.equal(after_resize.selected_id, selected_id);
    assert.ok(after_resize.scroll_top > before_resize.scroll_top);
    assert.ok(after_resize.selected_top >= after_resize.feed_top);
    assert.ok(after_resize.selected_top < after_resize.feed_bottom);

    await resize_window(page, {height_change: -height_change});
}

async function test_navbar_banner_hiding_selected_message(page: Page): Promise<void> {
    console.log("Testing a navbar banner that hides the whole selected message");

    const selected_id = await select_message(page, -1);
    const {selected_top, feed_bottom} = await get_feed_state(page);
    await scroll_by(page, selected_top - (feed_bottom - visible_part_height));

    const before_banner = await get_feed_state(page);
    assert.equal(before_banner.selected_id, selected_id);
    assert.ok(before_banner.selected_top < before_banner.feed_bottom);

    // A navbar banner makes the navbar taller, which moves the feed down.
    await page.evaluate((height) => {
        const banner = document.createElement("div");
        banner.id = "test-navbar-banner";
        banner.style.height = `${height}px`;
        document.querySelector("#navbar_alerts_wrapper")!.append(banner);
    }, visible_part_height + hidden_part_height);
    await dispatch_resize_event(page);

    const after_banner = await get_feed_state(page);
    assert.equal(after_banner.selected_id, selected_id);
    assert.ok(after_banner.scroll_top > before_banner.scroll_top);
    assert.ok(after_banner.selected_top >= after_banner.feed_top);
    assert.ok(after_banner.selected_top < after_banner.feed_bottom);

    await page.evaluate(() => {
        document.querySelector("#test-navbar-banner")!.remove();
    });
    await dispatch_resize_event(page);
}

async function test_resize_hiding_selected_message_above_feed(
    page: Page,
    {while_scrolling}: {while_scrolling: boolean},
): Promise<void> {
    console.log(
        "Testing a resize that hides the whole selected message above the feed" +
            (while_scrolling ? " during a scroll" : ""),
    );

    // Narrowing the window makes each message taller.
    const width_change = -700;
    await resize_window(page, {width_change});
    const selected_id = await select_message(page, 1);
    const {selected_bottom, feed_top} = await get_feed_state(page);
    await scroll_by(page, selected_bottom - (feed_top + visible_part_height));

    const before_resize = await get_feed_state(page);
    assert.equal(before_resize.selected_id, selected_id);
    assert.ok(before_resize.selected_top < before_resize.feed_top);

    // Scroll anchoring doesn't always keep the selected message in
    // place when the feed rewraps. Without it, widening the window
    // moves the selected message up with the shorter message above it.
    await set_scroll_anchoring(page, false);
    if (while_scrolling) {
        await keep_feed_scrolling_until_resize(page);
    }
    await resize_window(page, {width_change: -width_change});
    await set_scroll_anchoring(page, true);

    const after_resize = await get_feed_state(page);
    assert.equal(after_resize.selected_id, selected_id);
    assert.ok(after_resize.scroll_top < before_resize.scroll_top);
    assert.ok(after_resize.selected_top >= after_resize.feed_top);
    assert.ok(after_resize.selected_top < after_resize.feed_bottom);
}

async function test_resize_event_while_scrolling(page: Page): Promise<void> {
    console.log("Testing a resize event while the feed is scrolling");

    // A navbar banner can open or close after the window has been
    // resized, so start from a different window size.
    const height_change = -10;
    await resize_window(page, {height_change});
    const selected_id = await select_message(page, 0);
    const {selected_bottom, feed_top} = await get_feed_state(page);
    // The selection follows a scroll only once scrolling stops, so a
    // resize event during the scroll finds this message selected and
    // entirely above the feed. The event has no size change, like the
    // one for a navbar banner.
    const during_scroll = await page.evaluate(
        async (distance) => {
            document.documentElement.scrollTop += distance;
            // Let the scroll event fire.
            await new Promise((resolve) => requestAnimationFrame(resolve));
            const msg_list = zulip_test.current_msg_list!;
            const state = {
                scroll_top: document.documentElement.scrollTop,
                selected_id: msg_list.selected_id(),
                selected_bottom: msg_list.selected_row()[0]!.getBoundingClientRect().bottom,
            };
            window.dispatchEvent(new Event("resize"));
            return state;
        },
        selected_bottom - (feed_top - hidden_part_height),
    );
    assert.equal(during_scroll.selected_id, selected_id);
    assert.ok(during_scroll.selected_bottom < feed_top);

    // Once scrolling stops, the selection moves to a visible message.
    await wait_for_scrolling_to_stop(page);
    const after_scroll = await get_feed_state(page);
    assert.equal(after_scroll.scroll_top, during_scroll.scroll_top);
    assert.notEqual(after_scroll.selected_id, selected_id);
    assert.ok(after_scroll.selected_bottom > after_scroll.feed_top);
    assert.ok(after_scroll.selected_top < after_scroll.feed_bottom);

    await resize_window(page, {height_change: -height_change});
}

async function message_feed_resize_test(page: Page): Promise<void> {
    await common.log_in(page);
    await page.click("#left-sidebar-navigation-list .top_left_all_messages");
    await common.get_current_msg_list_id(page, true);

    // Each message is tall enough to stay selected while part of it
    // is scrolled out of view, and together they overflow the window,
    // so that there is room to scroll.
    const long_paragraph = Array.from({length: 200}, () => "resize").join(" ");
    const message_count = 5;
    await common.send_multiple_messages(
        page,
        Array.from({length: message_count}, (_, i) => ({
            stream_name: "Verona",
            topic: "resize",
            content: `long message ${i} ${long_paragraph}`,
        })),
    );
    assert.equal(
        await page.evaluate(() => zulip_test.current_msg_list!.all_messages().length),
        message_count,
    );

    await test_resize_with_selected_message_bottom_hidden(page);
    await test_resize_with_selected_message_top_hidden(page);
    await test_resize_hiding_selected_message_below_feed(page, {while_scrolling: false});
    await test_resize_hiding_selected_message_below_feed(page, {while_scrolling: true});
    await test_navbar_banner_hiding_selected_message(page);
    await test_resize_hiding_selected_message_above_feed(page, {while_scrolling: false});
    await test_resize_hiding_selected_message_above_feed(page, {while_scrolling: true});
    await test_resize_event_while_scrolling(page);
}

await common.run_test(message_feed_resize_test);
