import assert from "node:assert/strict";

import type {Page} from "puppeteer";

import * as common from "./lib/common.ts";

async function visual_test(page: Page): Promise<void> {
    await common.log_in(page);

    const stream_id = await common.get_stream_id(page, "Verona");
    assert.ok(stream_id !== undefined);
    await page.goto(`${await page.evaluate(() => window.location.origin)}/#channels/all`);
    await page.waitForSelector("#subscription_overlay", {visible: true});
    await page.waitForSelector(`.stream-row[data-stream-id="${stream_id}"]`, {visible: true});
    await page.click(`.stream-row[data-stream-id="${stream_id}"]`);
    await page.click('.stream_settings_header [data-tab-key="general"]');
    await page.waitForSelector(".choose_stream_default_color", {visible: true});

    await common.screenshot(page, "stream-default-color-settings");

    await page.click(".choose_stream_default_color");
    await page.waitForSelector(".color-picker-popover", {visible: true});
    await common.screenshot(page, "stream-default-color-picker");

    const default_color = await page.$eval(
        ".color-picker-popover .color-swatch-label",
        (element) => (element as HTMLElement).dataset["swatchColor"],
    );
    assert.ok(default_color !== undefined);
    await page.click(".color-picker-popover .color-swatch-label");
    await page.waitForFunction(
        (color) => zulip_test.get_sub("Verona")?.default_color === color,
        {},
        default_color,
    );
    await page.waitForSelector(".stream-default-color-consent-use-default", {visible: true});
    await page.click(".stream-default-color-consent-use-default");
    await page.waitForSelector("#stream-default-color-consent-dialog", {hidden: true});

    await page.click('.stream_settings_header [data-tab-key="personal"]');
    await page.click(".choose_stream_color");
    await page.waitForSelector(".color-picker-popover .use_channel_default_color", {
        visible: true,
    });
    await common.screenshot(page, "stream-personal-color-picker-default-option");

    await page.click(".color_picker_confirm_button");
    await page.click('.stream_settings_header [data-tab-key="general"]');
    await page.click(".choose_stream_default_color");
    await page.waitForSelector(".color-picker-popover .remove_channel_default_color", {
        visible: true,
    });
    await page.click(".color-picker-popover .remove_channel_default_color");
    await page.waitForFunction(
        () => zulip_test.get_sub("Verona")?.default_color === null,
    );
    await page.waitForFunction(
        () =>
            document
                .querySelector(".choose_stream_default_color")
                ?.textContent?.includes("Set default color") === true,
    );
    await common.screenshot(page, "stream-default-color-cleared");
}

await common.run_test(visual_test);
