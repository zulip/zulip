import type {Page} from "puppeteer";

import * as common from "./lib/common.ts";

async function set_setting(page: Page, body: string): Promise<void> {
    await page.evaluate(async (body) => {
        const csrf =
            document.querySelector<HTMLInputElement>('input[name="csrfmiddlewaretoken"]')?.value ?? "";
        await fetch("/json/settings", {
            method: "PATCH",
            headers: {"Content-Type": "application/x-www-form-urlencoded", "X-CSRFToken": csrf},
            body,
        });
    }, body);
    await page.reload({waitUntil: "networkidle2"});
    await page.waitForSelector(".top_left_viec", {visible: true});
}

async function measure(page: Page, label: string): Promise<void> {
    const m = await page.evaluate(() => {
        const r = (s: string): string => {
            const b = document.querySelector(s)?.getBoundingClientRect();
            return b ? `x=${b.x.toFixed(1)} y=${b.y.toFixed(1)} w=${b.width.toFixed(1)} h=${b.height.toFixed(1)}` : "none";
        };
        return {
            viec_row: r(".top_left_viec"),
            viec_icon: r(".top_left_viec .filter-icon"),
            viec_label: r(".top_left_viec .left-sidebar-navigation-label"),
            inbox_row: r("#left-sidebar-navigation-list .top_left_inbox"),
            inbox_icon: r("#left-sidebar-navigation-list .top_left_inbox .filter-icon"),
            inbox_label: r("#left-sidebar-navigation-list .top_left_inbox .left-sidebar-navigation-label"),
            text: document.querySelector(".top_left_viec")?.textContent?.trim(),
            href: document.querySelector(".top_left_viec a")?.getAttribute("href"),
        };
    });
    console.log(label, JSON.stringify(m));
}

async function visual_test(page: Page): Promise<void> {
    await common.log_in(page);
    await page.waitForSelector(".top_left_viec", {visible: true});
    await measure(page, "condensed-en");
    await common.screenshot(page, "viec-1-light-en");

    await page.click("#toggle-top-left-navigation-area-icon");
    await page.waitForSelector("#left-sidebar-navigation-list .top_left_inbox", {visible: true});
    await measure(page, "expanded-en");
    await page.hover(".top_left_viec");
    await common.screenshot(page, "viec-2-expanded-hover");

    await set_setting(page, "default_language=vi");
    await measure(page, "vi");
    await common.screenshot(page, "viec-3-light-vi");

    await set_setting(page, "color_scheme=2");
    await common.screenshot(page, "viec-4-dark-vi");

    await page.setViewport({width: 400, height: 900});
    await page.click(".left-sidebar-toggle-button").catch(() => undefined);
    await page.waitForSelector(".top_left_viec", {visible: true});
    await common.screenshot(page, "viec-5-dark-400");
}

await common.run_test(visual_test);
