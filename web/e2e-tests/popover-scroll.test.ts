import assert from "node:assert/strict";

import type {Page} from "puppeteer";
import type {PopperElement} from "tippy.js";

import * as common from "./lib/common.ts";

// Scrolls the page in steps, and returns how far each step moved the
// popover containing `content_selector` relative to its reference, as
// measured when the scroll event fires. The listener is registered in
// the capture phase, so it runs before Popper's own scroll handler
// repositions the popover.
async function popover_drift_while_scrolling(
    page: Page,
    content_selector: string,
): Promise<number[]> {
    return await page.evaluate(async (content_selector) => {
        const popper = document
            .querySelector(content_selector)!
            .closest<PopperElement>("[data-tippy-root]")!;
        const reference = popper._tippy!.reference;
        const offset = (): number =>
            popper.getBoundingClientRect().top - reference.getBoundingClientRect().top;
        let offset_before_step = 0;
        const drifts: number[] = [];
        const on_scroll = (): void => {
            drifts.push(Math.round(offset() - offset_before_step));
        };
        // The feed starts scrolled to the newest messages, so scroll up.
        const step = -40;
        window.addEventListener("scroll", on_scroll, {capture: true});
        for (let i = 0; i < 3; i += 1) {
            offset_before_step = offset();
            window.scrollBy(0, step);
            await new Promise((resolve) => requestAnimationFrame(resolve));
        }
        window.removeEventListener("scroll", on_scroll, {capture: true});
        return drifts;
    }, content_selector);
}

async function test_left_sidebar_view_menu(page: Page): Promise<void> {
    await page.hover("#left-sidebar-navigation-list .top_left_row.top_left_inbox");
    await page.click(".top_left_row .inbox-sidebar-menu-icon");
    await page.waitForSelector("[data-tippy-root] .popover-menu", {visible: true});

    assert.deepEqual(
        await popover_drift_while_scrolling(page, "[data-tippy-root] .popover-menu"),
        [0, 0, 0],
    );

    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-tippy-root] .popover-menu", {hidden: true});
}

async function test_message_edit_typeahead(page: Page): Promise<void> {
    await page.click("#left-sidebar-navigation-list .top_left_all_messages");
    const message = (await page.$$(".message-list .message_row")).at(-1);
    assert.ok(message !== undefined);
    await message.hover();
    const edit_button = await message.waitForSelector(".edit_content_button", {visible: true});
    assert.ok(edit_button !== null);
    await edit_button.click();
    await page.waitForSelector(".message_edit_content", {visible: true});
    await page.type(".message_edit_content", " @des");
    await page.waitForSelector("[data-tippy-root] .typeahead", {visible: true});

    assert.deepEqual(
        await popover_drift_while_scrolling(page, "[data-tippy-root] .typeahead"),
        [0, 0, 0],
    );
}

async function popover_scroll_test(page: Page): Promise<void> {
    // A short window, so that the page can scroll.
    await page.setViewport({width: 1400, height: 500});
    await common.log_in(page);
    await common.send_message(page, "stream", {
        stream_name: "Verona",
        topic: "popover scroll",
        content: "popover scroll test",
    });
    await common.get_current_msg_list_id(page);
    await page.click("#left-sidebar-navigation-list .top_left_all_messages");
    const message_list_id = await common.get_current_msg_list_id(page, true);
    await page.waitForSelector(
        `.message-list[data-message-list-id='${message_list_id}'] .message_row`,
        {visible: true},
    );
    assert.ok(
        await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight > 200),
        "The page must be able to scroll.",
    );

    await test_left_sidebar_view_menu(page);
    await test_message_edit_typeahead(page);
}

await common.run_test(popover_scroll_test);
