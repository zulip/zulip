import {useSyncExternalStore} from "react";

// The user whose profile card is open, if any. Any message's sender
// can be opened, so the card is shown once, by the app.
let open_user_id: number | undefined;
const listeners = new Set<() => void>();

function set_open_user_id(user_id: number | undefined): void {
    open_user_id = user_id;
    for (const listener of listeners) {
        listener();
    }
}

export function open_user_card(user_id: number): void {
    set_open_user_id(user_id);
}

export function close_user_card(): void {
    set_open_user_id(undefined);
}

export function useOpenUserCard(): number | undefined {
    return useSyncExternalStore(
        (listener) => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        () => open_user_id,
    );
}
