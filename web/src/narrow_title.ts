import assert from "minimalistic-assert";

import {electron_bridge} from "./electron_bridge.ts";
import * as favicon from "./favicon.ts";
import type {Filter} from "./filter.ts";
import {$t} from "./i18n.ts";
import * as inbox_util from "./inbox_util.ts";
import * as narrow_state from "./narrow_state.ts";
import * as people from "./people.ts";
import * as recent_view_util from "./recent_view_util.ts";
import * as settings_config from "./settings_config.ts";
import {realm} from "./state_data.ts";
import * as stream_data from "./stream_data.ts";
import * as unread from "./unread.ts";
import type {FullUnreadCountsData} from "./unread.ts";
import {user_settings} from "./user_settings.ts";

export let unread_count = 0;
let pm_count = 0;
export let narrow_title = "home";
let current_filter: Filter | undefined;

export function compute_narrow_title(filter?: Filter): string {
    if (filter === undefined) {
        // Views without a message feed in the center pane.
        if (recent_view_util.is_visible()) {
            return $t({defaultMessage: "Recent conversations"});
        }

        assert(inbox_util.is_visible());
        return $t({defaultMessage: "Inbox"});
    }

    const filter_title = filter.get_title();

    if (filter_title === undefined) {
        // Default result for uncommon narrow/search views.
        return $t({defaultMessage: "Search results"});
    }

    if (filter.has_operator("channel")) {
        const sub = stream_data.get_sub_by_id_string(
            filter.terms_with_operator("channel")[0]!.operand,
        );
        if (!sub) {
            // The stream is not set because it does not currently
            // exist, or it is a private stream and the user is not
            // subscribed.
            return filter_title;
        }
        if (filter.has_operator("topic")) {
            const topic_name = filter.terms_with_operator("topic")[0]!.operand;
            return "#" + filter_title + " > " + topic_name;
        }
        return "#" + filter_title;
    }

    if (filter.has_operator("dm")) {
        const user_ids = filter.terms_with_operator("dm")[0]!.operand;

        if (people.is_valid_user_ids(user_ids)) {
            return people.format_recipients(String(user_ids), "long");
        }

        if (user_ids.length > 1) {
            return $t({defaultMessage: "Invalid users"});
        }
        return $t({defaultMessage: "Invalid user"});
    }

    return filter_title;
}

export function redraw_title(): void {
    // Update window title to reflect unread messages in current view
    const new_title =
        (unread_count ? "(" + unread_count + ") " : "") +
        narrow_title +
        " - " +
        realm.realm_name +
        " - " +
        "Zulip";

    document.title = new_title;
}

function counts_current_conversation(): boolean {
    return (
        user_settings.desktop_icon_count_display ===
        settings_config.desktop_icon_count_display_values.current_conversation.code
    );
}

function calculate_badge_count(counts: FullUnreadCountsData): number {
    if (counts_current_conversation() && current_filter?.is_conversation_view()) {
        const dm_user_ids_string = narrow_state.pm_ids_string(current_filter);
        if (dm_user_ids_string !== undefined) {
            return unread.num_unread_for_user_ids_string(dm_user_ids_string);
        }

        const stream_id = narrow_state.stream_id(current_filter, true);
        const topic = narrow_state.topic(current_filter);
        if (stream_id !== undefined && topic !== undefined) {
            return unread.num_unread_for_topic(stream_id, topic);
        }
    }

    // Other views, and other settings, show the account-wide count.
    return unread.calculate_notifiable_count(counts);
}

export function update_unread_counts(counts: FullUnreadCountsData): void {
    const new_unread_count = calculate_badge_count(counts);

    const new_pm_count = counts.direct_message_count;
    if (new_unread_count === unread_count && new_pm_count === pm_count) {
        return;
    }

    unread_count = new_unread_count;
    pm_count = new_pm_count;

    // Indicate the message count in the favicon
    favicon.update_favicon(unread_count, pm_count);

    // Notify the current desktop app's UI about the new unread count.
    electron_bridge?.send_event("total_unread_count", unread_count);

    // TODO: Add a `electron_bridge.updateDirectMessageCount(new_pm_count);` call?
    redraw_title();
}

export function update_narrow_title(filter?: Filter): void {
    current_filter = filter;
    narrow_title = compute_narrow_title(filter);
    if (counts_current_conversation()) {
        // The badge depends on the view, so recount when the view changes.
        update_unread_counts(unread.get_counts());
    }
    redraw_title();
}
