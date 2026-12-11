"use strict";

const assert = require("node:assert/strict");

const {mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const scroll_util = mock_esm("../src/scroll_util");

const {Filter} = zrequire("../src/filter");
const left_sidebar_navigation_area = zrequire("left_sidebar_navigation_area");
const scheduled_messages = zrequire("scheduled_messages");
const message_reminder = zrequire("message_reminder");
const ui_util = zrequire("ui_util");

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

run_test("expanding views section while filtering", ({override}) => {
    window.localStorage.clear();
    const $views_label_container = $("#views-label-container");
    const $views_label_icon = $("#toggle-top-left-navigation-area-icon");
    $views_label_container.addClass("showing-expanded-navigation");
    override(scroll_util, "get_left_sidebar_scroll_container", () => ({scrollTop: () => 0}));
    left_sidebar_navigation_area.force_collapse_views();

    // Filtering shows a collapsed views section expanded until the
    // filter is cleared.
    left_sidebar_navigation_area.expand_views($views_label_container, $views_label_icon);
    left_sidebar_navigation_area.restore_views_state();
    assert.ok($views_label_container.hasClass("showing-condensed-navigation"));

    // Expanding it while filtering, as "Expand all sections" does,
    // keeps it expanded.
    left_sidebar_navigation_area.expand_views($views_label_container, $views_label_icon);
    left_sidebar_navigation_area.force_expand_views();
    left_sidebar_navigation_area.restore_views_state();
    assert.ok($views_label_container.hasClass("showing-expanded-navigation"));
});

run_test("clearing the filter with the views section collapsed", ({override}) => {
    window.localStorage.clear();
    const $views_label_container = $("#views-label-container");
    $views_label_container.addClass("showing-expanded-navigation");
    override(scroll_util, "get_left_sidebar_scroll_container", () => ({scrollTop: () => 0}));

    // Collapsing the views section while filtering, as "Collapse all
    // sections" does, keeps it collapsed once the filter is cleared.
    left_sidebar_navigation_area.force_collapse_views();
    left_sidebar_navigation_area.restore_views_state();
    assert.ok($views_label_container.hasClass("showing-condensed-navigation"));

    // Clearing the filter again, as typing just a space into it does,
    // also keeps it collapsed.
    left_sidebar_navigation_area.restore_views_state();
    assert.ok($views_label_container.hasClass("showing-condensed-navigation"));
});

run_test("expanding or collapsing views section when scrolled down", ({override}) => {
    window.localStorage.clear();
    const $views_label_container = $("#views-label-container");
    $views_label_container.addClass("showing-expanded-navigation");
    // Like scroll anchoring, the mocked scroll container keeps the rows
    // below the views section in place, until its scroll position is
    // set, by scrolling as much as the views section's height changes.
    const get_views_height = () =>
        $views_label_container.hasClass("showing-expanded-navigation") ? 229.125 : 81;
    let rows_scroll_top = 300 - get_views_height();
    const $scroll_container = {
        scrollTop(value) {
            if (value === undefined) {
                return rows_scroll_top + get_views_height();
            }
            rows_scroll_top = value - get_views_height();
            return this;
        },
    };
    override(scroll_util, "get_left_sidebar_scroll_container", () => $scroll_container);

    // The rows below the views section move up or down with it.
    left_sidebar_navigation_area.force_collapse_views();
    assert.equal($scroll_container.scrollTop(), 300);
    left_sidebar_navigation_area.force_expand_views();
    assert.equal($scroll_container.scrollTop(), 300);
});

run_test("zooming in and out when scrolled down", ({override}) => {
    let scroll_top = 100;
    const $scroll_container = {
        scrollTop(value) {
            if (value === undefined) {
                return scroll_top;
            }
            scroll_top = value;
            return this;
        },
    };
    override(scroll_util, "get_left_sidebar_scroll_container", () => $scroll_container);
    const views_list_height = 148.125;

    // Hiding the views list scrolls the left sidebar to its top, where
    // the browser leaves it once the views list is shown again.
    left_sidebar_navigation_area.zoom_in_keeping_scroll_position(() => {
        scroll_top = Math.max(0, scroll_top - views_list_height);
    });
    assert.equal(scroll_top, 0);
    let zoomed_out = false;
    left_sidebar_navigation_area.zoom_out_keeping_scroll_position(() => {
        zoomed_out = true;
    });
    assert.ok(zoomed_out);
    assert.equal(scroll_top, 100);

    // Scrolled further down, the browser scrolls it back by itself.
    scroll_top = 300;
    left_sidebar_navigation_area.zoom_in_keeping_scroll_position(() => {
        scroll_top -= views_list_height;
    });
    left_sidebar_navigation_area.zoom_out_keeping_scroll_position(() => {
        scroll_top += views_list_height;
    });
    assert.equal(scroll_top, 300);
});
