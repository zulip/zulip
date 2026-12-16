import assert from "node:assert/strict";

import * as common from "./lib/common.ts";

await common.run_test(async (page) => {
    await common.log_in(page);
    const selector = ".typeahead-menu .user-pill-container .pill[data-user-id]";
    const name =
        "Polonius of the Very Long Northern Continental Council and International Conference Committee";
    const id = await common.get_user_id_from_name(page, "Polonius");
    assert.ok(id);
    await page.evaluate(
        async ({id, name}) => {
            const csrf = document.querySelector<HTMLInputElement>(
                'input[name="csrfmiddlewaretoken"]',
            )!.value;
            for (const [path, method, data] of [
                [`/json/users/${id}`, "PATCH", {full_name: name}],
                [
                    `/json/users/${id}/status`,
                    "POST",
                    {emoji_name: "grinning", emoji_code: "1f600", reaction_type: "unicode_emoji"},
                ],
            ] as const) {
                const response = await fetch(path, {
                    method,
                    headers: {"X-CSRFToken": csrf},
                    body: new URLSearchParams(data),
                });
                if (!response.ok) {
                    throw new Error(await response.text());
                }
            }
        },
        {id, name},
    );
    await page.reload();
    await page.waitForSelector("#inbox-main", {visible: true});
    await page.setViewport({width: 390, height: 900});
    await page.click("#searchbox-input-container");
    await page.keyboard.type("sender:Polonius");
    await page.waitForSelector(`${selector} .status-emoji`, {visible: true});
    await common.screenshot(page, "search-guest-pill-natural");
    const measure = async (): Promise<{
        name: string | null;
        lines: number;
        height: number;
        pill_height: number;
        emoji_offset: number;
        label_overflow: string;
        value_overflow: string;
    }> =>
        page.$eval(selector, (pill) => {
            const label = pill.querySelector(".pill-label")!;
            const value = label.querySelector(".pill-value")!;
            const marker = label.querySelector("i")!;
            const emoji = label.querySelector(".status-emoji")!;
            const bounds = label.getBoundingClientRect();
            const pillBounds = pill.getBoundingClientRect();
            const emojiBounds = emoji.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(marker);
            return {
                name: value.textContent,
                lines: new Set([...range.getClientRects()].map((rect) => rect.top)).size,
                height: bounds.height,
                pill_height: pill.getBoundingClientRect().height,
                emoji_offset: Math.abs(
                    emojiBounds.top +
                        emojiBounds.height / 2 -
                        pillBounds.top -
                        pillBounds.height / 2,
                ),
                label_overflow: getComputedStyle(label).overflowX,
                value_overflow: getComputedStyle(value).overflowX,
            };
        });
    const natural = await measure();
    console.log("NATURAL", JSON.stringify(natural));
    await page.$eval(selector, (pill) => {
        if (!(pill instanceof HTMLElement)) {
            throw new TypeError("Expected an HTML user pill");
        }
        pill.style.inlineSize = "50px";
    });
    await common.screenshot(page, "search-guest-pill-constrained");
    const narrow = await measure();
    console.log("CONSTRAINED", JSON.stringify(narrow));
    assert.equal(natural.lines, 1, "the natural-width suggestion must not wrap");
    assert.equal(narrow.name, name);
    assert.equal(narrow.lines, 1, "the guest marker must share a single line with the name");
    assert.ok(narrow.height <= narrow.pill_height + 1);
    assert.equal(narrow.label_overflow, "hidden");
    assert.equal(
        narrow.value_overflow,
        "visible",
        "only the containing label may clip inline content",
    );
    assert.ok(narrow.emoji_offset <= 1, "status emoji must remain vertically centered");
});
