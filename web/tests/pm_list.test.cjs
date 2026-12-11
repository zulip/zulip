"use strict";

const assert = require("node:assert/strict");

const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const scroll_util = mock_esm("../src/scroll_util");

const pm_list = zrequire("pm_list");

run_test("update_dom_with_unread_counts", () => {
    let counts;

    const $total_count = $.create("total-count-stub");
    const $dm_li = $("#direct-messages-section-header");
    $dm_li.set_find_results(".unread_count", $total_count);

    const $dm_modal_header = $("#direct-messages-modal-section-header");
    $dm_modal_header.set_find_results(".unread_count", $total_count);

    counts = {
        direct_message_count: 10,
    };

    pm_list.set_count(counts.direct_message_count);
    assert.equal($total_count.text(), "10");
    assert.equal($total_count.hasClass("hide"), false);

    counts = {
        direct_message_count: 0,
    };

    pm_list.set_count(counts.direct_message_count);
    assert.equal($total_count.text(), "");
    assert.equal($total_count.hasClass("hide"), true);
});

run_test("is_list_scrolled_out_of_view", ({override}) => {
    let scroll_top = 100;
    override(scroll_util, "get_scroll_element", () => ({scrollTop: () => scroll_top}));
    $("#direct-messages-list").set_height(100);
    assert.ok(!pm_list.is_list_scrolled_out_of_view());
    scroll_top = 101;
    assert.ok(pm_list.is_list_scrolled_out_of_view());
});
