import assert from "node:assert/strict";

import type {Page} from "puppeteer";

import * as common from "./lib/common.ts";

async function open_read_receipts_modal(page: Page): Promise<void> {
    await page.click("#left-sidebar-navigation-list .top_left_all_messages");
    await page.waitForSelector(".focused-message-list .selected_message", {visible: true});
    await page.keyboard.down("Shift");
    await page.keyboard.press("V");
    await page.keyboard.up("Shift");
    await common.wait_for_micromodal_to_open(page);
}

async function test_escape_closes_only_user_card(page: Page): Promise<void> {
    await open_read_receipts_modal(page);
    const reader_selector = "#read_receipts_modal .view_user_profile";
    await page.waitForSelector(reader_selector, {visible: true});
    await page.click(reader_selector);
    await page.waitForSelector(".user-card-popover-root", {visible: true});
    // The user card is attached to the body, so this focus is outside the modal.
    await page.waitForSelector(".user-card-popover-root .popover-menu-link:focus");

    // Escape should close the user card, but not the modal behind it.
    await page.keyboard.press("Escape");
    await page.waitForSelector(".user-card-popover-root", {hidden: true});
    // Unlike the modal--open class, aria-hidden changes synchronously
    // when Micromodal closes a modal.
    const is_modal_still_open = await page.evaluate(
        () =>
            document.querySelector("#read_receipts_modal")?.getAttribute("aria-hidden") === "false",
    );
    assert.ok(is_modal_still_open);

    // A second Escape should close the modal.
    await page.keyboard.press("Escape");
    await common.wait_for_micromodal_to_close(page);
}

async function modals_test(page: Page): Promise<void> {
    await common.log_in(page);
    await test_escape_closes_only_user_card(page);
}

await common.run_test(modals_test);
