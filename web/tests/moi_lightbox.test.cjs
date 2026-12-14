"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

window.location = {origin: "https://chat.uway.asia", href: "https://chat.uway.asia/moi/"};

const {download_url, parse_media} = zrequire("moi/lightbox");

// A minimal media element in a rendered message: its attributes, the
// attributes of its link, and the classes of its ancestors.
function make_media({attrs = {}, parent_attrs = {}, wrapper = "message-media-inline-image"}) {
    const parent = {
        getAttribute: (name) => parent_attrs[name] ?? null,
    };
    return {
        parentElement: parent,
        classList: {contains: () => false},
        getAttribute: (name) => attrs[name] ?? null,
        closest: (selector) => (selector === `.${wrapper}` ? {} : null),
    };
}

run_test("parse_media image", () => {
    const media = make_media({
        attrs: {
            src: "https://chat.uway.asia/user_uploads/thumbnail/1/ab/cat.png/840x560.webp",
            "data-original-dimensions": "1200x800",
        },
        parent_attrs: {
            href: "https://chat.uway.asia/user_uploads/1/ab/cat.png",
            "aria-label": "cat.png",
        },
    });
    assert.deepEqual(parse_media(media, "Lan"), {
        type: "image",
        source: "https://chat.uway.asia/user_uploads/1/ab/cat.png",
        url: "https://chat.uway.asia/user_uploads/1/ab/cat.png",
        preview: "https://chat.uway.asia/user_uploads/thumbnail/1/ab/cat.png/840x560.webp",
        title: "cat.png",
        sender: "Lan",
        original_width_px: 1200,
        original_height_px: 800,
    });

    const heic = make_media({
        attrs: {
            src: "https://chat.uway.asia/user_uploads/thumbnail/1/ab/a.heic/840x560.webp",
            "data-transcoded-image": "1200x800.webp",
        },
        parent_attrs: {href: "https://chat.uway.asia/user_uploads/1/ab/a.heic"},
    });
    assert.equal(
        parse_media(heic, undefined).source,
        "https://chat.uway.asia/user_uploads/thumbnail/1/ab/a.heic/1200x800.webp",
    );
});

run_test("parse_media videos", () => {
    const youtube = make_media({
        attrs: {src: "https://i.ytimg.com/vi/abc/default.jpg"},
        parent_attrs: {href: "https://www.youtube.com/watch?v=abc&t=1m5s", "data-id": "abc"},
        wrapper: "youtube-video",
    });
    const media = parse_media(youtube, undefined);
    assert.equal(media.type, "youtube-video");
    assert.equal(media.source, "https://www.youtube.com/embed/abc?start=65");

    const vimeo = make_media({
        parent_attrs: {href: "https://vimeo.com/42", "data-id": "42"},
        wrapper: "vimeo-video",
    });
    assert.equal(parse_media(vimeo, undefined).source, "https://player.vimeo.com/video/42");

    const inline = make_media({
        attrs: {src: "https://chat.uway.asia/user_uploads/1/ab/clip.mp4"},
        parent_attrs: {href: "https://chat.uway.asia/user_uploads/1/ab/clip.mp4"},
        wrapper: "message_inline_video",
    });
    assert.equal(parse_media(inline, undefined).type, "inline-video");
});

run_test("download_url", () => {
    const media = (type, url) => ({type, url});
    assert.equal(
        download_url(media("image", "https://chat.uway.asia/user_uploads/1/ab/cat.png")),
        "https://chat.uway.asia/user_uploads/download/1/ab/cat.png",
    );
    assert.equal(
        download_url(media("image", "https://chat.uway.asia/static/a.png")),
        "https://chat.uway.asia/static/a.png",
    );
    assert.equal(download_url(media("image", "https://example.com/a.png")), undefined);
    assert.equal(download_url(media("youtube-video", "https://youtube.com/watch")), undefined);
});
