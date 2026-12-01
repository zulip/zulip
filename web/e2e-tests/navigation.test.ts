import assert from "node:assert/strict";

import type {Page} from "puppeteer";

import * as common from "./lib/common.ts";

async function navigate_using_left_sidebar(page: Page, stream_name: string): Promise<void> {
    console.log("Visiting #" + stream_name);
    const stream_id = await page.evaluate(() => zulip_test.get_sub("Verona")!.stream_id);
    await page.click(`.narrow-filter[data-stream-id="${stream_id}"] .stream-name`);
    await page.waitForSelector("#message_view_header .zulip-icon-hashtag", {visible: true});
}

async function open_menu(page: Page): Promise<void> {
    const menu_selector = "#settings-dropdown";
    await page.waitForSelector(menu_selector, {visible: true});
    await page.click(menu_selector);
}

async function navigate_to_settings(page: Page): Promise<void> {
    console.log("Navigating to settings");

    await common.open_personal_menu(page);

    const settings_selector = "#personal-menu-dropdown a[href^='#settings']";
    await page.waitForSelector(settings_selector, {visible: true});
    await page.click(settings_selector);

    const profile_section_tab_selector = "li[data-section='profile']";
    await page.waitForSelector(profile_section_tab_selector, {visible: true});
    await page.click(profile_section_tab_selector);
    await page.waitForSelector(`${profile_section_tab_selector}:focus`, {visible: true});

    await page.click("#settings_page .content-wrapper .exit");
    // Wait until the overlay is completely closed.
    await page.waitForSelector("#settings_overlay_container", {hidden: true});
}

async function navigate_to_subscriptions(page: Page): Promise<void> {
    console.log("Navigate to subscriptions");

    await open_menu(page);

    const manage_streams_selector = '.link-item a[href^="#channels"]';
    await page.waitForSelector(manage_streams_selector, {visible: true});
    await page.click(manage_streams_selector);

    await page.waitForSelector("#subscription_overlay", {visible: true});

    await page.click("#subscription_overlay .exit");
    // Wait until the overlay is completely closed.
    await page.waitForSelector("#subscription_overlay", {hidden: true});
}

async function navigate_to_private_messages(page: Page): Promise<void> {
    console.log("Navigate to direct messages");

    const all_private_messages_icon = ".show-all-direct-messages";
    await page.waitForSelector(all_private_messages_icon, {visible: true});
    await page.click(all_private_messages_icon);

    await page.waitForSelector("#message_view_header .zulip-icon-user", {visible: true});
}

const channel_button_selector = "#message_view_header .message-header-channel-button";
const menu_selector = "#stream-actions-menu-popover";

async function navigate_using_navbar_channel_menu(page: Page): Promise<void> {
    console.log("Navigating using the navbar's channel menu");
    const stream_id = await page.evaluate(() => zulip_test.get_sub("Verona")!.stream_id);

    await page.click(channel_button_selector);
    await page.waitForSelector(`${menu_selector} .stream-popover-go-to-list-of-topics`, {
        visible: true,
    });
    // The channel's name is right above the menu, and pinning a
    // channel only affects the left sidebar and read/unread is also hidden.
    assert.strictEqual(await page.$(`${menu_selector} .popover-stream-header`), null);
    assert.strictEqual(await page.$(`${menu_selector} .pin_to_top`), null);
    assert.strictEqual(await page.$(`${menu_selector} .mark_stream_as_read`), null);
    assert.strictEqual(await page.$(`${menu_selector} .mark_stream_as_unread`), null);
    await page.click(`${menu_selector} .stream-popover-go-to-list-of-topics`);
    await page.waitForFunction(
        (stream_id: number) => window.location.hash.startsWith(`#topics/channel/${stream_id}`),
        {},
        stream_id,
    );
    // Showing the list of topics rerenders the navbar.
    await page.waitForSelector("#inbox-view", {visible: true});

    await page.click(channel_button_selector);
    await page.waitForSelector(`${menu_selector} .stream-popover-go-to-channel-feed`, {
        visible: true,
    });
    await page.click(`${menu_selector} .stream-popover-go-to-channel-feed`);
    await page.waitForFunction(
        (stream_id: number) => window.location.hash === `#narrow/channel/${stream_id}-Verona`,
        {},
        stream_id,
    );

    await page.focus(channel_button_selector);
    await page.keyboard.press("Enter");
    await page.waitForSelector(menu_selector, {visible: true});
    await page.keyboard.press("Escape");
    await page.waitForSelector(menu_selector, {hidden: true});
    assert.ok(
        await page.$eval(channel_button_selector, (button) => button === document.activeElement),
    );
}

async function test_navbar_channel_menu_after_unsubscribing(page: Page): Promise<void> {
    console.log("Unsubscribing with the navbar's channel menu open");

    // Unsubscribing rerenders the navbar, which closes the menu.
    await page.click(channel_button_selector);
    await page.waitForSelector(menu_selector, {visible: true});
    await page.evaluate(async () => {
        const csrf = document.querySelector<HTMLInputElement>(
            "input[name=csrfmiddlewaretoken]",
        )?.value;
        if (!csrf) {
            throw new Error("Expected csrf token");
        }
        const res = await fetch("/json/users/me/subscriptions", {
            method: "DELETE",
            headers: {
                "X-CSRFToken": csrf,
                "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({subscriptions: JSON.stringify(["Verona"])}),
        });
        if (!res.ok) {
            throw new Error(`Failed to unsubscribe: ${res.status}`);
        }
    });
    await page.waitForSelector(menu_selector, {hidden: true});

    await page.click(channel_button_selector);
    await page.waitForSelector(`${menu_selector} .open_stream_settings`, {visible: true});
    for (const item of [
        ".toggle_stream_muted",
        ".popover_sub_unsub_button",
        ".choose_stream_color",
    ]) {
        assert.strictEqual(await page.$(`${menu_selector} ${item}`), null);
    }
}

async function test_reload_hash(page: Page): Promise<void> {
    const initial_page_load_time = await page.evaluate(() => zulip_test.page_load_time);
    assert.ok(initial_page_load_time !== undefined);
    console.log(`initial load time: ${initial_page_load_time}`);

    const initial_hash = await page.evaluate(() => window.location.hash);

    await page.evaluate(() => {
        zulip_test.initiate_reload({immediate: true});
    });
    await page.waitForNavigation();
    const message_list_id = await common.get_current_msg_list_id(page, true);
    await page.waitForSelector(`.message-list[data-message-list-id='${message_list_id}']`, {
        visible: true,
    });

    const page_load_time = await page.evaluate(() => zulip_test.page_load_time);
    assert.ok(page_load_time !== undefined);
    assert.ok(page_load_time > initial_page_load_time, "Page not reloaded.");

    const hash = await page.evaluate(() => window.location.hash);
    assert.strictEqual(hash, initial_hash, "Hash not preserved.");
}

async function navigation_tests(page: Page): Promise<void> {
    await common.log_in(page);

    await navigate_to_settings(page);

    await navigate_using_left_sidebar(page, "Verona");

    await page.click("#left-sidebar-navigation-list .top_left_all_messages");
    await page.waitForSelector("#message_view_header .zulip-icon-all-messages", {visible: true});

    await navigate_to_subscriptions(page);

    await page.click("#left-sidebar-navigation-list .top_left_all_messages");
    await page.waitForSelector("#message_view_header .zulip-icon-all-messages", {visible: true});

    await navigate_to_settings(page);
    await navigate_to_private_messages(page);
    await navigate_to_subscriptions(page);
    await navigate_using_left_sidebar(page, "Verona");

    await test_reload_hash(page);

    // Verify that we're narrowed to the target stream
    await page.waitForSelector(
        `xpath///*[@id="message_view_header"]//*[${common.has_class_x(
            "message-header-channel-button",
        )} and normalize-space()="Verona"]`,
    );

    await navigate_using_navbar_channel_menu(page);
    await test_navbar_channel_menu_after_unsubscribing(page);
}

await common.run_test(navigation_tests);
