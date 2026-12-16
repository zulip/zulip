// At /cai-dat/, the old web app shows only its settings overlays, for
// the React app at / to link to; its sidebars and message view
// stay hidden, and closing the overlay returns to the React app.

import * as hash_parser from "./hash_parser.ts";

const DEFAULT_HASH = "#settings/profile";
const REACT_APP_URL = "/";

export function is_settings_only(): boolean {
    return window.location.pathname.startsWith("/cai-dat/");
}

export function leave(): void {
    window.location.assign(REACT_APP_URL);
}

export function initialize(): void {
    if (!is_settings_only()) {
        return;
    }
    document.body.classList.add("nosa-settings-only");
    // Like the React app, it has only the light theme, whatever the
    // user's theme setting; the server set the theme's class already.
    document.documentElement.classList.remove("color-scheme-automatic", "dark-theme");
    if (!hash_parser.is_overlay_hash(window.location.hash)) {
        window.history.replaceState(null, "", DEFAULT_HASH);
    }
}
