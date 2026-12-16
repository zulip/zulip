"use strict";

// Takes the screenshots of the /huong-dan user guide from the React
// app at /moi/ on a running dev server, into web/images/huong-dan/.
//
// Run it on the host, with ./tools/run-dev running:
//
//   node tools/nosa/guide-screenshots.cjs
//
// GUIDE_USER picks the dev user to log in as, and CHROME the browser.
// GUIDE_ONLY, a comma-separated list of names like "hien-thi", saves
// only those screenshots.
// Nothing is sent: compose box screenshots only type into it.

/* global document, NodeFilter */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const puppeteer = require("puppeteer");

const base_url = process.env.GUIDE_URL ?? "http://localhost:9991";
const user = process.env.GUIDE_USER ?? "dang.mai.linh@uway.asia";
const only = process.env.GUIDE_ONLY?.split(",");
const out_dir = path.join(__dirname, "../../web/images/huong-dan");

async function main() {
    const browser = await puppeteer.launch({
        executablePath:
            process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        headless: true,
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(90_000);
    await page.setViewport({width: 1280, height: 800, deviceScaleFactor: 2});

    await page.goto(`${base_url}/devlogin/`, {waitUntil: "domcontentloaded"});
    await Promise.all([
        page.waitForNavigation({waitUntil: "domcontentloaded"}),
        page.click(`[value="${user}"]`),
    ]);

    async function open(hash) {
        await page.goto(`${base_url}/moi/${hash}`, {waitUntil: "domcontentloaded"});
        // A reload, since going to another hash of the same page does
        // not load it again.
        await page.reload({waitUntil: "domcontentloaded"});
        await page.waitForSelector(".moi-app");
        // Lets avatars and emoji images finish loading; image previews
        // load only once scrolled into view.
        await page.waitForFunction(
            () =>
                [...document.images].every((image) => image.complete || image.loading === "lazy") &&
                !document.body.textContent.includes("Đang tải"),
        );
    }

    // Saves a screenshot of `selector`, or of its last `bottom` pixels;
    // `margin` adds space around it.
    async function shot(name, selector, {bottom, height, margin = 0} = {}) {
        if (only !== undefined && !only.includes(name)) {
            return;
        }
        // The dev server's users have zulipdev.com emails.
        await page.evaluate(() => {
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
                walker.currentNode.textContent = walker.currentNode.textContent.replaceAll(
                    /zulip(dev)?\.com/g,
                    "uway.asia",
                );
            }
        });
        const rect = await page.$eval(selector, (element) => {
            const {x, y, width, height} = element.getBoundingClientRect();
            return {x, y, width, height};
        });
        let clip = {
            x: Math.max(rect.x - margin, 0),
            y: Math.max(rect.y - margin, 0),
            width: rect.width + 2 * margin,
            height: rect.height + 2 * margin,
        };
        if (bottom !== undefined) {
            clip = {...clip, y: rect.y + rect.height - bottom, height: bottom};
        } else if (height !== undefined) {
            clip = {...clip, height: Math.min(height, rect.height)};
        }
        await page.screenshot({
            path: path.join(out_dir, `${name}.webp`),
            type: "webp",
            quality: 80,
            clip,
        });
        console.log(`${name}.webp`);
    }

    fs.mkdirSync(out_dir, {recursive: true});

    await open("#inbox");
    if (only === undefined || only.includes("tong-quan")) {
        await page.screenshot({
            path: path.join(out_dir, "tong-quan.webp"),
            type: "webp",
            quality: 80,
        });
        console.log("tong-quan.webp");
    }
    await shot("hop-thu", ".moi-chat", {height: 560});

    await open("#recent");
    await shot("hoi-thoai-gan-day", ".moi-chat", {height: 560});

    await open("#people");
    await shot("danh-ba", ".moi-chat", {height: 560});

    await open(`#search/${encodeURIComponent("việc")}`);
    await page.waitForSelector(".moi-row");
    await shot("tim-kiem", ".moi-chat", {height: 560});

    // The first channel in the sidebar, opened so its topics show.
    await open("#inbox");
    const channel_hash = await page.$eval('.moi-side a[href^="#channel/"]', (link) =>
        link.getAttribute("href"),
    );
    await open(channel_hash);
    await shot("nhom", ".moi-side");

    // A topic opens beside the channel; the channel's topics have a tab.
    const topic_hash = await page.$eval(".moi-subs a.moi-sub", (link) => link.getAttribute("href"));
    await open(topic_hash);
    await page.waitForSelector(".moi-thread .moi-stream .moi-row");
    await shot("khung-chu-de", ".moi-app", {height: 620});
    await open(channel_hash.replace("#channel/", "#topics/"));
    await page.waitForSelector(".moi-convs .moi-conv");
    await shot("tab-chu-de", ".moi-chat", {height: 520});

    // The first channel that has a file or a link.
    if (only === undefined || only.includes("file-va-link")) {
        await open("#inbox");
        const channel_hashes = await page.$$eval('.moi-side a[href^="#channel/"]', (links) =>
            links.map((link) => link.getAttribute("href").split("/").slice(0, 2).join("/")),
        );
        const unique_hashes = new Set(channel_hashes);
        for (const hash of unique_hashes) {
            await open(hash.replace("#channel/", "#files/"));
            await page.waitForSelector(".moi-file, .moi-empty");
            if ((await page.$(".moi-file")) !== null) {
                break;
            }
        }
    }
    await shot("file-va-link", ".moi-chat", {height: 520});

    // The first channel that has a task board with tasks, which the
    // Kanban, Gantt and task screenshots below use too.
    await open("#inbox");
    const channel_hashes = await page.$$eval('.moi-side a[href^="#channel/"]', (links) =>
        links.map((link) => link.getAttribute("href").split("/").slice(0, 2).join("/")),
    );
    const unique_task_hashes = new Set(channel_hashes);
    for (const hash of unique_task_hashes) {
        await open(hash.replace("#channel/", "#tasks/"));
        await page.waitForSelector(".moi-task-card, .moi-empty");
        if ((await page.$(".moi-task-card")) !== null) {
            break;
        }
    }
    await shot("tab-viec", ".moi-chat", {height: 520});

    // The same board as a Kanban board and a timeline, then a task's details.
    async function choose(label) {
        await page.evaluate(
            (label) =>
                [...document.querySelectorAll(".moi-segmented button")]
                    .find((button) => button.textContent.trim() === label)
                    .click(),
            label,
        );
    }
    await choose("Kanban");
    await page.waitForSelector(".moi-kanban-card");
    await shot("kanban", ".moi-chat", {height: 560});
    await choose("Gantt");
    await page.waitForSelector(".moi-gantt-chart");
    await shot("gantt", ".moi-chat", {height: 560});
    const task_hash = await page.$eval(".moi-gantt-name[href]", (link) =>
        link.getAttribute("href"),
    );
    await choose("Danh sách");
    await open(task_hash);
    await page.waitForSelector(".moi-task-fields");
    await page.waitForSelector(".moi-task-discussion .moi-compose-input");
    await page.waitForFunction(
        () => !document.querySelector(".moi-task-discussion").textContent.includes("Đang tải"),
    );
    await shot("chi-tiet-viec", ".moi-app", {height: 620});
    await page.$eval(".moi-task-discussion", (discussion) => {
        discussion.scrollIntoView();
    });
    await shot("trao-doi-viec", ".moi-app", {height: 620});
    await page.evaluate(() =>
        [...document.querySelectorAll(".moi-task-detail-tabs button")].at(1).click(),
    );
    await page.waitForSelector(".moi-task-history li");
    await shot("lich-su-viec", ".moi-task-history", {margin: 12});
    await page.goto(`${base_url}/moi/${task_hash.split("/").slice(0, 2).join("/")}`);
    await page.waitForSelector(".moi-new-task");
    await page.click(".moi-new-task");
    await page.waitForSelector(".moi-dialog[open]");
    await page.type(".moi-create-task-title", "Gửi hóa đơn tháng 12 cho Phúc An");
    await shot("giao-viec", ".moi-dialog", {margin: 12});
    await page.keyboard.press("Escape");
    // From the last message of the task's channel.
    if (only === undefined || only.includes("tao-viec-tu-tin")) {
        await open(task_hash.split("/").slice(0, 2).join("/").replace("#tasks/", "#channel/"));
        await page.waitForSelector(".moi-row");
        // A person's message, not one of Trợ lý's.
        const rows = await page.$$(".moi-row:has(.moi-who):not(:has(.moi-tag))");
        await rows.at(-1).hover();
        await page.waitForSelector('.moi-quick [aria-label="Tạo việc từ tin này"]');
        await page.click('.moi-row:hover .moi-quick [aria-label="Tạo việc từ tin này"]');
        await page.waitForSelector(".moi-dialog[open]");
        await shot("tao-viec-tu-tin", ".moi-dialog", {margin: 12});
        await page.keyboard.press("Escape");
    }
    await open("#my-tasks");
    await page.waitForSelector(".moi-task-card, .moi-empty");
    await shot("viec-cua-toi", ".moi-chat", {height: 520});

    // A task card in Trợ lý's message.
    if (only === undefined || only.includes("tin-tro-ly")) {
        // Not open(): the combined feed has image previews still loading.
        await page.goto(`${base_url}/moi/#feed`, {waitUntil: "domcontentloaded"});
        await page.reload({waitUntil: "domcontentloaded"});
        await page.waitForSelector(".moi-bot-task");
        await page.$eval(".moi-bot-task", (card) => {
            card.scrollIntoView({block: "center"});
        });
        await page.$eval(".moi-bot-task", (card) => {
            card.closest(".moi-bubble").id = "guide-bot-message";
        });
        await shot("tin-tro-ly", "#guide-bot-message", {margin: 12});
    }

    // The Việc app's notification setting, from the gear menu.
    async function open_settings_item(label) {
        await open("#inbox");
        await page.click(".moi-me-settings > button");
        await page.waitForSelector(".moi-menu-item");
        const found = await page.evaluate((label) => {
            const item = [...document.querySelectorAll(".moi-menu-item")].find(
                (item) => item.textContent.trim() === label,
            );
            item?.click();
            return item !== undefined;
        }, label);
        if (found) {
            await page.waitForFunction(
                () => !document.querySelector(".moi-dialog[open]").textContent.includes("Đang tải"),
            );
        }
        return found;
    }
    await open_settings_item("Thông báo của Việc");
    await page.waitForSelector(".moi-dialog[open] .moi-choices");
    await shot("thong-bao-viec", ".moi-dialog", {margin: 12});
    // The settings page that the menu's "Mở rộng" opens; only
    // moderators and administrators see its forms
    // (GUIDE_USER=tran.minh.quan@uway.asia).
    for (const [name, hash] of [
        ["trang-thai-cong-viec", "#cai-dat/trang-thai"],
        ["cai-dat-ai", "#cai-dat/ai"],
    ]) {
        await open(hash);
        await shot(name, ".moi-settings");
    }
    await open("#inbox");

    await open("#inbox");
    await page.evaluate(() =>
        [...document.querySelectorAll(".moi-more")]
            .find((button) => button.textContent.includes("Duyệt"))
            .click(),
    );
    await page.waitForSelector(".moi-browse-row");
    await shot("duyet-nhom", "dialog.moi-dialog", {margin: 24});
    // The dialog is modal; the next screenshots need the page free.
    await open("#inbox");

    if (only === undefined || only.includes("tao-nhom")) {
        await page.click(".moi-section-add");
        await page.waitForSelector(".moi-choices");
        await page.type("dialog.moi-dialog input", "Marketing");
        await shot("tao-nhom", "dialog.moi-dialog", {margin: 24});
        await open("#inbox");
    }

    if (only === undefined || only.includes("them-nguoi")) {
        await open(channel_hash);
        await page.click(".moi-head-actions .moi-iconbtn:last-child");
        await page.waitForSelector(".moi-picker-input");
        await page.type(".moi-picker-input", "t");
        await page.waitForSelector(".moi-picker-option");
        await shot("them-nguoi", "dialog.moi-dialog", {margin: 24});
        await open("#inbox");
    }

    const channel_row = `.moi-side .moi-row-wrap:has(a[href="${channel_hash}"])`;
    await page.hover(channel_row);
    await page.click(`${channel_row} .moi-row-menu button`);
    await page.waitForSelector(".moi-menu-item");
    await shot("danh-dau-da-doc", `${channel_row} .moi-popover`, {margin: 60});

    // A preview, so that nothing is sent.
    await open(channel_hash);
    await page.waitForSelector(".moi-compose-input");
    await page.focus(".moi-compose-input");
    await page.keyboard.sendCharacter(
        [
            "```quote",
            "Báo giá gửi khách trước thứ Sáu nhé.",
            "```",
            "Đã gửi **bản nháp 2**, giảm thêm $$10\\%$$ nếu ký 12 tháng:",
            "```python",
            "gia_moi = gia_cu * 0.9",
            "```",
            "| Gói | Giá |",
            "|---|---|",
            "| 6 tháng | 12 triệu |",
            "| 12 tháng | 21,6 triệu |",
        ].join("\n"),
    );
    await page.click('.moi-compose-tool[aria-label="Chế độ xem trước"]');
    await page.waitForSelector(".moi-compose-preview .rendered_markdown table");
    await shot("hien-thi", ".moi-compose-preview", {margin: 8});

    await open(channel_hash);
    await page.waitForSelector(".moi-compose-input");
    await page.type(".moi-compose-input", "Chiều nay 3h họp chốt báo giá nhé cả nhà.");
    await shot("composer", ".moi-chat", {bottom: 300});

    await open(channel_hash);
    const last_row = ".moi-stream > .moi-row:last-child";
    await page.hover(last_row);
    await page.click(`${last_row} .moi-quick .moi-iconbtn[aria-label="Trích dẫn tin nhắn"]`);
    await page.waitForFunction(() =>
        document.querySelector(".moi-compose-input").value.includes("quote"),
    );
    await page.type(".moi-compose-input", "Mình đồng ý, chốt vậy nhé.");
    await page.hover(last_row);
    await shot("trich-dan", ".moi-chat", {bottom: 520});

    await open(channel_hash);
    await page.hover(last_row);
    await page.click(`${last_row} .moi-quick .moi-iconbtn[aria-label="Thêm biểu cảm emoji"]`);
    await page.waitForSelector(".moi-emoji-picker");
    await shot("cam-xuc", ".moi-chat", {height: 520});

    await open(channel_hash);
    await page.type(".moi-compose-input", "Nhờ @Ho");
    await page.waitForSelector(".moi-typeahead");
    await shot("goi-y", ".moi-chat", {bottom: 300});

    await open(channel_hash);
    await page.type(".moi-compose-input", "/");
    await page.waitForSelector(".moi-typeahead");
    await shot("lenh", ".moi-chat", {bottom: 360});

    await open(channel_hash);
    await page.click('.moi-compose-tool[aria-label="Định dạng"]');
    await page.type(".moi-compose-input", "**Chốt** báo giá trước _thứ Sáu_");
    await shot("dinh-dang", ".moi-chat", {bottom: 300});

    // The dev data's channel has a poll and a to-do list.
    for (const [name, selector] of [
        ["binh-chon", ".moi-row:has(.moi-poll-vote)"],
        ["viec-can-lam", ".moi-row:has(.moi-todo-check)"],
    ]) {
        if (only !== undefined && !only.includes(name)) {
            continue;
        }
        await open(channel_hash);
        // Newer messages can push the widget out of the loaded ones;
        // the old screenshot then stays.
        if ((await page.$(selector)) === null) {
            console.warn(`${name}: no message with ${selector}, skipped`);
            continue;
        }
        await page.$eval(selector, (row) => {
            row.scrollIntoView({block: "center"});
        });
        await shot(name, selector, {margin: 12});
    }

    // The reminder dialog, opened from the last message's menu.
    if (only === undefined || only.includes("nhac-lai")) {
        await open(channel_hash);
        await page.$$eval(".moi-quick", (bars) => {
            bars.at(-1).querySelector('[aria-label="Thêm"]').click();
        });
        await page.waitForFunction(() =>
            [...document.querySelectorAll(".moi-menu-item")].some((item) =>
                item.textContent.includes("Nhắc tôi về tin này"),
            ),
        );
        await page.$$eval(".moi-menu-item", (items) => {
            items.find((item) => item.textContent.includes("Nhắc tôi về tin này")).click();
        });
        await page.waitForSelector(".moi-dialog");
        await shot("nhac-lai", ".moi-dialog", {margin: 12});
    }

    // Needs an administrator, e.g. GUIDE_USER=nhatnguyen@uway.asia.
    if (only?.includes("xoa-chu-de")) {
        await open(channel_hash);
        await page.click('.moi-subs [aria-label="Thao tác chủ đề"]');
        await page.$$eval(".moi-menu-item", (items) => {
            items.find((item) => item.textContent.includes("Xóa chủ đề")).click();
        });
        await page.waitForSelector(".moi-dialog");
        await shot("xoa-chu-de", ".moi-dialog", {margin: 12});
    }

    // Needs a user who may invite, e.g. GUIDE_USER=nhatnguyen@uway.asia.
    if (only?.includes("moi-nguoi")) {
        await open("#people");
        await page.$$eval(".moi-head-actions .moi-widget-button", (buttons) => {
            buttons[0].click();
        });
        await page.waitForSelector(".moi-dialog textarea");
        await page.type(".moi-dialog textarea", "an.nguyen@uway.asia, binh.tran@uway.asia");
        await shot("moi-nguoi", ".moi-dialog", {margin: 12});
    }

    if (only === undefined || only.includes("mau-thong-bao-nhom")) {
        await open(channel_hash);
        await page.click('.moi-side [aria-label="Thao tác nhóm"]');
        await page.waitForFunction(() =>
            [...document.querySelectorAll(".moi-menu-item")].some((item) =>
                item.textContent.includes("Màu và thông báo của nhóm"),
            ),
        );
        await page.$$eval(".moi-menu-item", (items) => {
            items.find((item) => item.textContent.includes("Màu và thông báo của nhóm")).click();
        });
        await page.waitForSelector(".moi-color-swatches");
        await shot("mau-thong-bao-nhom", ".moi-dialog", {margin: 12});
    }

    if (only === undefined || only.includes("the-ho-so")) {
        await open(channel_hash);
        await page.click(".moi-who .moi-who-button");
        await page.waitForSelector(".moi-user-card-fields");
        // Lets the profile fields load.
        await new Promise((resolve) => {
            setTimeout(resolve, 1500);
        });
        await shot("the-ho-so", ".moi-dialog", {margin: 12});
    }

    if (only === undefined || only.includes("menu-cai-dat")) {
        await open("#inbox");
        await page.click(".moi-me-settings button");
        await page.waitForSelector(".moi-me-settings [role=menu]");
        await shot("menu-cai-dat", ".moi-side", {bottom: 330});
        await page.keyboard.press("Escape");
    }

    // The old web app's settings at /cai-dat/, which the gear next to
    // the user's name links to.
    for (const [name, section, selector] of [
        ["cai-dat", "settings/profile", "#settings_page"],
        ["co-chu", "settings/preferences", "#user-preferences .information-density-settings"],
        [
            "thong-bao",
            "settings/notifications",
            "#user-notification-settings .desktop_notifications.subsection-parent",
        ],
        ["cai-dat-to-chuc", "organization/organization-permissions", "#settings_page"],
    ]) {
        if (only !== undefined && !only.includes(name)) {
            continue;
        }
        // Needs an administrator, e.g. GUIDE_USER=nhatnguyen@uway.asia.
        if (name === "cai-dat-to-chuc" && only === undefined) {
            continue;
        }
        await page.goto(`${base_url}/cai-dat/#${section}`, {
            waitUntil: "domcontentloaded",
        });
        // The dev server may first ask to accept its terms of service.
        const terms = await page.$('input[name="terms"]');
        if (terms !== null) {
            await terms.click();
            await Promise.all([
                page.waitForNavigation({waitUntil: "domcontentloaded"}),
                page.click('button[type="submit"]'),
            ]);
            await page.goto(`${base_url}/cai-dat/#${section}`, {
                waitUntil: "domcontentloaded",
            });
        }
        await page.waitForSelector(selector, {visible: true});
        await page.$eval(selector, (element) => {
            element.scrollIntoView({block: "center"});
        });
        // Lets the settings overlay finish fading in.
        await new Promise((resolve) => {
            setTimeout(resolve, 2000);
        });
        await shot(name, selector, {margin: 8});
    }

    if (only === undefined || only.includes("trang-thai")) {
        await open("#inbox");
        await page.click(".moi-me");
        await page.waitForSelector(".moi-dialog");
        await page.click(".moi-status-presets .moi-filter:nth-child(2)");
        await page.waitForSelector(".moi-status-input .emoji");
        await shot("trang-thai", ".moi-dialog", {margin: 12});
    }

    // Needs an edited message in the same channel.
    if (only === undefined || only.includes("lich-su-sua")) {
        await open(channel_hash);
        await page.$$eval("button.moi-edited", (buttons) => {
            buttons.at(-1).click();
        });
        await page.waitForSelector(".moi-history-item");
        await shot("lich-su-sua", ".moi-dialog", {margin: 12});
    }

    // Needs a message with an image the user can see.
    if (only === undefined || only.includes("xem-anh")) {
        await open(`#search/${encodeURIComponent("has:image")}`);
        await page.$$eval(".moi-stream .message-media-preview-image img", (images) => {
            images.at(-1).click();
        });
        await page.waitForSelector(".moi-lightbox-image");
        await page.waitForFunction(() => document.querySelector(".moi-lightbox-image").complete);
        await shot("xem-anh", ".moi-lightbox");
        await page.keyboard.press("Escape");
    }

    // Mutes the sender of the channel's newest message from someone
    // else while taking the screenshot, then unmutes them.
    if (only === undefined || only.includes("tat-tieng")) {
        await open(channel_hash);
        const stream_id = Number(channel_hash.split("/", 2)[1]);
        const mute = (op, stream_id) =>
            page.evaluate(
                async (op, stream_id) => {
                    const headers = {
                        "X-CSRFToken": document.querySelector('input[name="csrfmiddlewaretoken"]')
                            .value,
                    };
                    const me = await (await fetch("/json/users/me")).json();
                    const narrow = JSON.stringify([
                        {operator: "channel", operand: stream_id},
                        {operator: "sender", operand: me.user_id, negated: true},
                    ]);
                    const {messages} = await (
                        await fetch(
                            `/json/messages?anchor=newest&num_before=1&num_after=0&narrow=${encodeURIComponent(narrow)}`,
                        )
                    ).json();
                    await fetch(`/json/users/me/muted_users/${messages[0].sender_id}`, {
                        method: op,
                        headers,
                    });
                },
                op,
                stream_id,
            );
        await mute("POST", stream_id);
        try {
            await page.waitForSelector(".moi-muted-notice");
            await page.$eval(".moi-row:has(.moi-muted-notice)", (row) => {
                row.scrollIntoView({block: "center"});
            });
            await shot("tat-tieng", ".moi-row:has(.moi-muted-notice)", {margin: 12});
        } finally {
            await mute("DELETE", stream_id);
        }
    }

    await open(channel_hash);
    await page.type(".moi-compose-input", "Nhắc cả nhà: sáng mai họp giao ban lúc 9h.");
    await page.click(".moi-send-more");
    // The first plain item, after the two Enter choices, is "Schedule message".
    await page.click('.moi-send-menu [role="menuitem"]');
    await page.waitForSelector(".moi-send-menu .moi-popover-head");
    await page.mouse.move(0, 0);
    await shot("hen-gio", ".moi-chat", {bottom: 420});

    await open(channel_hash);
    await page.type(".moi-compose-input", "Cả nhà vào họp nhanh 15 phút nhé:");
    await page.click('.moi-compose-tool[aria-label="Thêm công cụ"]');
    await page.click('.moi-compose-tool[aria-label="Thêm cuộc gọi video"]');
    await shot("goi-video", ".moi-chat", {bottom: 300});

    await open(channel_hash);
    await page.type(".moi-compose-input", "Họp với đối tác Nhật lúc ");
    await page.click('.moi-compose-tool[aria-label="Thêm công cụ"]');
    await page.click('.moi-compose-tool[aria-label="Thêm giờ toàn cầu"]');
    await page.waitForSelector(".moi-compose-menu .moi-popover");
    await shot("gio-toan-cau", ".moi-chat", {bottom: 300});

    await open(channel_hash);
    await page.type(
        ".moi-compose-input",
        "Chào anh/chị, cảm ơn anh/chị đã liên hệ Uway. Bên em sẽ phản hồi trong 30 phút.",
    );
    await page.click('.moi-compose-tool[aria-label="Thêm công cụ"]');
    await page.click('.moi-compose-tool[aria-label="Mẫu câu"]');
    await page.click(".moi-snippets .moi-menu-item");
    await page.type(".moi-snippet-form input", "Lời chào khách");
    await shot("mau-cau", ".moi-chat", {bottom: 460});

    // A large file on a slow connection, so its progress shows.
    await open(channel_hash);
    const file = path.join(os.tmpdir(), "Bao gia Phuc An.pdf");
    fs.writeFileSync(file, Buffer.alloc(30 * 1024 * 1024));
    const cdp = await page.createCDPSession();
    await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: 4 * 1024 * 1024,
    });
    const [, file_input] = await page.$$(".moi-composer input[type=file]");
    await file_input.uploadFile(file);
    await page.waitForFunction(() => {
        const bar = document.querySelector(".moi-upload-bar");
        return bar !== null && Number(/[\d.]+/.exec(bar.style.transform)?.[0]) >= 0.3;
    });
    await shot("gui-file", ".moi-chat", {bottom: 320});
    await page.click(".moi-upload-cancel");
    fs.unlinkSync(file);

    // The phone layout, at an iPhone's size.
    await page.setViewport({
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
    });
    await open("#messages");
    await shot("dien-thoai-tin-nhan", ".moi-app");
    await open("#channels");
    await page.click(".moi-srow-expand");
    await page.waitForSelector(".moi-subs .moi-sub");
    await shot("dien-thoai-nhom", ".moi-app");
    await open("#messages");
    await page.click(".moi-phone-new .moi-iconbtn");
    await page.waitForSelector(".moi-phone-new .moi-popover");
    await shot("dien-thoai-tao-moi", ".moi-app", {height: 420});
    await open("#me");
    await shot("dien-thoai-toi", ".moi-app");
    // Holding a finger on the newest message of a channel.
    await open("#channels");
    await open(await page.$eval('a[href^="#channel/"]', (link) => link.getAttribute("href")));
    await page.waitForSelector(".moi-row .moi-bubble");
    const bubble = await (await page.$$(".moi-row .moi-bubble")).at(-1).boundingBox();
    await page.touchscreen.touchStart(bubble.x + bubble.width / 2, bubble.y + bubble.height / 2);
    await new Promise((resolve) => {
        setTimeout(resolve, 800);
    });
    await page.touchscreen.touchEnd();
    await page.waitForSelector(".moi-sheet[open]");
    await shot("dien-thoai-nhan-giu", ".moi-app");
    await page.keyboard.press("Escape");

    await browser.close();
}

void main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
