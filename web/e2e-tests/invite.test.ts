import assert from "node:assert/strict";

import type {Page} from "puppeteer";

import * as common from "./lib/common.ts";

async function test_invitation_error_banner(page: Page): Promise<void> {
    await common.log_in(page);
    await page.click("#settings-dropdown");
    const invite_link = "#gear-menu-dropdown .invite-user-link";
    await page.waitForSelector(invite_link, {visible: true});
    await page.click(invite_link);
    await common.wait_for_micromodal_to_open(page);

    const email = common.test_credentials.default_user.username;
    await page.type("#invitee_emails_container .input", email);
    await page.keyboard.press("Enter");
    const submit_button = "#invite-user-modal .dialog_submit_button:enabled";
    await page.waitForSelector(submit_button, {visible: true});
    await page.click(submit_button);

    const error_banner = "#invite-error-banner-container .banner-danger";
    await page.waitForSelector(error_banner, {visible: true});
    const error_details = await common.get_text_from_selector(page, `${error_banner} li`);
    assert.ok(error_details.includes(email));

    await page.click('#invite-user-modal [data-tab-key="invite-link-tab"]');
    await page.waitForSelector(error_banner, {hidden: true});
}

await common.run_test(test_invitation_error_banner);
