import assert from "node:assert/strict";

import type {Page} from "puppeteer";

import * as common from "./lib/common.ts";

async function test_restore_draft_after_signed_out_rename(page: Page): Promise<void> {
    const old_topic = "Draft destination before rename";
    const new_topic = "Draft destination after rename";
    const original_message = "Original message for the draft destination";
    const reply = "Saved reply to the original message";
    await common.log_in(page);
    await common.send_message(page, "stream", {
        stream_name: "Verona",
        topic: old_topic,
        content: original_message,
    });
    const message_id = await page.evaluate(() => zulip_test.current_msg_list?.last()?.id);
    assert.ok(message_id);

    await page.click(`xpath/(//p[text()='${original_message}'])[last()]`);
    await page.waitForSelector("#compose-textarea", {visible: true});
    await page.type("#compose-textarea", reply);
    await page.click("#compose_close");
    await page.waitForSelector("#compose-textarea", {hidden: true});

    const realm_url = new URL("/", page.url());
    // Rename the topic in a separate session so the draft author misses the move event.
    await page.click("#personal-menu");
    await Promise.all([
        page.waitForNavigation(),
        page.click(".personal-menu-actions a.logout_button"),
    ]);
    await page.goto(new URL("login/", realm_url).href);
    await page.waitForSelector("form#login_form");
    const context = await page.browser().createBrowserContext();
    try {
        const admin = await context.newPage();
        await admin.goto(new URL("login/", realm_url).href);
        // The Puppeteer build omits the dev-login page bundle.
        await admin.evaluate(async () => {
            const response = await fetch("/accounts/login/local/", {
                method: "POST",
                body: new URLSearchParams({direct_email: "iago@zulip.com"}),
            });
            if (!response.ok) {
                throw new Error(`Admin login failed: ${response.status}`);
            }
        });
        await admin.goto(realm_url.href);
        await admin.waitForSelector("#inbox-main", {visible: true});
        await common.call_json_api(admin, "PATCH", `/messages/${message_id}`, {
            topic: new_topic,
            propagate_mode: "change_all",
            send_notification_to_new_thread: "false",
            send_notification_to_old_thread: "false",
        });
    } finally {
        await context.close();
    }

    await common.log_in(page);
    await page.click(".top_left_drafts");
    const saved_draft = await page.waitForSelector("#drafts_table .restore-overlay-message", {
        visible: true,
    });
    assert.ok(saved_draft);
    await saved_draft.click();
    await page.waitForSelector("#compose_banners .draft_topic_empty", {visible: true});
    await common.check_compose_state(page, {
        stream_name: "Verona",
        topic: old_topic,
        content: reply,
    });
    await common.screenshot(page, "draft-original-topic-empty");
}

await common.run_test(test_restore_draft_after_signed_out_rename);
