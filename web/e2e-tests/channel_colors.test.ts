import assert from "node:assert/strict";

import type {Page} from "puppeteer";

import * as common from "./lib/common.ts";

async function test_channel_colors(page: Page): Promise<void> {
    await common.log_in(page);
    const stream_id = await common.get_stream_id(page, "Verona");
    const base_url = `http://zulip.zulipdev.com:9981/#channels/${stream_id}/Verona`;

    async function open_picker(mode: "personal" | "default"): Promise<void> {
        await page.goto(`${base_url}/${mode === "personal" ? "personal" : "general"}`);
        const selector =
            mode === "personal" ? ".choose_stream_color" : ".choose_default_stream_color";
        await page.waitForSelector(selector, {visible: true});
        await page.click(selector);
        await page.waitForSelector(".color-picker-popover", {visible: true});
    }

    async function choose_color(mode: "personal" | "default", color: string): Promise<void> {
        await open_picker(mode);
        await page.click(`.color-swatch-label[data-swatch-color="${color}"]`);
        await page.waitForFunction(
            (mode, color) => {
                const sub = zulip_test.get_sub("Verona")!;
                return mode === "default"
                    ? sub.default_color === color
                    : sub.color === color && !sub.color_is_default;
            },
            {},
            mode,
            color,
        );
        await page.click(".color_picker_confirm_button");
        await page.waitForSelector(".color-picker-popover", {hidden: true});
    }

    await choose_color("personal", "#e4523d");
    await choose_color("default", "#76ce90");
    assert.equal(await page.evaluate(() => zulip_test.get_sub("Verona")!.color), "#e4523d");

    await open_picker("personal");
    await page.click(".reset-channel-color");
    await page.waitForFunction(() => {
        const sub = zulip_test.get_sub("Verona")!;
        return sub.color_is_default && sub.color === "#76ce90";
    });

    // Picking the inherited color explicitly creates a personal override.
    await choose_color("personal", "#76ce90");
    await choose_color("default", "#b0a5fd");
    assert.equal(await page.evaluate(() => zulip_test.get_sub("Verona")!.color), "#76ce90");

    await open_picker("personal");
    await page.click(".reset-channel-color");
    await page.waitForFunction(() => zulip_test.get_sub("Verona")!.color === "#b0a5fd");
    await choose_color("default", "#e79ab5");
    await page.waitForFunction(() => zulip_test.get_sub("Verona")!.color === "#e79ab5");

    await open_picker("default");
    await page.click(".reset-channel-color");
    await page.waitForFunction(() => {
        const sub = zulip_test.get_sub("Verona")!;
        return sub.default_color === null && sub.color_is_default && sub.color === sub.auto_color;
    });
    await page.reload({waitUntil: "networkidle2"});
    assert.equal(await page.evaluate(() => zulip_test.get_sub("Verona")!.color_is_default), true);
}

await common.run_test(test_channel_colors);
