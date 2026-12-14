"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const calls = zrequire("moi/calls");

const provider_ids = new Map([
    ["disabled", 0],
    ["jitsi_meet", 1],
    ["zoom", 3],
    ["big_blue_button", 4],
    ["google_meet", 5],
    ["zoom_server_to_server", 6],
]);

function video_calls(provider, fields = {}) {
    return {
        provider: provider_ids.get(provider),
        provider_ids,
        jitsi_server_url: "https://meet.jit.si",
        google_meet_app_internal: false,
        has_token: {google_meet: false, webex: false, zoom: false},
        ...fields,
    };
}

run_test("call buttons", () => {
    const buttons = (settings) => [
        calls.show_video_call_button(settings),
        calls.show_voice_call_button(settings),
    ];
    assert.deepEqual(buttons(video_calls("disabled")), [false, false]);
    assert.deepEqual(buttons(video_calls("jitsi_meet")), [true, true]);
    assert.deepEqual(buttons(video_calls("jitsi_meet", {jitsi_server_url: null})), [false, false]);
    assert.deepEqual(buttons(video_calls("google_meet")), [true, false]);
    assert.deepEqual(buttons(video_calls("big_blue_button")), [true, true]);
});

run_test("needs_oauth", () => {
    assert.equal(calls.needs_oauth(video_calls("jitsi_meet")), false);
    assert.equal(calls.needs_oauth(video_calls("zoom")), true);
    assert.equal(
        calls.needs_oauth(
            video_calls("zoom", {has_token: {google_meet: false, webex: false, zoom: true}}),
        ),
        false,
    );
    assert.equal(calls.needs_oauth(video_calls("zoom_server_to_server")), false);
    assert.equal(calls.oauth_call_provider(video_calls("zoom_server_to_server")), "zoom");
    assert.equal(calls.oauth_call_provider(video_calls("google_meet")), "google_meet");
});

run_test("jitsi_call_url", () => {
    assert.equal(
        calls.jitsi_call_url("https://meet.jit.si", "123", false),
        "https://meet.jit.si/123#config.startWithVideoMuted=false",
    );
    assert.equal(
        calls.jitsi_call_url("https://jitsi.example.com/rooms/", "123", true),
        "https://jitsi.example.com/rooms/123#config.startWithVideoMuted=true",
    );
});

run_test("call_link", () => {
    assert.equal(
        calls.call_link("https://meet.jit.si/1", false),
        "[Tham gia cuộc gọi video.](https://meet.jit.si/1)",
    );
});
