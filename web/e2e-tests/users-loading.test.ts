import assert from "node:assert/strict";

import type {Page} from "puppeteer";

import * as common from "./lib/common.ts";

// The search typeahead keeps its own hidden loading indicator in the
// navbar, so we look only in the compose typeahead's popover.
const compose_typeahead_loading = "[data-tippy-root] .typeahead-loading";

async function make_placeholder_user(page: Page, name: string): Promise<number> {
    const user_id = await common.get_user_id_from_name(page, name);
    await page.evaluate((user_id: number) => {
        zulip_test.add_placeholder_user(user_id);
    }, user_id!);
    return user_id!;
}

async function fetch_user(page: Page, user_id: number): Promise<void> {
    await page.evaluate(async (user_id: number) => {
        await zulip_test.get_or_fetch_users_from_ids([user_id]);
    }, user_id);
}

async function test_mention_typeahead_while_users_load(page: Page): Promise<void> {
    await page.keyboard.press("KeyC");
    await page.waitForSelector("#compose", {visible: true});
    await common.select_stream_in_compose_via_dropdown(page, "Verona");
    await common.fill_form(page, 'form[action^="/json/messages"]', {
        stream_message_recipient_topic: "Mentions while users load",
    });
    await common.ensure_enter_does_not_send(page);

    const cordelia_id = await make_placeholder_user(page, "Cordelia, Lear's daughter");
    await page.type("#compose-textarea", "Hi @cord");
    await page.waitForSelector(compose_typeahead_loading, {visible: true});
    assert.equal(
        await common.get_text_from_selector(page, compose_typeahead_loading),
        "Loading users…",
    );

    // The list replaces the loading indicator once the user is fetched.
    await fetch_user(page, cordelia_id);
    await page.waitForSelector(compose_typeahead_loading, {hidden: true});
    await page.waitForSelector("[data-tippy-root] .typeahead-item", {visible: true});
    await page.keyboard.press("Enter");
    await common.assert_compose_box_content(page, "Hi @**Cordelia, Lear's daughter** ");
    // The typeahead moves the cursor after the mention in a zero-delay
    // timeout; under load, Chrome can run it after keys we type next.
    await page.evaluate(async () => {
        await new Promise((resolve) => {
            setTimeout(resolve, 0);
        });
    });

    // Nothing can be picked while users load, so Ctrl+Enter sends the
    // message as it would with no typeahead.
    await make_placeholder_user(page, "Othello, the Moor of Venice");
    await page.type("#compose-textarea", "and @nobody");
    await page.waitForSelector(compose_typeahead_loading, {visible: true});
    await page.keyboard.down("Control");
    await page.keyboard.press("Enter");
    await page.keyboard.up("Control");
    await common.wait_for_fully_processed_message(
        page,
        "Hi @**Cordelia, Lear's daughter** and @nobody",
    );
}

async function get_active_search_suggestion(page: Page): Promise<string> {
    return await common.get_text_from_selector(page, "#searchbox_form .typeahead-item.active");
}

async function test_search_typeahead_keeps_highlight(page: Page): Promise<void> {
    await page.click(".search_icon");
    await page.waitForSelector("#search_query", {visible: true});
    await page.type("#search_query", "is:");
    await page.waitForSelector("#searchbox_form .typeahead-item", {visible: true});
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    const active_suggestion = await get_active_search_suggestion(page);
    assert.notEqual(active_suggestion, "");

    // Fetching users reruns the search typeahead's lookup; the
    // highlighted suggestion stays highlighted.
    const hamlet_id = await make_placeholder_user(page, "King Hamlet");
    await fetch_user(page, hamlet_id);
    assert.equal(await get_active_search_suggestion(page), active_suggestion);
    await page.keyboard.press("Escape");
}

async function users_loading_tests(page: Page): Promise<void> {
    await common.log_in(page);
    await test_mention_typeahead_while_users_load(page);
    await test_search_typeahead_keeps_highlight(page);
}

await common.run_test(users_loading_tests);
