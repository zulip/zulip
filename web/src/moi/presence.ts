import * as store from "./store.ts";

// Like the old web app, the user counts as active while this window
// gets input, and as idle five minutes after the last input.
const IDLE_TIMEOUT_MS = 5 * 60 * 1000;

let client_is_active = document.hasFocus();
let new_user_input = true;
let idle_timer: ReturnType<typeof setTimeout> | undefined;

function send(ping_only: boolean): void {
    const status = client_is_active ? "active" : "idle";
    void (async () => {
        try {
            await store.send_presence(status, ping_only, new_user_input);
            new_user_input = false;
        } catch {
            // The next periodic update tries again.
        }
    })();
}

function mark_client_active(): void {
    if (!client_is_active) {
        client_is_active = true;
        send(true);
    }
    clearTimeout(idle_timer);
    idle_timer = setTimeout(() => {
        client_is_active = false;
    }, IDLE_TIMEOUT_MS);
}

export function initialize(ping_interval_seconds: number): void {
    document.addEventListener("mousemove", () => {
        new_user_input = true;
    });
    for (const event_name of [
        "focus",
        "keydown",
        "mousedown",
        "mousemove",
        "touchmove",
        "touchstart",
        "wheel",
    ]) {
        window.addEventListener(event_name, mark_client_active, {passive: true});
    }
    if (client_is_active) {
        mark_client_active();
    }
    send(false);
    setInterval(() => {
        send(false);
    }, ping_interval_seconds * 1000);
}
