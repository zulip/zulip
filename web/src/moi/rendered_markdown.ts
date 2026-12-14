// Changes to the server's rendered message HTML once it is on the
// page, as in the old web app's rendered_markdown.ts.

import {isValid, parseISO} from "date-fns";

import {decodeHashComponent} from "../internal_url.ts";

import type {IconName} from "./Icon.tsx";
import {paths} from "./Icon.tsx";
import {format_global_time, utc_offset} from "./format.ts";
import {t} from "./i18n.ts";
import type {Route} from "./route.ts";
import {route_hash} from "./route.ts";
import type {State} from "./store.ts";
import * as store from "./store.ts";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

function icon(name: IconName, class_name: string): SVGSVGElement {
    const svg = document.createElementNS(SVG_NAMESPACE, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add(class_name);
    const path = document.createElementNS(SVG_NAMESPACE, "path");
    path.setAttribute("d", paths[name]);
    svg.append(path);
    return svg;
}

// Shows each <time:…> global time in the user's time zone.
export function show_global_times(content: HTMLElement): void {
    for (const time of content.querySelectorAll("time")) {
        const date = parseISO(time.dateTime);
        if (!isValid(date)) {
            continue;
        }
        time.classList.add("moi-global-time");
        time.title = t("global_time_tooltip", {zone: utc_offset(date)});
        time.replaceChildren(icon("clock", "moi-global-time-icon"), format_global_time(date));
    }
}

// Like the old web app: gives spoilers their header and toggle
// button, code blocks a copy button, and audio a download link, and
// hides previews of videos the browser cannot play.
export function add_content_controls(content: HTMLElement): void {
    for (const header of content.querySelectorAll(".spoiler-header")) {
        // The client adds the default header so that it is translated.
        if (header.innerHTML.trim().length === 0) {
            const text = document.createElement("p");
            text.textContent = t("spoiler");
            header.append(text);
        }
        for (const text of header.querySelectorAll("p")) {
            text.classList.add("spoiler-header-text");
        }
        const button = document.createElement("span");
        button.className = "spoiler-button";
        button.setAttribute("aria-expanded", "false");
        const arrow = document.createElement("span");
        arrow.className = "spoiler-arrow";
        button.append(arrow);
        header.append(button);
    }
    for (const pre of content.querySelectorAll(":scope .codehilite > pre")) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "moi-copy-code";
        button.title = t("copy_code");
        button.setAttribute("aria-label", t("copy_code"));
        button.append(icon("copy", "moi-copy-code-icon"));
        pre.prepend(button);
    }
    for (const audio of content.querySelectorAll("audio")) {
        audio.controls = true;
        audio.preload = "metadata";
        audio.classList.add("media-audio-element");
        const wrapper = document.createElement("span");
        wrapper.className = "media-audio-wrapper";
        const download = document.createElement("a");
        download.className = "moi-audio-download";
        download.href = audio.src;
        download.download = "";
        download.title = t("download");
        download.setAttribute("aria-label", t("download"));
        download.append(icon("download", "moi-audio-download-icon"));
        audio.replaceWith(wrapper);
        wrapper.append(audio, download);
    }
    for (const video of content.querySelectorAll(":scope .message_inline_video video")) {
        video.addEventListener("error", () => {
            video.closest(".message_inline_video")!.classList.add("video-format-unsupported");
        });
    }
}

function toggle_spoiler(header: Element): void {
    const content = header.nextElementSibling;
    if (!(content instanceof HTMLElement) || !content.classList.contains("spoiler-content")) {
        return;
    }
    const open = !content.classList.contains("spoiler-content-open");
    header.querySelector(".spoiler-arrow")?.classList.toggle("spoiler-button-open", open);
    header.querySelector(".spoiler-button")?.setAttribute("aria-expanded", String(open));
    content.setAttribute("aria-hidden", String(!open));
    // The height transition needs explicit heights at both ends, so
    // the content's height is set before and cleared after it.
    content.style.height = `${content.scrollHeight}px`;
    if (open) {
        content.classList.add("spoiler-content-open");
        content.addEventListener(
            "transitionend",
            () => {
                content.style.height = "";
            },
            {once: true},
        );
    } else {
        requestAnimationFrame(() => {
            content.classList.remove("spoiler-content-open");
            content.style.height = "0px";
        });
    }
}

async function copy_code(button: HTMLElement): Promise<void> {
    const code = button.parentElement?.querySelector("code")?.textContent ?? "";
    await navigator.clipboard.writeText(code);
    button.replaceChildren(icon("check", "moi-copy-code-icon"));
    button.title = t("copied");
    setTimeout(() => {
        button.replaceChildren(icon("copy", "moi-copy-code-icon"));
        button.title = t("copy_code");
    }, 1000);
}

// Handles clicks on the controls that add_content_controls added
// and on images and videos, which open in the lightbox; returns
// whether it handled the click.
export function handle_content_click(
    event: MouseEvent,
    open_media: (media: Element) => void,
): boolean {
    if (!(event.target instanceof Element)) {
        return false;
    }
    const target = event.target;
    const header = target.closest(".spoiler-header");
    // Spoiler headers can contain links, and dragging selects text.
    if (header !== null) {
        if (target.closest("a") !== null || (window.getSelection()?.toString() ?? "") !== "") {
            return false;
        }
        event.preventDefault();
        toggle_spoiler(header);
        return true;
    }
    const copy_button = target.closest<HTMLElement>(".moi-copy-code");
    if (copy_button !== null) {
        void copy_code(copy_button);
        return true;
    }
    const media_link = target.closest(
        ".message-media-inline-image a, .message-media-preview-image:not(.message_inline_video) a, .message_inline_video",
    );
    const media = media_link?.querySelector("img, video");
    if (media !== null && media !== undefined) {
        event.preventDefault();
        open_media(media);
        return true;
    }
    return false;
}

// The view here for a link to the old web app's view of a channel,
// topic or direct message conversation, like
// "/#narrow/channel/9-design/topic/logo/near/12"; links to a message
// open its conversation.
export function narrow_link_route(href: string): Route | undefined {
    let url;
    try {
        url = new URL(href, window.location.origin);
    } catch {
        return undefined;
    }
    if (
        url.origin !== window.location.origin ||
        url.pathname !== "/" ||
        !url.hash.startsWith("#narrow/")
    ) {
        return undefined;
    }
    const parts = url.hash.split("/").slice(1);
    let stream_id: number | undefined;
    let topic: string | undefined;
    let user_ids: number[] | undefined;
    try {
        for (let i = 0; i + 1 < parts.length; i += 2) {
            const operator = decodeHashComponent(parts[i]!);
            const operand = decodeHashComponent(parts[i + 1]!);
            switch (operator) {
                case "channel":
                case "stream":
                    stream_id = Number.parseInt(operand, 10);
                    break;
                case "topic":
                case "subject":
                    topic = operand;
                    break;
                case "dm":
                case "pm-with":
                    user_ids = operand.split("-", 1)[0]!.split(",").map(Number);
                    break;
                case "near":
                case "with":
                    break;
                default:
                    return undefined;
            }
        }
    } catch {
        return undefined;
    }
    if (stream_id !== undefined && stream_id > 0 && user_ids === undefined) {
        return topic === undefined
            ? {view: "channel", stream_id}
            : {view: "channel", stream_id, topic};
    }
    if (
        user_ids !== undefined &&
        user_ids.length > 0 &&
        user_ids.every((user_id) => user_id > 0) &&
        stream_id === undefined
    ) {
        return {view: "dm", user_ids};
    }
    return undefined;
}

// Like the old web app: highlights mentions of the current user, shows
// the current names of mentioned users, groups and channels (except in
// search results, where the name may be highlighted), opens links to
// conversations here, and shows emoji as text for the "text" emoji set.
export function update_elements(content: HTMLElement, state: State, flags: string[]): void {
    for (const mention of content.querySelectorAll<HTMLElement>(".user-mention")) {
        const user_id = mention.getAttribute("data-user-id");
        if (
            (user_id === "*" && flags.includes("stream_wildcard_mentioned")) ||
            Number(user_id) === state.user_id
        ) {
            mention.classList.add("user-mention-me");
        }
        const user = state.users.get(Number(user_id));
        if (user !== undefined && mention.querySelector(".highlight") === null) {
            mention.textContent = mention.classList.contains("silent")
                ? user.full_name
                : `@${user.full_name}`;
        }
    }
    if (flags.includes("topic_wildcard_mentioned")) {
        for (const mention of content.querySelectorAll(".topic-mention")) {
            mention.classList.add("user-mention-me");
        }
    }
    for (const mention of content.querySelectorAll<HTMLElement>(".user-group-mention")) {
        const group_id = Number(mention.getAttribute("data-user-group-id"));
        if (store.is_user_in_group(state, group_id, state.user_id)) {
            mention.classList.add("user-mention-me");
        }
        const group = state.user_groups.find((user_group) => user_group.id === group_id);
        if (
            group !== undefined &&
            !group.is_system_group &&
            mention.querySelector(".highlight") === null
        ) {
            mention.textContent = mention.classList.contains("silent")
                ? group.name
                : `@${group.name}`;
        }
    }
    for (const link of content.querySelectorAll<HTMLAnchorElement>("a.stream")) {
        const subscription = state.subscriptions.find(
            ({stream_id}) => stream_id === Number(link.getAttribute("data-stream-id")),
        );
        if (subscription !== undefined && link.querySelector(".highlight") === null) {
            link.textContent = `#${subscription.name}`;
        }
    }
    for (const link of content.querySelectorAll<HTMLAnchorElement>("a[href]")) {
        const route = narrow_link_route(link.getAttribute("href")!);
        if (route !== undefined) {
            link.href = route_hash(route);
            link.removeAttribute("target");
        }
    }
    if (state.emojiset === "text") {
        for (const emoji of content.querySelectorAll(".emoji")) {
            emoji.replaceWith(`:${emoji.getAttribute("title") ?? ""}:`);
        }
    }
}
