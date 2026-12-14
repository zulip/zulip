// Changes to the server's rendered message HTML before it is shown,
// as in the old web app's postprocess_content.ts: safe links, image
// previews and their galleries, and emoji-only messages.

import * as util from "../util.ts";

import {t} from "./i18n.ts";
import type {MediaSettings} from "./store.ts";

// The font size of message text in moi.css, which image previews are
// sized in.
const MESSAGE_FONT_SIZE_PX = 15;
const DEFAULT_PREVIEW_SIZE_EM = 10;

export function media_preview_size_em(settings: MediaSettings): number {
    return (settings.media_preview_size / 100) * DEFAULT_PREVIEW_SIZE_EM;
}

let inert_document: Document | undefined;

export function postprocess_content(html: string, settings: MediaSettings): string {
    inert_document ??= new DOMParser().parseFromString("", "text/html");
    const template = inert_document.createElement("template");
    template.innerHTML = html;

    process_emoji_only_message(template.content);

    for (const ol of template.content.querySelectorAll("ol")) {
        const list_start = Number(ol.getAttribute("start") ?? 1);
        const max_list_counter = list_start + ol.children.length - 1;
        ol.classList.add(`counter-length-${max_list_counter.toString().length}`);
        // `count 0` displays 1.
        ol.style.setProperty("counter-reset", `count ${list_start - 1}`);
    }

    for (const link of template.content.querySelectorAll(":scope .message_embed_title a")) {
        link.classList.add("message-embed-title-link");
    }

    for (const link of template.content.querySelectorAll("a")) {
        const href = link.getAttribute("href");
        if (href === null) {
            continue;
        }
        let url;
        try {
            url = new URL(href, window.location.href);
        } catch {
            link.removeAttribute("href");
            link.removeAttribute("title");
            continue;
        }
        // eslint-disable-next-line no-script-url
        if (["data:", "javascript:", "vbscript:"].includes(url.protocol)) {
            link.removeAttribute("href");
            link.removeAttribute("title");
            continue;
        }
        // Links other than fragment links open in a new tab, without
        // access to this one.
        if (url.hash === "" || url.href !== new URL(url.hash, window.location.href).href) {
            link.setAttribute("target", "_blank");
            link.setAttribute("rel", "noopener noreferrer");
        } else {
            link.removeAttribute("target");
        }
        if (!link.parentElement?.classList.contains("message_inline_image")) {
            // The title always shows the uploaded file's name, or the
            // link, so that a link's text cannot hide where it goes.
            let title: string;
            let legacy_title: string;
            if (
                url.origin === window.location.origin &&
                url.pathname.startsWith("/user_uploads/")
            ) {
                title = legacy_title = t("download_file", {
                    filename: decodeURIComponent(
                        url.pathname.slice(url.pathname.lastIndexOf("/") + 1),
                    ),
                });
            } else {
                title = url.href;
                legacy_title = href;
            }
            link.setAttribute(
                "title",
                ["", legacy_title].includes(link.title) ? title : `${title}\n${link.title}`,
            );
        }
    }

    for (const image of template.content.querySelectorAll(".inline-image")) {
        const original_src = image.getAttribute("data-original-src") ?? "";
        const alt = image.getAttribute("alt");
        const wrapper = inert_document.createElement("span");
        wrapper.classList.add("message-media-inline-image");
        // Images alone in a paragraph, or separated only by line
        // breaks, go in a gallery below.
        if (image.parentElement?.tagName === "P" && !is_media_run_inline_with_text(image)) {
            wrapper.classList.add("message-media-gallery-image");
            if (image.previousElementSibling?.tagName === "BR") {
                image.previousElementSibling.remove();
            }
        } else if (is_media_run_inline_with_text(image) && image.previousSibling === null) {
            image.classList.add("image-opens-message");
        }
        const media_link = inert_document.createElement("a");
        media_link.setAttribute("href", original_src);
        media_link.setAttribute("target", "_blank");
        media_link.setAttribute("rel", "noopener noreferrer");
        if (alt) {
            media_link.setAttribute("title", alt);
        }
        media_link.append(image.cloneNode(true));
        wrapper.append(media_link);
        image.replaceWith(wrapper);
    }

    for (const wrapper of template.content.querySelectorAll(
        ".message_inline_image, .message-media-inline-image",
    )) {
        const media_link = wrapper.querySelector("a");
        const image = wrapper.querySelector("img");
        const video = wrapper.querySelector("video");
        media_link?.classList.add("media-anchor-element");
        const title = media_link?.getAttribute("title");
        if (typeof title === "string") {
            media_link?.setAttribute("aria-label", title);
            media_link?.removeAttribute("title");
        }
        // Older YouTube previews link the smaller default.jpg.
        if (wrapper.classList.contains("youtube-video") && image !== null) {
            image.src = image.src.replace(/\/default.jpg$/, "/mqdefault.jpg");
        }
        if (video !== null) {
            wrapper.classList.replace("message_inline_image", "message-media-preview-video");
            video.classList.add("media-video-element", "media-image-element");
        } else if (image !== null) {
            wrapper.classList.replace("message_inline_image", "message-media-preview-image");
            image.classList.add("media-image-element");
            image.setAttribute("loading", "lazy");
            let image_url;
            try {
                image_url = new URL(image.src, window.location.origin);
            } catch {
                wrapper.remove();
                continue;
            }
            if (
                image_url.origin === window.location.origin &&
                image_url.pathname.startsWith("/user_uploads/thumbnail/")
            ) {
                let thumbnail_name = settings.thumbnail_name;
                if (image.getAttribute("data-animated") === "true") {
                    // "On hover" animates always on phones, which
                    // cannot hover.
                    if (
                        settings.animate_image_previews === "always" ||
                        (settings.animate_image_previews === "on_hover" && util.is_mobile())
                    ) {
                        thumbnail_name = settings.animated_thumbnail_name;
                    } else {
                        wrapper.classList.add("message_inline_animated_image_still");
                    }
                }
                image.src = image.src.replace(/\/[^/]+$/, () => "/" + thumbnail_name);
            }
        }
        const dimensions = /^(\d+)x(\d+)$/.exec(
            image?.getAttribute("data-original-dimensions") ?? "",
        );
        if (image !== null && dimensions !== null) {
            const width = Number(dimensions[1]);
            const height = Number(dimensions[2]);
            const image_box_em = media_preview_size_em(settings);
            image.setAttribute("width", `${width}`);
            image.setAttribute("height", `${height}`);
            // Sizes the preview before it loads, to avoid layout shifts.
            image.style.setProperty("width", `${(image_box_em * width) / height}em`);
            image.style.setProperty("aspect-ratio", `${width} / ${height}`);
            // "Dinky" images are shorter than the preview box.
            if (height / MESSAGE_FONT_SIZE_PX <= image_box_em) {
                image.classList.add("dinky-thumbnail");
                image.style.setProperty("width", `${width}px`);
            }
            const min_aspect_ratio = 0.4;
            if (width / height <= min_aspect_ratio || height / width <= min_aspect_ratio) {
                image.classList.add("extreme-aspect-ratio");
            }
            image.classList.add(width <= height ? "portrait-thumbnail" : "landscape-thumbnail");
        }
    }

    // Adjacent images and videos go in a gallery.
    for (const media of template.content.querySelectorAll(
        ".message-media-gallery-image, .message-media-preview-image, .message-media-preview-video",
    )) {
        let gallery = media.previousElementSibling;
        if (!gallery?.classList.contains("message-thumbnail-gallery")) {
            // Galleries in a paragraph are spans, since a paragraph
            // cannot contain a div.
            gallery = inert_document.createElement(
                media.classList.contains("message-media-gallery-image") ? "span" : "div",
            );
            gallery.classList.add("message-thumbnail-gallery");
            media.before(gallery);
        }
        gallery.append(media);
        if (gallery.nextElementSibling?.tagName === "BR") {
            gallery.nextElementSibling.remove();
        }
    }

    return template.innerHTML;
}

// Whether text is next to the image, outside line breaks.
function is_media_run_inline_with_text(media: Element): boolean {
    const previous = media.previousSibling;
    const next = media.nextSibling;
    if (previous === null && next === null) {
        return false;
    }
    return !(
        previous?.nodeValue === "\n" ||
        next?.nodeValue === "\n" ||
        previous?.nodeName === "BR" ||
        next?.nodeName === "BR"
    );
}

// Marks a single paragraph of only emoji, which shows them larger.
function process_emoji_only_message(content: DocumentFragment): void {
    const paragraph = content.firstElementChild;
    if (content.childElementCount !== 1 || paragraph?.tagName !== "P") {
        return;
    }
    for (const node of paragraph.childNodes) {
        if (node.nodeName === "#text" && node.textContent?.trim() !== "") {
            return;
        }
    }
    for (const element of paragraph.children) {
        if (!element.classList.contains("emoji")) {
            return;
        }
    }
    paragraph.classList.add("emoji-only");
}
