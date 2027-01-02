import {$} from "jquery";
import assert from "minimalistic-assert";
import type * as tippy from "tippy.js";

import render_extended_narrow_description_overlay from "../templates/extended_narrow_description_overlay.hbs";
import render_message_view_header from "../templates/message_view_header.hbs";
import render_user_names_with_loading_state from "../templates/user_names_with_loading_state.hbs";

import {Filter} from "./filter.ts";
import * as hash_util from "./hash_util.ts";
import {$t} from "./i18n.ts";
import * as inbox_util from "./inbox_util.ts";
import * as narrow_state from "./narrow_state.ts";
import {page_params} from "./page_params.ts";
import * as people from "./people.ts";
import * as popover_menus from "./popover_menus.ts";
import * as popovers from "./popovers.ts";
import * as recent_view_util from "./recent_view_util.ts";
import * as rendered_markdown from "./rendered_markdown.ts";
import * as search from "./search.ts";
import {current_user} from "./state_data.ts";
import * as stream_data from "./stream_data.ts";
import type {StreamSubscription} from "./sub_store.ts";

type MessageViewHeaderContext = {
    title?: string | undefined;
    title_html?: string | undefined;
    description?: string;
    link?: string;
    rendered_narrow_description?: string;
    is_admin?: boolean;
    stream?: StreamSubscription;
    stream_settings_link?: string;
} & (
    | {
          zulip_icon: string;
      }
    | {
          icon: string | undefined;
      }
);

function dm_narrow_has_loading_full_name(filter: Filter): boolean {
    if (!filter.has_operator("dm")) {
        return false;
    }
    const user_ids = filter.terms_with_operator("dm")[0]!.operand;
    return user_ids.some((user_id) => people.is_display_full_name_loading(user_id));
}

function get_dm_title_html(filter: Filter): string {
    const user_ids = filter.terms_with_operator("dm")[0]!.operand;
    return render_user_names_with_loading_state({
        users: people.get_display_names_with_loading_state(user_ids, (user_id) =>
            Filter.get_dm_title_user_name(user_id),
        ),
        use_long_list_style: true,
    });
}

function get_message_view_header_context(filter: Filter | undefined): MessageViewHeaderContext {
    if (recent_view_util.is_visible()) {
        return {
            title: $t({defaultMessage: "Recent conversations"}),
            description: $t({defaultMessage: "Overview of ongoing conversations."}),
            zulip_icon: "recent",
            link: "/help/recent-conversations",
        };
    }

    if (inbox_util.is_visible() && !inbox_util.is_channel_view()) {
        return {
            title: $t({defaultMessage: "Inbox"}),
            description: $t({
                defaultMessage: "Overview of your conversations with unread messages.",
            }),
            zulip_icon: "inbox",
            link: "/help/inbox",
        };
    }

    // TODO: If we're not in the recent or inbox view, there should be
    // a message feed with a declared filter in the center pane. But
    // because of an initialization order bug, this function gets
    // called with a filter of `undefined` when loading the web app
    // with, say, inbox as the home view.
    //
    // TODO: Refactor this function to move the inbox/recent cases
    // into the caller, and this function can always get a Filter object.
    //
    // TODO: This ideally doesn't need a special case, we can just use
    // `filter.get_description` for it.
    if (filter === undefined || filter.is_in_home()) {
        let description;
        if (page_params.is_spectator) {
            description = $t({
                defaultMessage: "All your messages.",
            });
        } else {
            description = $t({
                defaultMessage: "All your messages except those in muted channels and topics.",
            });
        }
        return {
            title: $t({defaultMessage: "Combined feed"}),
            description,
            zulip_icon: "all-messages",
            link: "/help/combined-feed",
        };
    }

    const title = filter.get_title();
    const description = filter.get_description()?.description;
    const link = filter.get_description()?.link;
    assert(title !== undefined);
    const context = filter.add_icon_data({
        title,
        description,
        link,
    });

    if (dm_narrow_has_loading_full_name(filter)) {
        return {
            ...context,
            title: undefined,
            title_html: get_dm_title_html(filter),
        };
    }

    if (filter.has_operator("channel")) {
        const current_stream = stream_data.get_sub_by_id_string(
            filter.terms_with_operator("channel")[0]!.operand,
        );
        if (!current_stream) {
            return {
                ...context,
                rendered_narrow_description: $t({
                    defaultMessage: "This channel does not exist or is private.",
                }),
            };
        }

        // We can now be certain that the narrow
        // involves a stream which exists and
        // the current user can access.
        return {
            ...context,
            is_admin: current_user.is_admin,
            rendered_narrow_description: current_stream.rendered_description,
            stream: current_stream,
            stream_settings_link: hash_util.channels_settings_edit_url(current_stream, "general"),
        };
    }

    return context;
}

export function colorize_message_view_header(): void {
    const current_sub = narrow_state.stream_sub();
    if (!current_sub) {
        return;
    }
    $("#message_view_header .navbar-icon").css("color", current_sub.color);
}

function append_and_display_title_area(context: MessageViewHeaderContext): void {
    const $message_view_header_elem = $("#message_view_header");
    // Close any menu opened from the channel button, since the button is
    // about to be replaced, and the menu's items may no longer apply.
    const channel_button = $message_view_header_elem.find<tippy.ReferenceElement>(
        ".message-header-channel-button",
    )[0];
    popover_menus.hide_current_popover_if_visible(channel_button?._tippy ?? null);
    $message_view_header_elem.html(render_message_view_header(context));
    if (context.stream_settings_link) {
        colorize_message_view_header();
    }
    $message_view_header_elem.removeClass("notdisplayed");
    const $content = $message_view_header_elem.find("span.rendered_markdown");
    if ($content) {
        // Update syntax like stream names, emojis, mentions, timestamps.
        rendered_markdown.update_elements($content);
    }
}

function build_message_view_header(filter: Filter | undefined): void {
    // This makes sure we don't waste time appending
    // message_view_header on a template where it's never used
    if (filter && !filter.is_common_narrow()) {
        search.open_search_bar_and_close_narrow_description();
    } else {
        const context = get_message_view_header_context(filter);
        append_and_display_title_area(context);
        search.close_search();
    }
}

export function initialize(): void {
    render_title_area();

    $("body").on("mouseenter mouseleave", ".narrow_description", function (event) {
        const $view_description_elt = $(this);
        let hover_timeout;

        if (event.type === "mouseenter") {
            if (!$view_description_elt.hasClass("view-description-extended")) {
                const current_width = $view_description_elt.outerWidth();
                // Set fixed width for word-wrap to work
                $view_description_elt.css("width", current_width + "px");
            }
            hover_timeout = setTimeout(() => {
                $view_description_elt.addClass("view-description-extended");
                $(".top-navbar-container").addClass(
                    "top-navbar-container-allow-description-extension",
                );
            }, 250);
            $view_description_elt.data("hover_timeout", hover_timeout);
        } else if (event.type === "mouseleave") {
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
            hover_timeout = $view_description_elt.data("hover_timeout");
            if (typeof hover_timeout === "number") {
                // Clear any pending hover_timeout to prevent unexpected behavior
                clearTimeout(hover_timeout);
            }
            $view_description_elt.addClass("leaving-extended-view-description");

            // Wait for the reverse animation duration before cleaning up
            setTimeout(() => {
                $view_description_elt.removeClass("view-description-extended");
                $view_description_elt.removeClass("leaving-extended-view-description");
                // Reset to flexbox-determined width
                $view_description_elt.css("width", "");
            }, 100);
        }
    });

    $("body").on("click", "#extend-narrow-description", () => {
        const filter = narrow_state.filter();
        const context = get_message_view_header_context(filter);

        const $extended_narrow_description_overlay = $(
            render_extended_narrow_description_overlay(context),
        );
        $("#header-container").append($extended_narrow_description_overlay);

        $("#extended-narrow-description-overlay").addClass("expanded");
        popovers.hide_all();
    });

    $("body").on("click", "#extended-narrow-description-overlay-exit", () => {
        close_extended_narrow_description_overlay();
    });
}

export function is_extended_narrow_description_overlay_open(): boolean {
    return $("#header-container #extended-narrow-description-overlay").length > 0;
}

export function close_extended_narrow_description_overlay(): void {
    $("#header-container #extended-narrow-description-overlay").remove();
}

export function maybe_close_extended_narrow_description_overlay(): void {
    // The popover is only for narrow screens; close it if the window
    // is widened past the point where its info icon is shown.
    const icon = document.querySelector("#extend-narrow-description");
    if (is_extended_narrow_description_overlay_open() && !icon?.getClientRects().length) {
        close_extended_narrow_description_overlay();
    }
}

export function render_title_area(): void {
    // Close the description popover when the view changes.
    close_extended_narrow_description_overlay();
    const filter = narrow_state.filter();
    build_message_view_header(filter);
}

export function handle_users_fetched(user_ids: number[]): void {
    for (const user_id of user_ids) {
        maybe_update_navbar_title_for_user(user_id);
    }
}

// This function checks if "modified_sub" which is the stream whose values
// have been updated is the same as the stream which is currently
// narrowed and rerenders if necessary
export function maybe_rerender_title_area_for_stream(modified_stream_id: number): void {
    const current_stream_id = narrow_state.stream_id();

    if (current_stream_id === modified_stream_id) {
        render_title_area();
    }
}

// The navbar title shows a user's name when narrowed to a DM that
// includes them or to messages sent by them, so we refresh it for a
// rename of such a user.
export function maybe_update_navbar_title_for_user(modified_user_id: number): void {
    const filter = narrow_state.filter();
    if (filter === undefined) {
        return;
    }
    // Only common narrows show a name in the title; others show a search
    // bar and have no title to update.
    if (!filter.is_common_narrow()) {
        return;
    }
    const narrowed_to_dm_with_user = narrow_state.pm_ids_set(filter).has(modified_user_id);
    const sender_id = filter.terms_with_operator("sender")[0]?.operand;
    const narrowed_to_messages_sent_by_user = sender_id === modified_user_id;

    if (narrowed_to_dm_with_user || narrowed_to_messages_sent_by_user) {
        // Update just the title text rather than rebuilding the whole
        // header with render_title_area(), which would close or reset a
        // search bar the user has open to refine the narrow. For these
        // narrows the icon doesn't depend on the modified user.
        const $title = $("#message_view_header .message-header-navbar-title");
        if (dm_narrow_has_loading_full_name(filter)) {
            $title.html(get_dm_title_html(filter));
            return;
        }
        const title = filter.get_title();
        assert(title !== undefined);
        $title.text(title);
    }
}
