import {$} from "jquery";

import * as compose_ui from "./compose_ui.ts";
import * as condense from "./condense.ts";
import * as message_lists from "./message_lists.ts";
import * as message_scroll_state from "./message_scroll_state.ts";
import * as message_viewport from "./message_viewport.ts";
import * as resize from "./resize.ts";
import * as scroll_bar from "./scroll_bar.ts";
import * as sidebar_ui from "./sidebar_ui.ts";
import * as ui_util from "./ui_util.ts";
import * as util from "./util.ts";

export let _old_width = $(window).width();
let old_height = $(window).height();

let was_left_sidebar_overlay = false;

export function handler(): void {
    const new_width = $(window).width();
    const new_height = $(window).height();
    let width_changed = false;

    const mobile = util.is_mobile();
    const left_sidebar_is_overlay = !ui_util.matches_viewport_state("gte_md_min");

    // Only hide sidebars when entering and exiting the smaller viewport state. Repeated resize events
    // while already narrow (for example, from non-overlay OSKs) should not
    // close a sidebar the user explicitly opened.
    if (
        (!mobile || new_width !== _old_width) &&
        left_sidebar_is_overlay !== was_left_sidebar_overlay
    ) {
        sidebar_ui.hide_all();
    }

    was_left_sidebar_overlay = left_sidebar_is_overlay;

    if (new_width !== _old_width) {
        _old_width = new_width;
        width_changed = true;
    }
    const window_size_changed = width_changed || new_height !== old_height;
    old_height = new_height;
    resize.resize_page_components();
    compose_ui.autosize_textarea($("textarea#compose-textarea"));
    compose_ui.maybe_show_scrolling_formatting_buttons("#message-formatting-controls-container");
    compose_ui.maybe_show_scrolling_formatting_buttons(".message-edit-feature-group");
    const rerender_view_if_needed = true;
    resize.update_recent_view(rerender_view_if_needed);
    scroll_bar.handle_overlay_scrollbars();

    // Re-compute and display/remove 'Show more' buttons to messages
    condense.condense_and_collapse(message_lists.all_current_message_rows());

    // Height can change on mobile OS like i0S if scrolling causes URL bar to change height.
    // We don't want to cause scroll jump in that case and just let our logic for keeping the
    // selected message in the view handle it. Width can change due change in device orientation
    // in which case we want to scroll to the selected message.
    const only_height_changed_on_mobile = mobile && !width_changed;
    // While the feed is scrolling, the selection can lag behind the
    // scroll position, so scrolling to the selected message would undo
    // the scroll. We only skip it for resize events that don't change
    // the window size, like the ones for navbar banners, because
    // re-laying out the feed for a new window size can hide the
    // selected message and fire scroll events of its own.
    const window_size_unchanged_while_scrolling =
        message_scroll_state.actively_scrolling && !window_size_changed;
    // This function might run onReady (if we're in a narrow window),
    // but before we've loaded in the messages; in that case, don't
    // try to scroll to one.
    if (
        !only_height_changed_on_mobile &&
        !window_size_unchanged_while_scrolling &&
        message_lists.current !== undefined &&
        message_lists.current.selected_id() !== -1
    ) {
        // A resize can rewrap messages or move the edges of the
        // visible feed, which can hide the selected message.
        message_viewport.scroll_to_selected_if_out_of_view();
    }
}
