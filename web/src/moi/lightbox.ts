import {useSyncExternalStore} from "react";

import * as util from "../util.ts";

// The lightbox shows a message's images and videos full size, as in
// the old web app's lightbox.ts.

export type MediaType = "image" | "inline-video" | "youtube-video" | "vimeo-video" | "embed-video";

export type Media = {
    type: MediaType;
    // What the lightbox shows or plays.
    source: string;
    // The link in the message, for "Open" and "Download".
    url: string;
    // The thumbnail, which an image shows until the full size loads.
    preview: string;
    title: string;
    sender: string | undefined;
    original_width_px?: number | undefined;
    original_height_px?: number | undefined;
};

export const MEDIA_SELECTOR =
    ".message-media-inline-image img, .message-media-preview-image img, .message_inline_video:not(.video-format-unsupported) video";

function valid_url(url: string | undefined): string {
    return url !== undefined && util.is_valid_url(url) ? url : "";
}

// Like the old web app's parse_media_data, which reads a media
// element in a message the server rendered.
export function parse_media(media: Element, sender: string | undefined): Media {
    const parent = media.parentElement!;
    const url = parent.getAttribute("href") ?? media.getAttribute("src") ?? "";
    let preview = media.getAttribute("src") ?? "";
    if (media.classList.contains("image-loading-placeholder")) {
        preview = "";
    }
    let original_width_px: number | undefined;
    let original_height_px: number | undefined;
    const found = /^(\d+)x(\d+)$/.exec(media.getAttribute("data-original-dimensions") ?? "");
    if (found) {
        original_width_px = Number(found[1]);
        original_height_px = Number(found[2]);
    }
    const transcoded_image = media.getAttribute("data-transcoded-image");

    let type: MediaType;
    let source: string;
    if (media.closest(".message_inline_video") !== null) {
        type = "inline-video";
        source = url;
    } else if (media.closest(".youtube-video") !== null) {
        type = "youtube-video";
        source = "https://www.youtube.com/embed/" + parent.getAttribute("data-id");
        const start_time = util.parse_youtube_start_time(url);
        if (start_time !== undefined) {
            source += "?start=" + start_time;
        }
    } else if (media.closest(".vimeo-video") !== null) {
        type = "vimeo-video";
        source = "https://player.vimeo.com/video/" + parent.getAttribute("data-id");
    } else if (media.closest(".embed-video") !== null) {
        type = "embed-video";
        source =
            "data:text/html," +
            encodeURIComponent(
                "<!DOCTYPE html><style>iframe{position:absolute;left:0;top:0;width:100%;height:100%;box-sizing:border-box}</style>" +
                    parent.getAttribute("data-id"),
            );
    } else {
        type = "image";
        const fullsize = media.getAttribute("data-src-fullsize");
        if (fullsize) {
            source = fullsize;
        } else if (transcoded_image && preview) {
            // HEIC images are shown transcoded, since few browsers
            // support HEIC.
            source = preview.replace(/\/[^/]+$/, () => "/" + transcoded_image);
        } else {
            source = url;
        }
    }
    return {
        type,
        source: valid_url(source),
        url: valid_url(url),
        preview: valid_url(preview),
        title: parent.getAttribute("aria-label") ?? url,
        sender,
        original_width_px,
        original_height_px,
    };
}

// Like the old web app, "Download" uses the server's download
// handler for uploaded files, and is only offered on this server.
export function download_url(media: Media): string | undefined {
    if (media.type !== "image" && media.type !== "inline-video") {
        return undefined;
    }
    const url = new URL(media.url, window.location.href);
    if (url.origin !== window.location.origin) {
        return undefined;
    }
    if (url.pathname.startsWith("/user_uploads/")) {
        url.pathname = "/user_uploads/download/" + url.pathname.slice("/user_uploads/".length);
        return url.href;
    }
    return media.url;
}

export type LightboxState = {items: Media[]; index: number};
let lightbox: LightboxState | undefined;
const listeners = new Set<() => void>();

function set_lightbox(value: LightboxState | undefined): void {
    lightbox = value;
    for (const listener of listeners) {
        listener();
    }
}

function sender_of(element: Element): string | undefined {
    return element.closest<HTMLElement>("[data-sender]")?.dataset["sender"];
}

// Opens the media, with the other media of the message list, or only
// that media for a preview of a message being written.
export function open_media(media: Element): void {
    const list = media.closest(".moi-stream");
    const elements = list === null ? [media] : [...list.querySelectorAll(MEDIA_SELECTOR)];
    const index = Math.max(elements.indexOf(media), 0);
    set_lightbox({
        items: (elements.length > 0 ? elements : [media]).map((element) =>
            parse_media(element, sender_of(element)),
        ),
        index,
    });
}

// Opens a list of media, like the photos view's, at `index`.
export function open_items(items: Media[], index: number): void {
    set_lightbox({items, index});
}

export function show_index(index: number): void {
    if (lightbox !== undefined && index >= 0 && index < lightbox.items.length) {
        set_lightbox({...lightbox, index});
    }
}

export function close(): void {
    set_lightbox(undefined);
}

export function useLightbox(): LightboxState | undefined {
    return useSyncExternalStore(
        (listener) => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        () => lightbox,
    );
}
