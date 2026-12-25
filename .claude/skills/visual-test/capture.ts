// Captures the states of one visual test script at one width and theme.
// Run by capture-pairs, which explains the overall process.

/* global document */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import path from "node:path";
import timersPromises from "node:timers/promises";

import type {BoundingBox, Browser, Page} from "puppeteer";
import * as puppeteer from "puppeteer";
import * as z from "zod/mini";

import * as common from "../../../web/e2e-tests/lib/common.ts";

type Capture = (state: string, selector?: string) => Promise<void>;
type VisualTest = (page: Page, capture: Capture) => Promise<void>;

const config = z
    .object({
        side: z.enum(["before", "after"]),
        script: z.string(),
        output_dir: z.string(),
        captures: z.array(z.object({width: z.number(), theme: z.string()})),
        clock: z.number(),
    })
    .parse(JSON.parse(process.env["VISUAL_TEST_CONFIG"]!));

// Runs in the page. Shows times since `run_start` as if this run had
// started at `clock`, so that messages sent by the script show the same
// time before and after. Date.now() stays real, for comparisons with
// the server's timestamps, like edit time limits.
function shift_clock(clock: number, run_start: number): void {
    const shifted_date = new Proxy(Date, {
        construct(target, args: [time?: number | string | Date], new_target: DateConstructor) {
            const time = args.length === 0 ? Date.now() : args[0];
            if (args.length <= 1 && typeof time === "number" && time >= run_start) {
                args = [time - run_start + clock];
            }
            return Reflect.construct<typeof args, Date>(target, args, new_target);
        },
    });
    Object.defineProperty(globalThis, "Date", {value: shifted_date});
}

// Runs in the page, for take_settled_screenshot.
function track_mouse(): void {
    document.addEventListener(
        "mousemove",
        (event) => {
            Object.assign(globalThis, {visual_test_mouse: {x: event.clientX, y: event.clientY}});
        },
        {capture: true, passive: true},
    );
}

// Runs in the page.
function finish_animations(): void {
    for (const animation of document.getAnimations()) {
        try {
            animation.finish();
        } catch {
            // An animation that repeats forever has no end to skip to.
            animation.cancel();
        }
    }
}

async function launch_browser(): Promise<Browser> {
    const launch = async (): Promise<Browser> =>
        await puppeteer.launch({
            args: [
                "--no-sandbox",
                "--disable-setuid-sandbox",
                // Without a display, Chromium says that there is no mouse,
                // which shows buttons that users only see when hovering.
                "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4",
                // Otherwise the width of text, and so where the app scrolls
                // the message list, can vary between runs.
                "--disable-font-subpixel-positioning",
            ],
            headless: true,
        });
    try {
        return await launch();
    } catch (error: unknown) {
        // Chromium occasionally crashes while starting, and capture-pairs
        // starts it many times.
        console.error(error);
        return await launch();
    }
}

async function take_settled_screenshot(page: Page): Promise<Uint8Array> {
    await page.addStyleTag({content: "* { caret-color: transparent !important; }"});
    // When the page changes under a mouse that stays still, Chromium only
    // updates what is hovered when it next gets around to it. Moving the
    // mouse to where it is makes it do that now.
    const mouse = z
        .optional(z.object({x: z.number(), y: z.number()}))
        .parse(await page.evaluate((): unknown => Reflect.get(globalThis, "visual_test_mouse")));
    if (mouse !== undefined) {
        await page.mouse.move(mouse.x, mouse.y);
    }
    await page.waitForNetworkIdle({
        // The app always has a request for new events open.
        concurrency: (await page.evaluate(() => "zulip_test" in globalThis)) ? 1 : 0,
        // Longer than the longest tooltip delay, EXTRA_LONG_HOVER_DELAY.
        idleTime: 1600,
    });
    let previous_screenshot: Uint8Array | undefined;
    for (let attempt = 0; attempt < 30; attempt += 1) {
        await page.evaluate(finish_animations);
        const screenshot = await page.screenshot();
        if (previous_screenshot && Buffer.compare(screenshot, previous_screenshot) === 0) {
            return screenshot;
        }
        previous_screenshot = screenshot;
        await timersPromises.setTimeout(100);
    }
    throw new Error("The page keeps changing, so its screenshots can't be compared.");
}

async function capture_states(page: Page, width: number, theme: string): Promise<void> {
    let page_error: Error | undefined;
    page.on("pageerror", (error) => {
        page_error ??= error instanceof Error ? error : new Error(JSON.stringify(error));
    });
    page.on("console", (message) => {
        console.log(`${message.type()}: ${message.text()}`);
    });
    if (config.side === "before") {
        // A state that only exists after the change makes every capture
        // here wait this long.
        page.setDefaultTimeout(10000);
    }
    await page.setViewport({
        width,
        height: common.window_size.height,
        // Keeps screenshots sharp in a pull request.
        deviceScaleFactor: 2,
        // Tablets and phones.
        hasTouch: width <= 768,
    });
    // Users follow their system's theme by default.
    await page.emulateMediaFeatures([{name: "prefers-color-scheme", value: theme}]);
    // This is the default user's time zone; any other one shows a banner.
    await page.emulateTimezone("Canada/Newfoundland");
    await page.evaluateOnNewDocument(shift_clock, config.clock, run_start);
    await page.evaluateOnNewDocument(track_mouse);

    await script.visual_test(page, async (state, selector) => {
        assert.ok(!states.has(state), `The script captured ${state} twice.`);
        fs.writeFileSync(
            output_path(`${state}-${width}-${theme}.png`),
            await take_settled_screenshot(page),
        );
        const element = selector === undefined ? null : await page.$(selector);
        states.set(state, (await element?.boundingBox()) ?? null);
    });
    if (page_error !== undefined) {
        throw page_error;
    }
}

const run_start = Date.now();
const script = z.object({visual_test: z.custom<VisualTest>()}).parse(await import(config.script));

function output_path(name: string): string {
    return path.join(config.output_dir, name);
}

// test-js-with-puppeteer can't pass us arguments, so each run takes the
// first width and theme that has no result yet.
const {width, theme} = config.captures.find(
    ({width, theme}) => !fs.existsSync(output_path(`${width}-${theme}.json`)),
)!;
console.log(`Capturing ${width}px, ${theme}`);

// For each state, the element the script named, if any.
const states = new Map<string, BoundingBox | null>();
let error: string | null = null;
let browser: Browser | undefined;
try {
    browser = await launch_browser();
    const page = await browser.newPage();
    try {
        await capture_states(page, width, theme);
    } catch (error_: unknown) {
        try {
            fs.writeFileSync(output_path(`failed-${width}-${theme}.png`), await page.screenshot());
        } catch {
            // The page may have crashed.
        }
        throw error_;
    }
} catch (error_: unknown) {
    console.error(error_);
    error = String(error_);
} finally {
    await browser?.close();
}
fs.writeFileSync(
    output_path(`${width}-${theme}.json`),
    JSON.stringify({states: Object.fromEntries(states), error}),
);
if (error !== null && config.side === "after") {
    process.exitCode = 1;
}
