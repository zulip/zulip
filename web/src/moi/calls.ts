// Video and voice call links in the compose box, as in the old web
// app's compose_call_ui.ts: Jitsi links are made here, and the other
// providers make a meeting through the server's /calls endpoints.

import * as z from "zod/mini";

import {api_get, api_post} from "./api.ts";
import {t} from "./i18n.ts";
import type {OAuthCallProvider, VideoCalls} from "./store.ts";

function is_provider(video_calls: VideoCalls, name: string): boolean {
    return video_calls.provider_ids.get(name) === video_calls.provider;
}

export function oauth_call_provider(video_calls: VideoCalls): OAuthCallProvider | undefined {
    if (is_provider(video_calls, "google_meet")) {
        return "google_meet";
    }
    if (is_provider(video_calls, "webex")) {
        return "webex";
    }
    if (is_provider(video_calls, "zoom") || is_provider(video_calls, "zoom_server_to_server")) {
        return "zoom";
    }
    return undefined;
}

export function show_video_call_button(video_calls: VideoCalls): boolean {
    if (is_provider(video_calls, "disabled")) {
        return false;
    }
    return !is_provider(video_calls, "jitsi_meet") || video_calls.jitsi_server_url !== null;
}

export function show_voice_call_button(video_calls: VideoCalls): boolean {
    return (
        (is_provider(video_calls, "jitsi_meet") && video_calls.jitsi_server_url !== null) ||
        is_provider(video_calls, "zoom") ||
        is_provider(video_calls, "zoom_server_to_server") ||
        is_provider(video_calls, "big_blue_button")
    );
}

// Whether making a call needs the user to connect their account with
// the provider first.
export function needs_oauth(video_calls: VideoCalls): boolean {
    const provider = oauth_call_provider(video_calls);
    return (
        provider !== undefined &&
        !video_calls.has_token[provider] &&
        // Server-to-server Zoom needs no user account.
        !is_provider(video_calls, "zoom_server_to_server")
    );
}

export function jitsi_call_url(base_url: string, call_id: string, is_voice_call: boolean): string {
    const url = new URL(base_url);
    const separator = url.pathname.endsWith("/") ? "" : "/";
    url.pathname += `${separator}${call_id}`;
    // Jitsi remembers the last call's type, so video calls say that
    // the video should start on.
    url.hash = `config.startWithVideoMuted=${is_voice_call}`;
    return url.href;
}

export function call_link(url: string, is_voice_call: boolean): string {
    return `[${t(is_voice_call ? "join_voice_call" : "join_video_call")}](${url})`;
}

const call_response_schema = z.object({url: z.string()});

// The URL of a new call. `recipient_label` names the meeting for
// providers that show a name, like "#channel > topic".
export async function create_call_url(
    video_calls: VideoCalls,
    is_voice_call: boolean,
    recipient_label: string,
): Promise<string> {
    const oauth_provider = oauth_call_provider(video_calls);
    let response;
    if (oauth_provider !== undefined) {
        response = await api_post(`calls/${oauth_provider}/create`, {
            is_video_call: !is_voice_call,
        });
    } else if (is_provider(video_calls, "big_blue_button")) {
        response = await api_get("calls/bigbluebutton/create", {
            meeting_name: `${recipient_label} meeting`.trimStart(),
            voice_only: is_voice_call,
        });
    } else if (is_provider(video_calls, "constructor_groups")) {
        response = await api_post("calls/constructorgroups/create");
    } else if (is_provider(video_calls, "nextcloud_talk")) {
        response = await api_post("calls/nextcloud_talk/create", {
            room_name: `${recipient_label} conversation`.trimStart(),
        });
    } else if (is_provider(video_calls, "jitsi_meet") && video_calls.jitsi_server_url !== null) {
        const call_id = Math.floor(Math.random() * 9e14) + 1e14;
        return jitsi_call_url(video_calls.jitsi_server_url, call_id.toString(), is_voice_call);
    } else {
        throw new Error(`Unknown video call provider ${video_calls.provider}`);
    }
    return call_response_schema.parse(response).url;
}

// Opens the provider's page to connect the user's account; the server
// then sends a has_*_token event.
export function open_oauth_window(provider: OAuthCallProvider): void {
    window.open(
        `${window.location.origin}/calls/${provider}/register`,
        "_blank",
        "width=800,height=500,noopener,noreferrer",
    );
}
