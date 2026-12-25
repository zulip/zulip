import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";

import type {Page} from "puppeteer";

import * as common from "./lib/common.ts";

async function visual_test(page: Page): Promise<void> {
    await common.log_in(page);
    const stream_id = await common.get_stream_id(page, "Verona");
    for (const dark of [false, true]) {
        await page.evaluate(async (dark) => {
            const token = document.querySelector<HTMLInputElement>('input[name="csrfmiddlewaretoken"]')!.value;
            const response = await fetch("/json/settings", {
                method: "PATCH",
                headers: {"Content-Type": "application/x-www-form-urlencoded", "X-CSRFToken": token},
                body: `color_scheme=${dark ? 2 : 3}`,
            });
            if (!response.ok) {
                throw new Error("Could not change theme");
            }
        }, dark);
        await page.reload({waitUntil: "networkidle2"});
        await page.waitForFunction((dark) => document.documentElement.classList.contains("dark-theme") === dark, {}, dark);
        for (const width of [1920, 1280, 768, 480]) {
            await page.setViewport({width, height: 1000});
            await page.goto(`http://zulip.zulipdev.com:9981/#channels/${stream_id}/Verona/general`);
            await page.waitForSelector(".choose_default_stream_color", {visible: true});
            await common.screenshot(page, `channel-default-${dark ? "dark" : "light"}-${width}`);
            await page.click(".choose_default_stream_color");
            await page.waitForSelector(".color-picker-popover", {visible: true});
            const bounds = await page.$eval(".color-picker-popover", (element) => {
                const rect = element.getBoundingClientRect();
                return {left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom};
            });
            assert.ok(bounds.left >= 0 && bounds.right <= width);
            assert.ok(bounds.top >= 0 && bounds.bottom <= 1000);
            await common.screenshot(page, `channel-picker-${dark ? "dark" : "light"}-${width}`);
            const clip = await page.$eval(".reset-channel-color", (element) => {
                const {x, y, width, height} = element.getBoundingClientRect();
                return {x, y, width, height};
            });
            await page.screenshot({clip, path: `var/puppeteer/channel-reset-${dark ? "dark" : "light"}-${width}.png`});
            await page.$eval(".reset-channel-color .popover-menu-label", (element) => {
                element.textContent = "Automatically assigned channel colors";
            });
            await common.screenshot(page, `channel-long-label-${dark ? "dark" : "light"}-${width}`);
            const overflow = await page.$eval(".color-picker-popover", (element) => element.scrollWidth > element.clientWidth);
            assert.equal(overflow, false);
            await page.keyboard.press("ArrowDown");
            await common.screenshot(page, `channel-focus-${dark ? "dark" : "light"}-${width}`);
            await page.keyboard.press("Escape");
            await page.waitForFunction(() => document.querySelector(".color-picker-popover") === null);
        }
    }
    await page.setViewport({width: 1280, height: 1000});
    await common.log_out(page);
    const username = "hamlet@zulip.com";
    const password = execFileSync("./manage.py", ["print_initial_password", username], {encoding: "utf8"}).trim().split(/\s+/).at(-2)!;
    await common.log_in(page, {username, password});
    await page.goto(`http://zulip.zulipdev.com:9981/#channels/${stream_id}/Verona/general`);
    await page.waitForSelector(".subscription_settings", {visible: true});
    assert.equal(await page.$(".choose_default_stream_color"), null);
    await common.screenshot(page, "channel-colors-nonadmin");
}

await common.run_test(visual_test);
