import {t} from "./i18n.ts";
import type {State, Subscription} from "./store.ts";

// Values of the user's settings, as in the API.
const DEMOTE_INACTIVE_AUTOMATIC = 1;
const DEMOTE_INACTIVE_ALWAYS = 2;

// With the "Automatic" setting, inactive channels are demoted only
// for users in many channels.
const DEMOTE_INACTIVE_MIN_CHANNELS = 20;

export type ChannelSection = {
    // "pinned", "channels" or "folder:<folder id>".
    id: string;
    title: string;
    visible: Subscription[];
    muted: Subscription[];
    inactive: Subscription[];
};

function new_section(id: string, title: string): ChannelSection {
    return {id, title, visible: [], muted: [], inactive: []};
}

function section_size(section: ChannelSection): number {
    return section.visible.length + section.muted.length + section.inactive.length;
}

// Follows the old web app's sections: pinned channels, then channel
// folders that have active unmuted channels, then the channels in no
// folder, then the remaining folders. Within each, channels are by
// name, or by newest message first with NOSA_SIDEBAR_RECENT_FIRST.
export function channel_sections(state: State): ChannelSection[] {
    const subscriptions = state.subscriptions
        .filter((subscription) => !subscription.is_archived)
        .toSorted((a, b) => {
            if (state.sidebar_recent_first) {
                const latest_a = state.channel_latest_message_ids.get(a.stream_id) ?? 0;
                const latest_b = state.channel_latest_message_ids.get(b.stream_id) ?? 0;
                if (latest_a !== latest_b) {
                    return latest_b - latest_a;
                }
            }
            return a.name.localeCompare(b.name);
        });
    const demote_inactive =
        state.demote_inactive_streams === DEMOTE_INACTIVE_ALWAYS ||
        (state.demote_inactive_streams === DEMOTE_INACTIVE_AUTOMATIC &&
            subscriptions.length >= DEMOTE_INACTIVE_MIN_CHANNELS);
    const pinned = new_section("pinned", t("pinned_channels"));
    const normal = new_section("channels", t("channels"));
    const folder_sections = new Map<number, ChannelSection>();
    for (const subscription of subscriptions) {
        if (subscription.pin_to_top) {
            // Pinned channels are never treated as inactive, since the
            // user chose to put them here.
            (subscription.is_muted ? pinned.muted : pinned.visible).push(subscription);
            continue;
        }
        const folder =
            state.web_left_sidebar_show_channel_folders && subscription.folder_id !== null
                ? state.channel_folders.get(subscription.folder_id)
                : undefined;
        let section = normal;
        if (folder !== undefined) {
            section =
                folder_sections.get(folder.id) ?? new_section(`folder:${folder.id}`, folder.name);
            folder_sections.set(folder.id, section);
        }
        if (demote_inactive && !subscription.is_recently_active) {
            section.inactive.push(subscription);
        } else if (subscription.is_muted) {
            section.muted.push(subscription);
        } else {
            section.visible.push(subscription);
        }
    }

    if (section_size(pinned) > 0 || folder_sections.size > 0) {
        normal.title = t("other_channels");
    }
    const folders = folder_sections
        .entries()
        .toArray()
        .toSorted(
            ([a], [b]) =>
                (state.channel_folders.get(a)?.order ?? 0) -
                (state.channel_folders.get(b)?.order ?? 0),
        )
        .map(([, section]) => section);
    return [
        pinned,
        ...folders.filter((section) => section.visible.length > 0),
        normal,
        ...folders.filter((section) => section.visible.length === 0),
    ].filter((section) => section_size(section) > 0);
}

export const COLLAPSED_SECTIONS_KEY = "moi_collapsed_sidebar_sections";

export function load_collapsed_sections(): Set<string> {
    try {
        const saved: unknown = JSON.parse(localStorage.getItem(COLLAPSED_SECTIONS_KEY) ?? "[]");
        return new Set(Array.isArray(saved) ? saved.map(String) : []);
    } catch {
        return new Set();
    }
}
