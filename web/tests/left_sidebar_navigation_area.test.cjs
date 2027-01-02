"use strict";

const assert = require("node:assert/strict");

const {mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");
const {page_params} = require("./lib/zpage_params.cjs");

const scroll_util = mock_esm("../src/scroll_util");

const {Filter} = zrequire("../src/filter");
const left_sidebar_navigation_area = zrequire("left_sidebar_navigation_area");
const scheduled_messages = zrequire("scheduled_messages");
const message_reminder = zrequire("message_reminder");
const ui_util = zrequire("ui_util");
const {initialize_user_settings} = zrequire("user_settings");

const user_settings = {};
initialize_user_settings({user_settings});

run_test("narrowing", ({override_rewire}) => {
    override_rewire(
        left_sidebar_navigation_area,
        "select_top_left_corner_item",
        (narrow_to_activate) => {
            const targets = [
                ".top_left_mentions",
                ".top_left_starred_messages",
                ".top_left_all_messages",
                ".top_left_recent_view",
                ".top_left_inbox",
            ];
            for (const target of targets) {
                $(target).removeClass("top-left-active-filter");
            }
            if (narrow_to_activate !== "") {
                $(narrow_to_activate).addClass("top-left-active-filter");
            }
        },
    );

    let filter = new Filter([{operator: "is", operand: "mentioned"}]);

    // activating narrow

    left_sidebar_navigation_area.handle_narrow_activated(filter);
    assert.ok($(".top_left_mentions").hasClass("top-left-active-filter"));

    filter = new Filter([{operator: "is", operand: "starred"}]);
    left_sidebar_navigation_area.handle_narrow_activated(filter);
    assert.ok($(".top_left_starred_messages").hasClass("top-left-active-filter"));

    filter = new Filter([{operator: "in", operand: "home"}]);
    left_sidebar_navigation_area.handle_narrow_activated(filter);
    assert.ok($(".top_left_all_messages").hasClass("top-left-active-filter"));

    // deactivating narrow

    left_sidebar_navigation_area.handle_narrow_activated(new Filter([]));

    assert.ok(!$(".top_left_all_messages").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_mentions").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_starred_messages").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_recent_view").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_inbox").hasClass("top-left-active-filter"));

    left_sidebar_navigation_area.highlight_recent_view();
    assert.ok(!$(".top_left_all_messages").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_mentions").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_starred_messages").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_inbox").hasClass("top-left-active-filter"));
    assert.ok($(".top_left_recent_view").hasClass("top-left-active-filter"));

    left_sidebar_navigation_area.handle_narrow_activated(new Filter([]));
    left_sidebar_navigation_area.highlight_inbox_view();
    assert.ok(!$(".top_left_all_messages").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_mentions").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_starred_messages").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_recent_view").hasClass("top-left-active-filter"));
    assert.ok($(".top_left_inbox").hasClass("top-left-active-filter"));

    left_sidebar_navigation_area.highlight_all_messages_view();
    assert.ok(!$(".top_left_mentions").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_starred_messages").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_recent_view").hasClass("top-left-active-filter"));
    assert.ok(!$(".top_left_inbox").hasClass("top-left-active-filter"));
    assert.ok($(".top_left_all_messages").hasClass("top-left-active-filter"));
});

run_test("update_count_in_dom", () => {
    function make_elem($elem, count_selector) {
        const $count = $(count_selector);
        $elem.set_find_results(".unread_count", $count);
        $count.set_parent($elem);

        return $elem;
    }

    const counts = {
        mentioned_message_count: 222,
        home_unread_messages: 333,
        stream_unread_messages: 666,
        stream_count: new Map(),
    };
    message_reminder.set_reminders_by_id_for_testing(new Map([[1, {id: 1}]]));
    scheduled_messages.set_scheduled_messages_by_id_for_testing(
        new Map([
            [1, {id: 1}],
            [2, {id: 2}],
        ]),
    );

    $(".selected-home-view").set_find_results(".sidebar-menu-icon", $("<menu-icon>"));

    make_elem($(".top_left_mentions"), "<mentioned-count>");

    make_elem($(".top_left_inbox"), "<home-count>");

    make_elem($(".selected-home-view"), "<home-count>");

    make_elem($(".top_left_condensed_unread_marker"), "<condensed-unread-count>");

    make_elem($(".top_left_starred_messages"), "<starred-count>");

    make_elem($(".top_left_scheduled_messages"), "<scheduled-count>");

    make_elem($(".top_left_reminders"), "<reminders-count>");

    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, false);
    left_sidebar_navigation_area.update_starred_count(444, false);
    left_sidebar_navigation_area.update_scheduled_messages_row();
    left_sidebar_navigation_area.update_reminders_row();

    assert.equal($("<mentioned-count>").text(), "222");
    assert.equal($("<home-count>").text(), "333");
    assert.equal($("<condensed-unread-count>").text(), "333");
    assert.equal($("<starred-count>").text(), "444");
    assert.equal($("<scheduled-count>").text(), "2");
    assert.equal($("<reminders-count>").text(), "1");
    assert.ok(!$(".top_left_scheduled_messages").hasClass("hidden-by-filters"));
    assert.ok(!$(".top_left_reminders").hasClass("hidden-by-filters"));

    counts.mentioned_message_count = 0;
    message_reminder.set_reminders_by_id_for_testing(new Map());
    scheduled_messages.set_scheduled_messages_by_id_for_testing(new Map());

    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, false);
    // Starred count is hidden.
    left_sidebar_navigation_area.update_starred_count(444, true);
    left_sidebar_navigation_area.update_scheduled_messages_row();
    left_sidebar_navigation_area.update_reminders_row();

    assert.ok(!$("<mentioned-count>").visible());
    assert.equal($("<mentioned-count>").text(), "");
    assert.equal($("<starred-count>").text(), "444");
    assert.ok($(".top_left_starred_messages").hasClass("hide_starred_message_count"));
    assert.ok($(".top_left_scheduled_messages").hasClass("hidden-by-filters"));
    assert.ok($(".top_left_reminders").hasClass("hidden-by-filters"));
});

function capture_timeouts() {
    // Each callback doubles as its own timer ID, so that
    // clearTimeout can remove it from the pending list.
    const timeouts = [];
    set_global("setTimeout", (f, delay) => {
        assert.equal(delay, 2000);
        timeouts.push(f);
        return f;
    });
    set_global("clearTimeout", (f) => {
        const index = timeouts.indexOf(f);
        if (index !== -1) {
            timeouts.splice(index, 1);
        }
    });
    return timeouts;
}

function start_new_mention_highlight() {
    for (const selector of [
        ".top_left_mentions",
        ".selected-home-view",
        ".top_left_condensed_unread_marker",
    ]) {
        $(selector).set_find_results(".unread_count", $.create(`${selector} .unread_count`));
    }
    const counts = {
        mentioned_message_count: 0,
        home_unread_messages: 0,
    };
    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, true);

    counts.mentioned_message_count = 1;
    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, false);
    assert.ok($(".top_left_mentions").hasClass("new-unread"));
    assert.ok($(".top_left_mentions").hasClass("new-unread-highlight"));
    return counts;
}

run_test("new mention highlight ends after pulse", () => {
    const timeouts = capture_timeouts();
    start_new_mention_highlight();
    const $mentions_li = $(".top_left_mentions");

    $mentions_li.get_on_handler("animationend.new_unread animationcancel.new_unread")();
    assert.ok(!$mentions_li.hasClass("new-unread"));
    assert.ok($mentions_li.hasClass("new-unread-highlight"));
    assert.equal(timeouts.length, 1);
    timeouts[0]();
    assert.ok(!$mentions_li.hasClass("new-unread-highlight"));
});

run_test("new mention highlight ends when mention is read", () => {
    const timeouts = capture_timeouts();
    const counts = start_new_mention_highlight();
    const $mentions_li = $(".top_left_mentions");

    // Other unread count changes leave the highlight alone.
    counts.home_unread_messages = 5;
    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, false);
    assert.ok($mentions_li.hasClass("new-unread"));
    assert.equal(timeouts.length, 0);

    // Reading the mention hides the count. That cancels a running
    // pulse animation, but if the count wasn't rendered (e.g., the
    // left sidebar was hidden), the pulse never ran, and no
    // animation event will arrive.
    counts.mentioned_message_count = 0;
    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, false);
    assert.ok(!$mentions_li.hasClass("new-unread"));
    assert.ok($mentions_li.hasClass("new-unread-highlight"));
    assert.equal(timeouts.length, 1);

    // The animationcancel from a running pulse changes nothing more.
    $mentions_li.get_on_handler("animationend.new_unread animationcancel.new_unread")();
    assert.equal(timeouts.length, 1);
    timeouts[0]();
    assert.ok(!$mentions_li.hasClass("new-unread-highlight"));
});

run_test("second mention during pulse", () => {
    const timeouts = capture_timeouts();
    const counts = start_new_mention_highlight();
    const $mentions_li = $(".top_left_mentions");

    // zjquery fails on a second handler for the same events, so this
    // checks that the new mention replaces the animation handler
    // rather than adding another one.
    counts.mentioned_message_count = 2;
    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, false);

    $mentions_li.get_on_handler("animationend.new_unread animationcancel.new_unread")();
    assert.ok(!$mentions_li.hasClass("new-unread"));
    assert.equal(timeouts.length, 1);
});

run_test("second mention soon after pulse", () => {
    const timeouts = capture_timeouts();
    const counts = start_new_mention_highlight();
    const $mentions_li = $(".top_left_mentions");
    $mentions_li.get_on_handler("animationend.new_unread animationcancel.new_unread")();
    assert.equal(timeouts.length, 1);

    // Another row's new highlight leaves this row's removal pending.
    ui_util.do_new_unread_animation($("#direct-messages-section-header"));
    assert.equal(timeouts.length, 1);

    // The new mention's highlight needs .new-unread-highlight for its
    // own fade-out, so the earlier highlight's removal of it is
    // cancelled.
    counts.mentioned_message_count = 2;
    left_sidebar_navigation_area.update_dom_with_unread_counts(counts, false);
    assert.equal(timeouts.length, 0);
    assert.ok($mentions_li.hasClass("new-unread-highlight"));

    $mentions_li.get_on_handler("animationend.new_unread animationcancel.new_unread")();
    assert.equal(timeouts.length, 1);
    timeouts[0]();
    assert.ok(!$mentions_li.hasClass("new-unread-highlight"));
});

function initialize_views_section({override, override_rewire, collapse_on_scroll}) {
    window.localStorage.clear();
    const views = {
        scroll_top: 0,
        list_height: 201.125,
        scroll_container_height: 600,
        search_term: "",
        observed_elements: [],
    };
    let scroll_handler;
    const $scroll_container = {
        on(event_name, handler) {
            assert.equal(event_name, "scroll");
            scroll_handler = handler;
        },
        scrollTop(value) {
            if (value === undefined) {
                return views.scroll_top;
            }
            views.scroll_top = value;
            scroll_handler();
            return this;
        },
    };
    override(scroll_util, "get_left_sidebar_scroll_container", () => $scroll_container);
    override_rewire(ui_util, "get_left_sidebar_search_term", () => views.search_term, {
        unused: false,
    });
    set_global(
        "ResizeObserver",
        class ResizeObserver {
            constructor(callback) {
                views.resize_callback = callback;
            }
            observe(element) {
                views.observed_elements.push(element);
            }
        },
    );

    views.$area = $("#left-sidebar-navigation-area");
    views.$header = $("#views-label-container");
    views.$icon = $("#toggle-top-left-navigation-area-icon");
    views.$area[0].getBoundingClientRect = () => ({height: 229.125});
    views.$header[0].getBoundingClientRect = () => ({height: 28});
    $("#left-sidebar-navigation-list")[0].getBoundingClientRect = () => ({
        height: views.list_height,
    });
    $("#left_sidebar_scroll_container")[0].getBoundingClientRect = () => ({
        height: views.scroll_container_height,
    });
    views.$header.addClass("showing-expanded-navigation");
    views.scroll_to = (scroll_top) => $scroll_container.scrollTop(scroll_top);
    views.sticky_height = () =>
        $("#left_sidebar_scroll_container")[0].style.getPropertyValue(
            "--left-sidebar-sticky-views-height",
        );
    views.looks_collapsed = () => {
        const collapsed_by_scroll = views.$header.hasClass("collapsed-by-scroll");
        assert.equal(views.$icon.hasClass("rotate-icon-right"), collapsed_by_scroll);
        assert.equal(views.$icon.hasClass("rotate-icon-down"), !collapsed_by_scroll);
        assert.equal(
            left_sidebar_navigation_area.views_header_looks_expanded(),
            !collapsed_by_scroll,
        );
        return collapsed_by_scroll;
    };

    $(".top_left_scheduled_messages").set_find_results(".unread_count", $("<scheduled-count>"));
    $(".top_left_reminders").set_find_results(".unread_count", $("<reminders-count>"));
    override(user_settings, "web_left_sidebar_collapse_views_on_scroll", collapse_on_scroll);
    left_sidebar_navigation_area.initialize();
    const click_handler = $("body").get_on_handler(
        "click",
        "#toggle-top-left-navigation-area-icon, #views-label-container .left-sidebar-title",
    );
    views.click_header = () => click_handler({stopPropagation() {}});
    return views;
}

run_test("views header stays at the top when scrolled down", ({override, override_rewire}) => {
    const views = initialize_views_section({override, override_rewire, collapse_on_scroll: true});
    assert.ok(views.$area.hasClass("collapse-on-scroll"));
    assert.equal(left_sidebar_navigation_area.get_sticky_height(), 28);
    assert.equal(views.sticky_height(), "28px");
    assert.equal(left_sidebar_navigation_area.get_views_collapse_scroll_top(), 201);
    assert.ok(!views.looks_collapsed());
    assert.deepEqual(views.observed_elements, [
        $("#left_sidebar_scroll_container")[0],
        views.$area[0],
        views.$header[0],
        $("#left-sidebar-navigation-list")[0],
    ]);

    // Only the header is in the sticky views.
    const $header_row = $.create("header-row");
    $header_row.set_closest_results("#views-label-container", views.$header);
    assert.ok(left_sidebar_navigation_area.is_in_sticky_views($header_row));
    const $list_row = $.create("list-row");
    $list_row.set_closest_results("#views-label-container", []);
    assert.ok(!left_sidebar_navigation_area.is_in_sticky_views($list_row));

    // The header looks collapsed only once the views list is
    // entirely scrolled out of view under it.
    views.scroll_to(199);
    assert.ok(!views.looks_collapsed());
    assert.equal(left_sidebar_navigation_area.get_scroll_distance_past_views(), -2);
    views.scroll_to(201);
    assert.ok(views.looks_collapsed());
    assert.equal(left_sidebar_navigation_area.get_scroll_distance_past_views(), 0);
    views.scroll_to(203);
    assert.ok(views.looks_collapsed());
    assert.equal(left_sidebar_navigation_area.get_scroll_distance_past_views(), 2);

    // At a device pixel ratio of 1.1 or 1.5, scrolling to 201px ends up
    // here.
    for (const scroll_top of [200.909, 201.333]) {
        views.scroll_to(scroll_top);
        assert.ok(views.looks_collapsed());
        assert.equal(left_sidebar_navigation_area.get_scroll_distance_past_views(), 0);
    }

    // A taller views list, say with a new scheduled messages row,
    // isn't entirely out of view anymore.
    views.list_height = 229.125;
    views.resize_callback();
    assert.ok(!views.looks_collapsed());
    views.list_height = 201.125;
    views.resize_callback();
    assert.ok(views.looks_collapsed());

    // A hidden left sidebar's views list has no height to scroll
    // out of view.
    views.scroll_to(0);
    views.list_height = 0;
    views.resize_callback();
    assert.ok(!views.looks_collapsed());

    // Sticky headers below the views header follow its height.
    views.$header[0].getBoundingClientRect = () => ({height: 32});
    views.resize_callback();
    assert.equal(views.sticky_height(), "32px");
});

run_test("views header click when scrolled down", ({override, override_rewire}) => {
    const views = initialize_views_section({override, override_rewire, collapse_on_scroll: true});

    // Clicking the header scrolls the views list back into view.
    views.scroll_to(201);
    views.click_header();
    assert.equal(views.scroll_top, 0);
    assert.ok(!views.looks_collapsed());
    assert.ok(views.$header.hasClass("showing-expanded-navigation"));

    // Partly scrolled out of view, the views list is also scrolled
    // back into view.
    views.scroll_to(100);
    views.click_header();
    assert.equal(views.scroll_top, 0);
    assert.ok(views.$header.hasClass("showing-expanded-navigation"));

    // At the top of the left sidebar, clicking the header collapses
    // the views section as usual.
    views.click_header();
    assert.ok(views.$header.hasClass("showing-condensed-navigation"));
});

run_test("collapsed views section stays at the top", ({override, override_rewire}) => {
    const views = initialize_views_section({override, override_rewire, collapse_on_scroll: true});
    views.click_header();
    assert.ok(views.$header.hasClass("showing-condensed-navigation"));
    assert.ok(!views.$area.hasClass("collapse-on-scroll"));
    assert.equal(left_sidebar_navigation_area.get_sticky_height(), 229.125);
    assert.equal(views.sticky_height(), "229.125px");
    assert.equal(left_sidebar_navigation_area.get_views_collapse_scroll_top(), 0);
    views.scroll_to(300);
    assert.ok(!views.$header.hasClass("collapsed-by-scroll"));
    assert.ok(views.$icon.hasClass("rotate-icon-right"));
    assert.ok(!left_sidebar_navigation_area.views_header_looks_expanded());

    // All of the views section is in the sticky views.
    const $list_row = $.create("list-row");
    $list_row.set_closest_results("#left-sidebar-navigation-area", views.$area);
    assert.ok(left_sidebar_navigation_area.is_in_sticky_views($list_row));

    // Expanding the views section when scrolled down scrolls it into view.
    views.click_header();
    assert.ok(views.$header.hasClass("showing-expanded-navigation"));
    assert.ok(views.$area.hasClass("collapse-on-scroll"));
    assert.equal(views.scroll_top, 0);
    assert.ok(!views.looks_collapsed());
});

run_test("views menu offers what's out of view", ({override, override_rewire}) => {
    const views = initialize_views_section({override, override_rewire, collapse_on_scroll: true});

    // At the top, all of the views section is in view.
    assert.ok(!left_sidebar_navigation_area.views_menu_shows_condensed_views());
    assert.ok(!left_sidebar_navigation_area.views_menu_shows_home_view_options(false));

    // Scrolled down, the home view's row is out of view.
    views.scroll_to(201);
    assert.ok(left_sidebar_navigation_area.views_menu_shows_condensed_views());
    assert.ok(left_sidebar_navigation_area.views_menu_shows_home_view_options(true));

    // A collapsed views section still shows the active view's row.
    views.scroll_to(0);
    views.click_header();
    assert.ok(left_sidebar_navigation_area.views_menu_shows_condensed_views());
    assert.ok(!left_sidebar_navigation_area.views_menu_shows_home_view_options(true));
    assert.ok(left_sidebar_navigation_area.views_menu_shows_home_view_options(false));
});

run_test("collapsing a section scrolls back into the views list", ({override, override_rewire}) => {
    const views = initialize_views_section({override, override_rewire, collapse_on_scroll: true});

    // Collapsing a section made the left sidebar too short to stay
    // scrolled past the views list.
    views.scroll_to(250);
    views.scroll_top = 150;
    left_sidebar_navigation_area.scroll_to_top_if_scrolled_back_into_views(250);
    assert.equal(views.scroll_top, 0);
    assert.ok(!views.looks_collapsed());

    // Scrolled back, but not into the views list.
    views.scroll_to(400);
    views.scroll_top = 201;
    left_sidebar_navigation_area.scroll_to_top_if_scrolled_back_into_views(400);
    assert.equal(views.scroll_top, 201);

    // Not scrolled back.
    views.scroll_to(100);
    left_sidebar_navigation_area.scroll_to_top_if_scrolled_back_into_views(100);
    assert.equal(views.scroll_top, 100);
});

run_test("views section that never collapses on scroll", ({override, override_rewire}) => {
    const views = initialize_views_section({override, override_rewire, collapse_on_scroll: true});
    views.scroll_to(300);
    assert.ok(views.looks_collapsed());

    // Switching to never collapsing makes all of the views section sticky.
    override(user_settings, "web_left_sidebar_collapse_views_on_scroll", false);
    left_sidebar_navigation_area.update_collapse_on_scroll();
    assert.ok(!views.$area.hasClass("collapse-on-scroll"));
    assert.equal(left_sidebar_navigation_area.get_sticky_height(), 229.125);
    assert.equal(views.sticky_height(), "229.125px");
    assert.equal(left_sidebar_navigation_area.get_views_collapse_scroll_top(), 0);
    assert.ok(!views.looks_collapsed());

    // Clicking the header collapses and expands the views section
    // without scrolling.
    views.click_header();
    assert.ok(views.$header.hasClass("showing-condensed-navigation"));
    views.click_header();
    assert.ok(views.$header.hasClass("showing-expanded-navigation"));
    assert.equal(views.scroll_top, 300);
});

run_test("views section stays at the top while filtering", ({override, override_rewire}) => {
    const views = initialize_views_section({override, override_rewire, collapse_on_scroll: true});

    // The views matching the left sidebar's filter stay in view.
    views.search_term = "in";
    left_sidebar_navigation_area.update_collapse_on_scroll();
    assert.ok(!views.$area.hasClass("collapse-on-scroll"));
    assert.equal(left_sidebar_navigation_area.get_views_collapse_scroll_top(), 0);
    views.scroll_to(300);
    assert.ok(!views.looks_collapsed());

    views.search_term = "";
    left_sidebar_navigation_area.update_collapse_on_scroll();
    assert.ok(views.$area.hasClass("collapse-on-scroll"));
    assert.ok(views.looks_collapsed());
});

run_test("expanding views section while filtering", ({override, override_rewire}) => {
    const views = initialize_views_section({override, override_rewire, collapse_on_scroll: true});
    views.click_header();

    // Filtering shows a collapsed views section expanded until the
    // filter is cleared.
    views.search_term = "in";
    left_sidebar_navigation_area.expand_views(views.$header);
    views.search_term = "";
    left_sidebar_navigation_area.restore_views_state();
    assert.ok(views.$header.hasClass("showing-condensed-navigation"));

    // Expanding it while filtering, as "Expand all sections" does,
    // keeps it expanded.
    views.search_term = "in";
    left_sidebar_navigation_area.expand_views(views.$header);
    left_sidebar_navigation_area.force_expand_views();
    views.search_term = "";
    left_sidebar_navigation_area.restore_views_state();
    assert.ok(views.$header.hasClass("showing-expanded-navigation"));
});

run_test("clearing the filter with the views section collapsed", ({override, override_rewire}) => {
    const views = initialize_views_section({override, override_rewire, collapse_on_scroll: true});

    // Collapsing the views section while filtering, as "Collapse all
    // sections" does, keeps it collapsed once the filter is cleared.
    views.search_term = "in";
    left_sidebar_navigation_area.force_collapse_views();
    views.search_term = "";
    left_sidebar_navigation_area.restore_views_state();
    assert.ok(views.$header.hasClass("showing-condensed-navigation"));

    // Clearing the filter again, as typing just a space into it does,
    // also keeps it collapsed.
    left_sidebar_navigation_area.restore_views_state();
    assert.ok(views.$header.hasClass("showing-condensed-navigation"));
});

run_test("views section scrolls away on short screens", ({override, override_rewire}) => {
    const views = initialize_views_section({override, override_rewire, collapse_on_scroll: false});
    views.scroll_container_height = 369.125;
    views.resize_callback();
    assert.ok(!views.$area.hasClass("scrolls-away"));
    assert.equal(left_sidebar_navigation_area.get_sticky_height(), 229.125);

    // Staying at the top, the views section would leave less than
    // five 28px rows of the left sidebar to scroll through.
    views.scroll_container_height = 369;
    views.resize_callback();
    assert.ok(views.$area.hasClass("scrolls-away"));
    assert.equal(left_sidebar_navigation_area.get_sticky_height(), 0);
    assert.equal(views.sticky_height(), "0px");
    assert.equal(left_sidebar_navigation_area.get_views_collapse_scroll_top(), 229);
    assert.ok(!left_sidebar_navigation_area.is_in_sticky_views($.create("list-row")));
    views.scroll_to(300);
    assert.ok(!views.looks_collapsed());

    // Collapsing a section that scrolls the left sidebar back to partway
    // through the views section scrolls it to the top.
    views.scroll_top = 200;
    left_sidebar_navigation_area.scroll_to_top_if_scrolled_back_into_views(300);
    assert.equal(views.scroll_top, 0);

    // Only the header of a views section that collapses on scroll
    // stays at the top.
    views.scroll_to(300);
    override(user_settings, "web_left_sidebar_collapse_views_on_scroll", true);
    left_sidebar_navigation_area.update_collapse_on_scroll();
    assert.ok(!views.$area.hasClass("scrolls-away"));
    assert.equal(left_sidebar_navigation_area.get_sticky_height(), 28);
    assert.ok(views.looks_collapsed());
});

run_test("expanding views section that scrolls away", ({override, override_rewire}) => {
    const views = initialize_views_section({override, override_rewire, collapse_on_scroll: false});
    views.scroll_container_height = 300;
    views.$area[0].getBoundingClientRect = () => ({
        height: views.$header.hasClass("showing-condensed-navigation") ? 120 : 229.125,
    });
    views.click_header();
    assert.ok(!views.$area.hasClass("scrolls-away"));

    // Expanded when scrolled down, the views section would scroll away
    // out of view, so the left sidebar scrolls to the top.
    views.scroll_to(300);
    views.click_header();
    assert.ok(views.$header.hasClass("showing-expanded-navigation"));
    assert.ok(views.$area.hasClass("scrolls-away"));
    assert.equal(views.scroll_top, 0);

    // Collapsing it doesn't scroll, even if it still scrolls away.
    views.scroll_container_height = 150;
    views.resize_callback();
    views.scroll_to(50);
    views.click_header();
    assert.ok(views.$header.hasClass("showing-condensed-navigation"));
    assert.ok(views.$area.hasClass("scrolls-away"));
    assert.equal(views.scroll_top, 50);
});

run_test("spectators always see all of the views section", ({override, override_rewire}) => {
    override(page_params, "is_spectator", true);
    const views = initialize_views_section({override, override_rewire, collapse_on_scroll: true});
    assert.ok(!views.$area.hasClass("collapse-on-scroll"));
    assert.equal(left_sidebar_navigation_area.get_views_collapse_scroll_top(), 0);
    views.scroll_to(300);
    assert.ok(!views.looks_collapsed());

    // Clicking the header, which doesn't collapse the views section,
    // doesn't scroll either, even if the views section scrolls away.
    views.scroll_container_height = 250;
    views.resize_callback();
    assert.ok(views.$area.hasClass("scrolls-away"));
    views.click_header();
    assert.ok(views.$header.hasClass("showing-expanded-navigation"));
    assert.equal(views.scroll_top, 300);
});

run_test(
    "expanding or collapsing views section when scrolled down",
    ({override, override_rewire}) => {
        const views = initialize_views_section({
            override,
            override_rewire,
            collapse_on_scroll: false,
        });
        // Like scroll anchoring, the mocked scroll container keeps the rows
        // below the views section in place, until its scroll position is
        // set, by scrolling as much as the views section's height changes.
        const get_views_height = () =>
            views.$header.hasClass("showing-expanded-navigation") ? 229.125 : 81;
        let rows_scroll_top = 300 - get_views_height();
        Object.defineProperty(views, "scroll_top", {
            get: () => rows_scroll_top + get_views_height(),
            set(value) {
                rows_scroll_top = value - get_views_height();
            },
        });

        // The rows below the views section move up or down with it.
        left_sidebar_navigation_area.force_collapse_views();
        assert.equal(views.scroll_top, 300);
        left_sidebar_navigation_area.force_expand_views();
        assert.equal(views.scroll_top, 300);

        // A views list that collapses on scroll is out of view above the
        // rows when scrolled down, so they stay in place as it collapses
        // or expands.
        override(user_settings, "web_left_sidebar_collapse_views_on_scroll", true);
        left_sidebar_navigation_area.update_collapse_on_scroll();
        views.scroll_to(300);
        left_sidebar_navigation_area.force_collapse_views();
        assert.equal(views.scroll_top, 300 - (229.125 - 81));
        left_sidebar_navigation_area.force_expand_views();
        assert.equal(views.scroll_top, 300);
    },
);

run_test("zooming in and out when scrolled down", ({override, override_rewire}) => {
    const views = initialize_views_section({override, override_rewire, collapse_on_scroll: false});
    views.scroll_to(100);
    const views_list_height = 148.125;

    // Hiding the views list scrolls the left sidebar to its top, where
    // the browser leaves it once the views list is shown again.
    left_sidebar_navigation_area.zoom_in_keeping_scroll_position(() => {
        views.scroll_top = Math.max(0, views.scroll_top - views_list_height);
    });
    assert.equal(views.scroll_top, 0);
    let zoomed_out = false;
    left_sidebar_navigation_area.zoom_out_keeping_scroll_position(() => {
        zoomed_out = true;
    });
    assert.ok(zoomed_out);
    assert.equal(views.scroll_top, 100);

    // Scrolled further down, the browser scrolls it back by itself.
    views.scroll_top = 300;
    left_sidebar_navigation_area.zoom_in_keeping_scroll_position(() => {
        views.scroll_top -= views_list_height;
    });
    left_sidebar_navigation_area.zoom_out_keeping_scroll_position(() => {
        views.scroll_top += views_list_height;
    });
    assert.equal(views.scroll_top, 300);
});

run_test("zooming out on short screens", ({override, override_rewire}) => {
    const views = initialize_views_section({override, override_rewire, collapse_on_scroll: false});
    views.scroll_container_height = 250;
    views.resize_callback();
    assert.ok(views.$area.hasClass("scrolls-away"));

    // Zooming in hides the views list, so what's left of the views
    // section fits at the top.
    views.$area[0].getBoundingClientRect = () => ({height: 28});
    left_sidebar_navigation_area.zoom_in_keeping_scroll_position(() => {});
    views.resize_callback();
    assert.ok(!views.$area.hasClass("scrolls-away"));

    // The views section scrolls away again as soon as we zoom out.
    left_sidebar_navigation_area.zoom_out_keeping_scroll_position(() => {
        views.$area[0].getBoundingClientRect = () => ({height: 229.125});
    });
    assert.ok(views.$area.hasClass("scrolls-away"));
    assert.equal(left_sidebar_navigation_area.get_sticky_height(), 0);
});
