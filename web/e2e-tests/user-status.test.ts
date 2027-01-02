import assert from "node:assert/strict";

import type {Page} from "puppeteer";

import * as common from "./lib/common.ts";

const laughing_emoji_selector = ".emoji-1f606";

async function open_set_user_status_modal(page: Page): Promise<void> {
    await page.click("#personal-menu");
    await page.waitForSelector("#personal-menu-dropdown", {visible: true});
    // We are using evaluate to click because it is very hard to detect if
    // the personal menu popover has opened.
    await page.evaluate(() => {
        document.querySelector<HTMLAnchorElement>(".update_status_text")!.click();
    });

    // Wait for the modal to completely open.
    await common.wait_for_micromodal_to_open(page);
}

async function pick_status_emoji(page: Page, emoji_selector: string): Promise<void> {
    await page.click("#selected_emoji .status-emoji-wrapper");
    await page.waitForSelector(`.emoji-popover ${emoji_selector}`, {visible: true});
    await page.click(`.emoji-popover ${emoji_selector}`);
    await page.waitForSelector(".emoji-picker-popover", {hidden: true});
}

async function test_user_status(page: Page): Promise<void> {
    await open_set_user_status_modal(page);
    // Check by clicking on common statues.
    await page.click(".user-status-option:nth-child(2) .user-status-value");
    await page.waitForFunction(
        () => document.querySelector<HTMLInputElement>(".user-status")!.value === "In a meeting",
    );
    // It should select calendar emoji.
    await page.waitForSelector(".selected-emoji.emoji-1f4c5");

    // Clear everything.
    await page.click("#clear_status_message_button");
    await page.waitForFunction(
        () => document.querySelector<HTMLInputElement>(".user-status")!.value === "",
    );
    await page.waitForSelector(".status-emoji-wrapper .smiley-icon", {visible: true});

    // Manually adding everything.
    await page.type(".user-status", "Busy");
    await pick_status_emoji(page, laughing_emoji_selector);
    await page.waitForSelector(`.selected-emoji${laughing_emoji_selector}`);

    await page.click("#set-user-status-modal .dialog_submit_button");
    // It should close the modal after saving.
    await page.waitForSelector("#set-user-status-modal", {hidden: true});

    // Check if the emoji is added in user presence list.
    await page.waitForSelector(`.user-presence-link .status-emoji${laughing_emoji_selector}`);
}

async function test_escape_closes_only_emoji_picker(page: Page): Promise<void> {
    await open_set_user_status_modal(page);
    await page.click(".status-emoji-wrapper");
    await page.waitForSelector(".emoji-popover", {visible: true});
    await page.waitForSelector("#emoji-popover-filter:focus");

    // Escape should close the emoji picker, but not the modal behind it.
    await page.keyboard.press("Escape");
    await page.waitForSelector(".emoji-picker-popover", {hidden: true});
    // Unlike the modal--open class, aria-hidden changes synchronously
    // when Micromodal closes a modal.
    const is_modal_still_open = await page.evaluate(
        () =>
            document
                .querySelector(".micromodal:has(#set-user-status-modal)")!
                .getAttribute("aria-hidden") === "false",
    );
    assert.ok(is_modal_still_open);
    // The emoji picker blocks clicks on the modal while it is open;
    // check that closing it with Escape lets clicks through again.
    await page.click(".user-status");
    await page.waitForSelector(".user-status:focus");

    // A second Escape should close the modal.
    await page.keyboard.press("Escape");
    await common.wait_for_micromodal_to_close(page);
}

async function switch_emojiset(page: Page, emojiset: string): Promise<void> {
    await common.navigate_to_settings_preferences(page);
    const emojiset_selector = `#user_emojiset .setting_emojiset_choice[value="${emojiset}"]`;
    await page.waitForSelector(emojiset_selector, {visible: true});
    await page.click(emojiset_selector);
    // The checkmark is added once the server event applying the new
    // emoji set has been processed.
    await page.waitForSelector(
        "#user-preferences .emoji-preferences-settings-status .settings-save-checkmark",
    );

    await page.keyboard.press("Escape");
    await page.waitForSelector("#settings_overlay_container", {hidden: true});
}

async function test_user_status_with_text_emojiset(page: Page): Promise<void> {
    await switch_emojiset(page, "text");
    await open_set_user_status_modal(page);

    // The modal shows the current status emoji, and picking it again
    // isn't a change.
    await page.waitForSelector(`.selected-emoji${laughing_emoji_selector}`);
    await pick_status_emoji(page, laughing_emoji_selector);
    assert.notEqual(await page.$("#set-user-status-modal .dialog_submit_button:disabled"), null);

    // Save a status with only an emoji.
    const grinning_emoji_selector = ".emoji-1f600";
    await pick_status_emoji(page, grinning_emoji_selector);
    await page.waitForSelector(`.selected-emoji${grinning_emoji_selector}`);
    await common.clear_and_type(page, ".user-status", "");
    await page.click("#set-user-status-modal .dialog_submit_button");
    await page.waitForSelector("#set-user-status-modal", {hidden: true});

    // Status emoji are hidden with the plain-text emoji set.
    const my_status_selector = ".user_sidebar_entry_me .user-presence-link";
    await page.waitForFunction(
        (selector) => document.querySelector(`${selector} .status-text`)?.textContent === "",
        {},
        my_status_selector,
    );
    assert.equal(await page.$(`${my_status_selector} :is(.status-emoji, .emoji_alt_code)`), null);

    // The personal menu and the user's own user card still let the
    // user edit or clear the status.
    await common.open_personal_menu(page);
    await page.waitForSelector("#personal-menu-dropdown .personal-menu-no-status-text", {
        visible: true,
    });
    assert.equal(await page.$("#personal-menu-dropdown .status_emoji"), null);
    await page.keyboard.press("Escape");
    await page.waitForSelector("#personal-menu-dropdown", {hidden: true});

    await page.click(".user_sidebar_entry_me .user-profile-picture");
    await page.waitForSelector("#user_card_popover .personal-menu-no-status-text", {visible: true});
    assert.equal(await page.$("#user_card_popover .status_emoji"), null);
    await page.keyboard.press("Escape");
    await page.waitForSelector("#user_card_popover", {hidden: true});

    // Status emoji are shown again once the user switches back.
    await switch_emojiset(page, "google");
    await page.waitForSelector(`${my_status_selector} .status-emoji${grinning_emoji_selector}`);

    // The hidden status emoji can be cleared in the modal.
    await switch_emojiset(page, "text");
    await open_set_user_status_modal(page);
    await page.waitForSelector(`.selected-emoji${grinning_emoji_selector}`);
    await page.click("#clear_status_message_button");
    await page.click("#set-user-status-modal .dialog_submit_button");
    await page.waitForSelector("#set-user-status-modal", {hidden: true});
    await switch_emojiset(page, "google");
    assert.equal(await page.$(`${my_status_selector} .status-emoji`), null);
}

async function user_status_test(page: Page): Promise<void> {
    await common.log_in(page);
    await test_user_status(page);
    await test_escape_closes_only_emoji_picker(page);
    await test_user_status_with_text_emojiset(page);
}

await common.run_test(user_status_test);
