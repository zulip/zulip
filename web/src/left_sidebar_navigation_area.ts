import {$} from "jquery";
import _ from "lodash";

import * as drafts from "./drafts.ts";
import type {Filter} from "./filter.ts";
import {localstorage} from "./localstorage.ts";
import * as message_reminder from "./message_reminder.ts";
import * as navigation_views from "./navigation_views.ts";
import {page_params} from "./page_params.ts";
import * as people from "./people.ts";
import * as scheduled_messages from "./scheduled_messages.ts";
import * as scroll_util from "./scroll_util.ts";
import * as settings_config from "./settings_config.ts";
import type {NarrowTerm} from "./state_data.ts";
import * as ui_util from "./ui_util.ts";
import * as unread from "./unread.ts";
import {user_settings} from "./user_settings.ts";
import * as util from "./util.ts";

let last_mention_count = 0;
const ls_key = "left_sidebar_views_state";
const ls = localstorage();

const STATES = {
    EXPANDED: "expanded",
    CONDENSED: "condensed",
};

export function restore_views_state(): void {
    if (page_params.is_spectator) {
        // Spectators should always see the expanded view.
        return;
    }

    const views_state = ls.get(ls_key);
    // Expanded state is default, so we only need to collapse the views
    // section if the state is condensed.
    if (views_state === STATES.CONDENSED) {
        force_collapse_views();
    }
}

function save_state(state: string): void {
    ls.set(ls_key, state);
}

export function update_starred_count(count: number, hidden: boolean): void {
    const $starred_li = $(".top_left_starred_messages");
    ui_util.update_unread_count_in_dom($starred_li, count);

    if (hidden) {
        $starred_li.addClass("hide_starred_message_count");
        return;
    }
    $starred_li.removeClass("hide_starred_message_count");
}

export function update_scheduled_messages_row(): void {
    const $scheduled_li = $(".top_left_scheduled_messages");
    const count = scheduled_messages.get_count();
    $scheduled_li.toggleClass("hidden-by-filters", count === 0);
    ui_util.update_unread_count_in_dom($scheduled_li, count);
}

export function update_reminders_row(): void {
    const $reminders_li = $(".top_left_reminders");
    const count = message_reminder.get_count();
    $reminders_li.toggleClass("hidden-by-filters", count === 0);
    ui_util.update_unread_count_in_dom($reminders_li, count);
}

export let update_dom_with_unread_counts = function (
    counts: unread.FullUnreadCountsData,
    skip_animations: boolean,
): void {
    // Note that direct message counts are handled in pm_list.ts.

    // mentioned/home views have simple integer counts
    const $mentioned_li = $(".top_left_mentions");
    const $home_view_li = $(".selected-home-view");
    const $condensed_view_li = $(".top_left_condensed_unread_marker");

    ui_util.update_unread_count_in_dom($mentioned_li, counts.mentioned_message_count);
    ui_util.update_unread_count_in_dom($home_view_li, counts.home_unread_messages);
    ui_util.update_unread_count_in_dom($condensed_view_li, counts.home_unread_messages);

    if (!skip_animations) {
        animate_unread_changes($mentioned_li, counts.mentioned_message_count, last_mention_count);
    }

    last_mention_count = counts.mentioned_message_count;
};

export function rewire_update_dom_with_unread_counts(
    value: typeof update_dom_with_unread_counts,
): void {
    update_dom_with_unread_counts = value;
}

export let select_top_left_corner_item = function (narrow_to_activate: string): void {
    $(".top-left-active-filter").removeClass("top-left-active-filter");
    if (narrow_to_activate !== "") {
        $(narrow_to_activate).addClass("top-left-active-filter");
    }
};

export function rewire_select_top_left_corner_item(
    func: (narrow_to_activate: string) => void,
): void {
    select_top_left_corner_item = func;
}

export function handle_narrow_activated(filter: Filter): void {
    let terms: NarrowTerm[];
    let filter_name: NarrowTerm["operand"];

    // TODO: handle confused filters like "in:all stream:foo"
    terms = filter.terms_with_operator("in");
    if (terms[0] !== undefined) {
        filter_name = terms[0].operand;
        if (filter_name === "home") {
            highlight_all_messages_view();
            return;
        }
    }
    terms = filter.terms_with_operator("is");
    if (terms[0] !== undefined) {
        filter_name = terms[0].operand;
        if (filter_name === "starred") {
            select_top_left_corner_item(".top_left_starred_messages");
            return;
        }
        if (filter_name === "mentioned") {
            select_top_left_corner_item(".top_left_mentions");
            return;
        }
    }
    const term_types = filter.sorted_term_types();
    if (
        _.isEqual(term_types, ["sender", "has-reaction"]) &&
        filter.terms_with_operator("sender")[0]!.operand === people.my_current_user_id()
    ) {
        select_top_left_corner_item(".top_left_my_reactions");
        return;
    }

    // If we don't have a specific handler for this narrow, we just clear all.
    select_top_left_corner_item("");
}

function is_collapsed_by_scroll(): boolean {
    return $("#views-label-container").hasClass("collapsed-by-scroll");
}

// The views menu offers views, and the home view's options, only when
// their rows are out of view. A collapsed views section still shows the
// active view's row.
export function views_menu_shows_condensed_views(): boolean {
    return !views_header_looks_expanded();
}

export function views_menu_shows_home_view_options(is_home_view_active: boolean): boolean {
    return views_menu_shows_condensed_views() && (!is_home_view_active || is_collapsed_by_scroll());
}

export function views_header_looks_expanded(): boolean {
    return (
        $("#views-label-container").hasClass("showing-expanded-navigation") &&
        !is_collapsed_by_scroll()
    );
}

// While the views section stays at the top of the left sidebar's
// scroll container, scroll anchoring would keep the rows below it in
// place as it expands or collapses, and it would cover or uncover them.
// Keep the scroll position instead, so that they move down or up with
// it. If it doesn't stay at the top before or after, the views list
// scrolls out of view above the rows, so we leave them in place, as
// scroll anchoring does.
function update_views_keeping_scroll_position(update_views: () => void): void {
    const $scroll_container = scroll_util.get_left_sidebar_scroll_container();
    const scroll_top = $scroll_container.scrollTop()!;
    const stayed_at_top = views_section_stays_at_top();
    update_views();
    if (stayed_at_top && views_section_stays_at_top()) {
        $scroll_container.scrollTop(scroll_top);
    }
}

// Zooming in hides the views list, so the browser may scroll the left
// sidebar, and it doesn't always scroll it back once the views list is
// shown again. So we undo that scrolling when zooming out.
let scroll_top_change_from_zooming_in = 0;

export function zoom_in_keeping_scroll_position(add_zoom_classes: () => void): void {
    const $scroll_container = scroll_util.get_left_sidebar_scroll_container();
    const scroll_top = $scroll_container.scrollTop()!;
    add_zoom_classes();
    scroll_top_change_from_zooming_in = $scroll_container.scrollTop()! - scroll_top;
}

export function zoom_out_keeping_scroll_position(remove_zoom_classes: () => void): void {
    const $scroll_container = scroll_util.get_left_sidebar_scroll_container();
    const scroll_top = $scroll_container.scrollTop()!;
    remove_zoom_classes();
    // Callers may scroll to a row next, before the resize observer runs.
    update_sticky_views();
    $scroll_container.scrollTop(scroll_top - scroll_top_change_from_zooming_in);
    scroll_top_change_from_zooming_in = 0;
}

function update_views_toggle_icon(): void {
    const looks_expanded = views_header_looks_expanded();
    $("#toggle-top-left-navigation-area-icon")
        .toggleClass("rotate-icon-down", looks_expanded)
        .toggleClass("rotate-icon-right", !looks_expanded);
}

export function expand_views($views_label_container: JQuery): void {
    update_views_keeping_scroll_position(() => {
        $views_label_container.addClass("showing-expanded-navigation");
        $views_label_container.removeClass("showing-condensed-navigation");
        update_collapse_on_scroll();
    });
}

export function collapse_views($views_label_container: JQuery): void {
    update_views_keeping_scroll_position(() => {
        $views_label_container.addClass("showing-condensed-navigation");
        $views_label_container.removeClass("showing-expanded-navigation");
        update_collapse_on_scroll();
    });
}

function collapses_on_scroll(): boolean {
    return $("#left-sidebar-navigation-area").hasClass("collapse-on-scroll");
}

function scrolls_away(): boolean {
    return $("#left-sidebar-navigation-area").hasClass("scrolls-away");
}

export function views_section_stays_at_top(): boolean {
    return !collapses_on_scroll() && !scrolls_away();
}

// The sticky views, which stay at the top of the left sidebar's
// scroll container, are the views section, or just its header if the
// section collapses on scroll. There are none if it scrolls away.
function get_sticky_views_selector(): string | undefined {
    if (scrolls_away()) {
        return undefined;
    }
    return collapses_on_scroll() ? "#views-label-container" : "#left-sidebar-navigation-area";
}

// Sticky headers below the sticky views are offset by this height.
export function get_sticky_height(): number {
    const sticky_views_selector = get_sticky_views_selector();
    if (sticky_views_selector === undefined) {
        return 0;
    }
    return util.the($(sticky_views_selector)).getBoundingClientRect().height;
}

export function is_in_sticky_views($elt: JQuery): boolean {
    const sticky_views_selector = get_sticky_views_selector();
    return sticky_views_selector !== undefined && $elt.closest(sticky_views_selector).length > 0;
}

// On a short screen, a views section that doesn't collapse on scroll
// would leave less than this many rows of the left sidebar to scroll
// through if it stayed at the top, so it scrolls away with the rest
// instead. The sticky headers for direct messages and channel folders
// take up about two and a half of these rows.
const MIN_SCROLLABLE_ROWS = 5;

function update_scrolls_away(): void {
    const scroll_container_height = util
        .the($("#left_sidebar_scroll_container"))
        .getBoundingClientRect().height;
    const views_height = util
        .the($("#left-sidebar-navigation-area"))
        .getBoundingClientRect().height;
    const row_height = util.the($("#views-label-container")).getBoundingClientRect().height;
    $("#left-sidebar-navigation-area").toggleClass(
        "scrolls-away",
        !collapses_on_scroll() &&
            scroll_container_height - views_height < MIN_SCROLLABLE_ROWS * row_height,
    );
}

function update_sticky_height(): void {
    $("#left_sidebar_scroll_container").css(
        "--left-sidebar-sticky-views-height",
        `${get_sticky_height()}px`,
    );
}

// The left sidebar's scroll position at which the views section,
// except for the sticky views, is out of view, with the direct
// messages section right below the sticky views. This is 0 unless the
// views section collapses on scroll or scrolls away, and rounded down
// because browsers may round scroll positions down to whole pixels.
export function get_views_collapse_scroll_top(): number {
    if (collapses_on_scroll()) {
        return Math.floor(
            util.the($("#left-sidebar-navigation-list")).getBoundingClientRect().height,
        );
    }
    if (scrolls_away()) {
        return Math.floor(
            util.the($("#left-sidebar-navigation-area")).getBoundingClientRect().height,
        );
    }
    return 0;
}

// How far the left sidebar is scrolled past get_views_collapse_scroll_top,
// or a negative number if it isn't scrolled that far. Browsers round
// scroll positions to physical pixels, so with fractional display
// scaling or zoom, scrolling to that position can end up slightly
// before or after it, which we count as being at it.
export function get_scroll_distance_past_views(): number {
    const scroll_top = scroll_util.get_left_sidebar_scroll_container().scrollTop() ?? 0;
    const distance = scroll_top - get_views_collapse_scroll_top();
    return Math.abs(distance) <= 1 ? 0 : distance;
}

// Hiding some of the left sidebar's rows can make it too short to
// stay scrolled as far down, so that the browser scrolls it back to
// partway through the views section. Rather than leave the views
// section partly out of view, show all of it.
export function scroll_to_top_if_scrolled_back_into_views(previous_scroll_top: number): void {
    const $scroll_container = scroll_util.get_left_sidebar_scroll_container();
    const scroll_top = $scroll_container.scrollTop()!;
    if (
        scroll_top < previous_scroll_top &&
        scroll_top > 0 &&
        get_scroll_distance_past_views() < 0
    ) {
        $scroll_container.scrollTop(0);
    }
}

// Like the direct messages header, the views header looks collapsed
// while the views list is scrolled out of view under it.
function update_collapsed_by_scroll(): void {
    $("#views-label-container").toggleClass(
        "collapsed-by-scroll",
        collapses_on_scroll() &&
            get_views_collapse_scroll_top() > 0 &&
            get_scroll_distance_past_views() >= 0,
    );
    update_views_toggle_icon();
}

function update_sticky_views(): void {
    update_scrolls_away();
    update_sticky_height();
    update_collapsed_by_scroll();
}

export function update_collapse_on_scroll(): void {
    // Only an expanded views section collapses on scroll. A collapsed
    // one, which still shows its active view, doesn't, and neither does
    // the views section while the left sidebar is filtered. We don't
    // support collapsing VIEWS for spectators.
    const collapse_on_scroll =
        !page_params.is_spectator &&
        user_settings.web_left_sidebar_collapse_views_on_scroll &&
        $("#views-label-container").hasClass("showing-expanded-navigation") &&
        ui_util.get_left_sidebar_search_term() === "";
    $("#left-sidebar-navigation-area").toggleClass("collapse-on-scroll", collapse_on_scroll);
    update_sticky_views();
}

export function force_expand_views(): void {
    if (page_params.is_spectator) {
        // We don't support collapsing VIEWS for spectators, so exit early.
        return;
    }

    const $views_label_container = $("#views-label-container");

    if ($views_label_container.hasClass("showing-condensed-navigation")) {
        expand_views($views_label_container);
    }
    // Save the expanded state even if the views section already looks
    // expanded, as a collapsed one does while the left sidebar is
    // filtered.
    save_state(STATES.EXPANDED);
}

export function force_collapse_views(): void {
    if (page_params.is_spectator) {
        // We don't support collapsing VIEWS for spectators, so exit early.
        return;
    }

    const $views_label_container = $("#views-label-container");

    if ($views_label_container.hasClass("showing-expanded-navigation")) {
        collapse_views($views_label_container);
        save_state(STATES.CONDENSED);
    }
}

function toggle_condensed_navigation_area(): void {
    const $views_label_container = $("#views-label-container");

    if (page_params.is_spectator) {
        // We don't support collapsing VIEWS for spectators, so exit early.
        return;
    }

    if ($views_label_container.hasClass("showing-expanded-navigation")) {
        force_collapse_views();
    } else {
        force_expand_views();
    }
}

export function animate_unread_changes(
    $li: JQuery,
    new_count: number,
    previous_count: number,
): void {
    if (new_count > previous_count) {
        ui_util.do_new_unread_animation($li);
    }
}

export function highlight_inbox_view(): void {
    select_top_left_corner_item(".top_left_inbox");
}

export function highlight_recent_view(): void {
    select_top_left_corner_item(".top_left_recent_view");
}

export function highlight_all_messages_view(): void {
    select_top_left_corner_item(".top_left_all_messages");
}

export function get_view_rows_by_view_name(view: string): JQuery {
    if (view === settings_config.web_home_view_values.all_messages.code) {
        return $(".top_left_all_messages");
    }

    if (view === settings_config.web_home_view_values.recent.code) {
        return $(".top_left_recent_view");
    }

    return $(".top_left_inbox");
}

// Reorder <li> views elements in the DOM based on the current home_view.
// Called twice: on initial page load and when home_view changes.
export function reorder_left_sidebar_navigation_list(home_view: string): void {
    const $left_sidebar = $("#left-sidebar-navigation-list");
    const $left_sidebar_condensed = $("#left-sidebar-navigation-list-condensed");

    // First, re-order the views back to the original default order, to preserve the relative order.
    for (const key of Object.keys(settings_config.web_home_view_values).toReversed()) {
        if (key !== home_view) {
            const $view = get_view_rows_by_view_name(key);
            $view.eq(1).prependTo($left_sidebar);
            $view.eq(0).prependTo($left_sidebar_condensed);
        }
    }

    // Detach the selected home_view and inserts it at the beginning of the navigation list.
    const $selected_home_view = get_view_rows_by_view_name(home_view);
    $selected_home_view.eq(1).prependTo($left_sidebar);
    $selected_home_view.eq(0).prependTo($left_sidebar_condensed);
}

export function handle_home_view_changed(new_home_view: string): void {
    const $current_home_view = $(".selected-home-view");
    const $new_home_view = get_view_rows_by_view_name(new_home_view);
    const res = unread.get_counts();

    // Remove class from current home view
    $current_home_view.removeClass("selected-home-view");

    // Add the class to the matching home view
    $new_home_view.addClass("selected-home-view");

    reorder_left_sidebar_navigation_list(new_home_view);
    update_dom_with_unread_counts(res, true);
}

export function get_built_in_primary_condensed_views(): navigation_views.BuiltInViewMetadata[] {
    function score(view: navigation_views.BuiltInViewMetadata): number {
        if (view.prioritize_in_condensed_view) {
            return 1;
        }
        return 0;
    }
    // Get the top 5 prioritized views.
    return navigation_views
        .get_built_in_views()
        .toSorted((view1, view2) => score(view2) - score(view1))
        .slice(0, 5);
    // TODO: Think about filtering out scheduled message and reminders views with UI to support less than 5 views.
}

export function get_built_in_popover_condensed_views(): navigation_views.BuiltInViewMetadata[] {
    const visible_condensed_views = get_built_in_primary_condensed_views();
    const all_views = navigation_views.get_built_in_views();
    return all_views.filter((view) => {
        if (view.fragment === "scheduled") {
            const scheduled_message_count = scheduled_messages.get_count();
            if (scheduled_message_count === 0) {
                return false;
            }
            view.unread_count = scheduled_message_count;
            return true;
        }
        if (view.fragment === "reminders") {
            const reminders_count = message_reminder.get_count();
            if (reminders_count === 0) {
                return false;
            }
            view.unread_count = reminders_count;
            return true;
        }
        if (view.fragment === "drafts") {
            view.unread_count = drafts.draft_model.getDraftCount();
        }
        // Remove views that are already visible.
        return visible_condensed_views.every(
            (visible_view) => visible_view.fragment !== view.fragment,
        );
    });
}

export function get_built_in_views(): navigation_views.BuiltInViewMetadata[] {
    return navigation_views.get_built_in_views();
}

export function initialize(): void {
    update_reminders_row();
    update_scheduled_messages_row();
    restore_views_state();

    update_collapse_on_scroll();

    const resize_observer = new ResizeObserver(update_sticky_views);
    for (const selector of [
        "#left_sidebar_scroll_container",
        "#left-sidebar-navigation-area",
        "#views-label-container",
        "#left-sidebar-navigation-list",
    ]) {
        resize_observer.observe(util.the($(selector)));
    }

    scroll_util.get_left_sidebar_scroll_container().on("scroll", update_collapsed_by_scroll);

    $("body").on(
        "click",
        "#toggle-top-left-navigation-area-icon, #views-label-container .left-sidebar-title",
        (e) => {
            e.stopPropagation();
            const $scroll_container = scroll_util.get_left_sidebar_scroll_container();
            // Like the direct messages header, the views header scrolls
            // an expanded views list that's partly or entirely out of
            // view back into view, rather than collapsing it.
            if (collapses_on_scroll() && $scroll_container.scrollTop() !== 0) {
                $scroll_container.scrollTop(0);
                return;
            }
            const was_collapsed = $("#views-label-container").hasClass(
                "showing-condensed-navigation",
            );
            toggle_condensed_navigation_area();
            // A views list expanded when scrolled down would be out of
            // view at the top of the scroll container.
            if (was_collapsed && !views_section_stays_at_top()) {
                $scroll_container.scrollTop(0);
            }
        },
    );
}
