import {$} from "jquery";
import assert from "minimalistic-assert";
import type * as tippy from "tippy.js";

import render_left_sidebar_all_messages_popover from "../templates/popovers/left_sidebar/left_sidebar_all_messages_popover.hbs";
import render_left_sidebar_drafts_popover from "../templates/popovers/left_sidebar/left_sidebar_drafts_popover.hbs";
import render_left_sidebar_inbox_popover from "../templates/popovers/left_sidebar/left_sidebar_inbox_popover.hbs";
import render_left_sidebar_recent_view_popover from "../templates/popovers/left_sidebar/left_sidebar_recent_view_popover.hbs";
import render_left_sidebar_starred_messages_popover from "../templates/popovers/left_sidebar/left_sidebar_starred_messages_popover.hbs";
import render_left_sidebar_views_popover from "../templates/popovers/left_sidebar/left_sidebar_views_popover.hbs";

import * as channel from "./channel.ts";
import * as drafts from "./drafts.ts";
import * as left_sidebar_navigation_area from "./left_sidebar_navigation_area.ts";
import * as popover_menus from "./popover_menus.ts";
import * as popovers from "./popovers.ts";
import * as scroll_util from "./scroll_util.ts";
import * as settings_config from "./settings_config.ts";
import * as starred_messages from "./starred_messages.ts";
import * as starred_messages_ui from "./starred_messages_ui.ts";
import * as ui_util from "./ui_util.ts";
import * as unread from "./unread.ts";
import * as unread_ops from "./unread_ops.ts";
import {user_settings} from "./user_settings.ts";
import * as util from "./util.ts";

function common_click_handlers(): void {
    $("body").on("click", ".set-home-view", (e) => {
        e.preventDefault();

        const web_home_view = $(e.currentTarget).attr("data-view-code");
        const data = {web_home_view};
        void channel.patch({
            url: "/json/settings",
            data,
        });

        popovers.hide_all();
    });
}
// This callback is called from the popovers on all home views
function register_mark_all_read_handler(
    event: JQuery.ClickEvent<
        tippy.PopperElement,
        {
            instance: tippy.Instance;
        }
    >,
): void {
    const {instance} = event.data;
    unread_ops.confirm_mark_messages_as_read();
    popover_menus.hide_current_popover_if_visible(instance);
}

function register_toggle_unread_message_count(
    event: JQuery.ClickEvent<
        tippy.PopperElement,
        {
            instance: tippy.Instance;
        }
    >,
): void {
    const unread_message_count = user_settings.web_left_sidebar_unreads_count_summary;
    const {instance} = event.data;
    const data = {
        web_left_sidebar_unreads_count_summary: JSON.stringify(!unread_message_count),
    };
    void channel.patch({
        url: "/json/settings",
        data,
    });
    popover_menus.hide_current_popover_if_visible(instance);
}

function register_toggle_views_collapse_policy(
    event: JQuery.ClickEvent<
        tippy.PopperElement,
        {
            instance: tippy.Instance;
        }
    >,
): void {
    const {on_scroll, never} = settings_config.web_left_sidebar_views_collapse_policy_values;
    const {instance} = event.data;
    const collapse_on_scroll = left_sidebar_navigation_area.collapse_on_scroll_setting_enabled();
    const views_looked_collapsed = !left_sidebar_navigation_area.views_header_looks_expanded();
    void channel.patch({
        url: "/json/settings",
        data: {
            web_left_sidebar_views_collapse_policy: collapse_on_scroll
                ? never.code
                : on_scroll.code,
        },
        success() {
            if (collapse_on_scroll) {
                // Expand a collapsed views section, so that choosing to
                // always keep it expanded has a visible effect. If its
                // header looked collapsed, also scroll to the top, so
                // that the views section is in view even on a short
                // screen, where it scrolls away.
                left_sidebar_navigation_area.force_expand_views();
                if (views_looked_collapsed) {
                    scroll_util.get_left_sidebar_scroll_container().scrollTop(0);
                }
            }
        },
    });
    popover_menus.hide_current_popover_if_visible(instance);
}

export function initialize(): void {
    // Starred messages popover
    popover_menus.register_popover_menu(
        ".starred-messages-sidebar-menu-icon",
        {
            ...popover_menus.left_sidebar_tippy_options,
            onMount(instance) {
                const $popper = $(instance.popper);
                popover_menus.popover_instances.starred_messages = instance;
                assert(instance.reference instanceof HTMLElement);
                ui_util.show_left_sidebar_menu_icon(instance.reference);

                $popper.one("click", "#unstar_all_messages", () => {
                    starred_messages_ui.confirm_unstar_all_messages();
                    popover_menus.hide_current_popover_if_visible(instance);
                });
                $popper.one("click", "#toggle_display_starred_msg_count", () => {
                    const starred_msg_counts = user_settings.starred_message_counts;
                    const data = {
                        starred_message_counts: JSON.stringify(!starred_msg_counts),
                    };
                    void channel.patch({
                        url: "/json/settings",
                        data,
                    });
                    popover_menus.hide_current_popover_if_visible(instance);
                });
                popover_menus.focus_popover(instance);
            },
            onShow(instance) {
                popovers.hide_all();
                const show_unstar_all_button = starred_messages.get_count() > 0;

                instance.setContent(
                    ui_util.parse_html(
                        render_left_sidebar_starred_messages_popover({
                            show_unstar_all_button,
                            starred_message_counts: user_settings.starred_message_counts,
                        }),
                    ),
                );
            },
            onHidden(instance) {
                instance.destroy();
                popover_menus.popover_instances.starred_messages = null;
                ui_util.hide_left_sidebar_menu_icon();
            },
        },
        {
            also_trigger_on_enter: true,
            get_focus_return_element: (reference) =>
                util.the($(reference).siblings(".left-sidebar-navigation-label-container")),
        },
    );

    // Drafts popover
    popover_menus.register_popover_menu(
        ".drafts-sidebar-menu-icon",
        {
            ...popover_menus.left_sidebar_tippy_options,
            onMount(instance) {
                const $popper = $(instance.popper);
                $popper.addClass("drafts-popover");
                popover_menus.popover_instances.drafts = instance;
                assert(instance.reference instanceof HTMLElement);
                ui_util.show_left_sidebar_menu_icon(instance.reference);

                $popper.one("click", "#delete_all_drafts_sidebar", () => {
                    drafts.confirm_delete_all_drafts();
                    popover_menus.hide_current_popover_if_visible(instance);
                });
                popover_menus.focus_popover(instance);
            },
            onShow(instance) {
                popovers.hide_all();

                if (drafts.draft_model.getDraftCount() === 0) {
                    return false;
                }

                instance.setContent(ui_util.parse_html(render_left_sidebar_drafts_popover({})));
                return undefined;
            },
            onHidden(instance) {
                instance.destroy();
                popover_menus.popover_instances.drafts = null;
                ui_util.hide_left_sidebar_menu_icon();
            },
        },
        {
            also_trigger_on_enter: true,
            get_focus_return_element: (reference) =>
                util.the($(reference).siblings(".left-sidebar-navigation-label-container")),
        },
    );

    // Inbox popover
    popover_menus.register_popover_menu(
        ".inbox-sidebar-menu-icon",
        {
            ...popover_menus.left_sidebar_tippy_options,
            onMount(instance) {
                const $popper = $(instance.popper);
                popover_menus.popover_instances.left_sidebar_inbox_popover = instance;
                assert(instance.reference instanceof HTMLElement);
                ui_util.show_left_sidebar_menu_icon(instance.reference);

                $popper.one(
                    "click",
                    ".mark_all_messages_as_read",
                    {instance},
                    register_mark_all_read_handler,
                );

                $popper.one(
                    "click",
                    ".toggle_display_unread_message_count",
                    {instance},
                    register_toggle_unread_message_count,
                );
                popover_menus.focus_popover(instance);
            },
            onShow(instance) {
                popovers.hide_all();
                const view_code = settings_config.web_home_view_values.inbox.code;
                const counts = unread.get_counts();
                const unread_messages_present =
                    counts.home_unread_messages + counts.muted_topic_unread_messages_count > 0;
                instance.setContent(
                    ui_util.parse_html(
                        render_left_sidebar_inbox_popover({
                            is_home_view: user_settings.web_home_view === view_code,
                            view_code,
                            show_unread_count: user_settings.web_left_sidebar_unreads_count_summary,
                            unread_messages_present,
                        }),
                    ),
                );
            },
            onHidden(instance) {
                instance.destroy();
                popover_menus.popover_instances.left_sidebar_inbox_popover = null;
                ui_util.hide_left_sidebar_menu_icon();
            },
        },
        {
            also_trigger_on_enter: true,
            get_focus_return_element: (reference) =>
                util.the($(reference).siblings(".left-sidebar-navigation-label-container")),
        },
    );

    // Combined feed popover
    popover_menus.register_popover_menu(
        ".all-messages-sidebar-menu-icon",
        {
            ...popover_menus.left_sidebar_tippy_options,
            onMount(instance) {
                const $popper = $(instance.popper);
                $popper.one(
                    "click",
                    ".mark_all_messages_as_read",
                    {instance},
                    register_mark_all_read_handler,
                );

                $popper.one(
                    "click",
                    ".toggle_display_unread_message_count",
                    {instance},
                    register_toggle_unread_message_count,
                );
                popover_menus.focus_popover(instance);
            },
            onShow(instance) {
                popover_menus.popover_instances.left_sidebar_all_messages_popover = instance;
                assert(instance.reference instanceof HTMLElement);
                ui_util.show_left_sidebar_menu_icon(instance.reference);
                popovers.hide_all();
                const view_code = settings_config.web_home_view_values.all_messages.code;
                const counts = unread.get_counts();
                const unread_messages_present =
                    counts.home_unread_messages + counts.muted_topic_unread_messages_count > 0;

                instance.setContent(
                    ui_util.parse_html(
                        render_left_sidebar_all_messages_popover({
                            is_home_view: user_settings.web_home_view === view_code,
                            view_code,
                            show_unread_count: user_settings.web_left_sidebar_unreads_count_summary,
                            unread_messages_present,
                        }),
                    ),
                );
            },
            onHidden(instance) {
                instance.destroy();
                popover_menus.popover_instances.left_sidebar_all_messages_popover = null;
                ui_util.hide_left_sidebar_menu_icon();
            },
        },
        {
            also_trigger_on_enter: true,
            get_focus_return_element: (reference) =>
                util.the($(reference).siblings(".left-sidebar-navigation-label-container")),
        },
    );

    // Recent view popover
    popover_menus.register_popover_menu(
        ".recent-view-sidebar-menu-icon",
        {
            ...popover_menus.left_sidebar_tippy_options,
            onMount(instance) {
                const $popper = $(instance.popper);
                $popper.one(
                    "click",
                    ".mark_all_messages_as_read",
                    {instance},
                    register_mark_all_read_handler,
                );

                $popper.one(
                    "click",
                    ".toggle_display_unread_message_count",
                    {instance},
                    register_toggle_unread_message_count,
                );
                popover_menus.focus_popover(instance);
            },
            onShow(instance) {
                popover_menus.popover_instances.left_sidebar_recent_view_popover = instance;
                assert(instance.reference instanceof HTMLElement);
                ui_util.show_left_sidebar_menu_icon(instance.reference);
                popovers.hide_all();
                const view_code = settings_config.web_home_view_values.recent.code;
                const counts = unread.get_counts();
                const unread_messages_present =
                    counts.home_unread_messages + counts.muted_topic_unread_messages_count > 0;
                instance.setContent(
                    ui_util.parse_html(
                        render_left_sidebar_recent_view_popover({
                            is_home_view: user_settings.web_home_view === view_code,
                            view_code,
                            show_unread_count: user_settings.web_left_sidebar_unreads_count_summary,
                            unread_messages_present,
                        }),
                    ),
                );
            },
            onHidden(instance) {
                instance.destroy();
                popover_menus.popover_instances.left_sidebar_recent_view_popover = null;
                ui_util.hide_left_sidebar_menu_icon();
            },
        },
        {
            also_trigger_on_enter: true,
            get_focus_return_element: (reference) =>
                util.the($(reference).siblings(".left-sidebar-navigation-label-container")),
        },
    );

    popover_menus.register_popover_menu(
        ".left-sidebar-navigation-menu-icon",
        {
            ...popover_menus.left_sidebar_tippy_options,
            onMount(instance) {
                popover_menus.popover_instances.top_left_sidebar = instance;
                const $popper = $(instance.popper);

                $popper.one(
                    "click",
                    ".mark_all_messages_as_read",
                    {instance},
                    register_mark_all_read_handler,
                );

                $popper.one(
                    "click",
                    ".toggle_display_unread_message_count",
                    {instance},
                    register_toggle_unread_message_count,
                );

                $popper.one(
                    "click",
                    ".toggle_views_collapse_policy",
                    {instance},
                    register_toggle_views_collapse_policy,
                );
                popover_menus.focus_popover(instance);
            },
            onShow(instance) {
                const built_in_popover_condensed_views =
                    left_sidebar_navigation_area.get_built_in_popover_condensed_views();
                const unread_count = unread.get_counts();
                const unread_messages_present = unread_count.home_unread_messages > 0;
                const show_unread_count = user_settings.web_left_sidebar_unreads_count_summary;
                const is_home_view_active =
                    window.location.hash === "#" + user_settings.web_home_view;

                popovers.hide_all();
                instance.setContent(
                    ui_util.parse_html(
                        render_left_sidebar_views_popover({
                            views: built_in_popover_condensed_views,
                            show_condensed_views:
                                left_sidebar_navigation_area.views_menu_shows_condensed_views(),
                            show_home_view_options:
                                left_sidebar_navigation_area.views_menu_shows_home_view_options(
                                    is_home_view_active,
                                ),
                            unread_messages_present,
                            show_unread_count,
                            collapse_on_scroll_setting_enabled:
                                left_sidebar_navigation_area.collapse_on_scroll_setting_enabled(),
                        }),
                    ),
                );
            },
            onHidden(instance) {
                instance.destroy();
                popover_menus.popover_instances.top_left_sidebar = null;
            },
        },
        {
            also_trigger_on_enter: true,
            get_focus_return_element(reference) {
                // Like other section headers' menu icons, this one is
                // hidden once its menu closes, unless the views header
                // shows the condensed views.
                if (left_sidebar_navigation_area.views_header_looks_expanded()) {
                    return util.the($("#toggle-top-left-navigation-area-icon"));
                }
                return reference;
            },
        },
    );

    common_click_handlers();
}
