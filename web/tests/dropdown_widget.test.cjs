"use strict";

const assert = require("node:assert/strict");

const render_dropdown_list = require("../templates/dropdown_list.hbs");
const render_dropdown_list_container = require("../templates/dropdown_list_container.hbs");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const {DropdownWidget} = zrequire("dropdown_widget");

const options = [
    {unique_id: -1, name: "Any folder"},
    {unique_id: 3, name: "Uncategorized"},
];

function make_widget({sticky_bottom_option} = {}) {
    const widget = new DropdownWidget({
        widget_name: "folder_filter",
        get_options: () => options,
        item_click_callback: noop,
        $events_container: $("#events-container"),
        sticky_bottom_option,
    });
    widget.list_widget = {
        get_current_list: () => options,
        render: noop,
    };
    return widget;
}

function make_popper(widget) {
    const $popper = $.create("dropdown-popper");
    const $search_input = $.create("dropdown-search-input");
    $popper.set_find_results(".dropdown-list-search-input", $search_input);

    const $items = options.map((option) => {
        const $item = $.create(`list-item-${option.unique_id}`);
        $item[0].scrollIntoView = noop;
        // Mirror what the template renders for this option.
        $item.attr("id", widget.get_option_id(option.unique_id));
        $popper.set_find_results(`.list-item[data-unique-id="${option.unique_id}"]`, $item);
        return $item;
    });

    const $sticky_bottom_option = $.create("sticky-bottom-option");
    $popper.set_find_results(".sticky-bottom-option-button", $sticky_bottom_option);
    $popper.set_find_results(
        ".sticky-bottom-option-button.current_selection",
        $sticky_bottom_option,
    );
    return {$popper, $search_input, $items, $sticky_bottom_option};
}

function set_current_selection($popper, $item) {
    $popper.set_find_results(
        ".list-item.current_selection",
        $item ?? $.create("empty-selection", {elements: []}),
    );
}

run_test("templates expose a combobox and listbox", () => {
    const container_html = render_dropdown_list_container({
        widget_name: "folder_filter",
        listbox_id: "folder_filter-dropdown-listbox",
    });
    assert.ok(container_html.includes('role="combobox"'));
    assert.ok(container_html.includes('aria-controls="folder_filter-dropdown-listbox"'));
    assert.ok(container_html.includes('aria-expanded="true"'));
    assert.ok(container_html.includes('id="folder_filter-dropdown-listbox" role="listbox"'));

    const item_html = render_dropdown_list({
        item: {unique_id: 3, name: "Uncategorized", option_id: "folder_filter-option-1"},
    });
    assert.ok(item_html.includes('role="option" id="folder_filter-option-1"'));
    assert.ok(item_html.includes('aria-selected="false"'));

    // aria-selected marks the current value, not the keyboard highlight.
    const selected_item_html = render_dropdown_list({
        item: {unique_id: 3, name: "Uncategorized", option_id: "x", highlight_value: true},
    });
    assert.ok(selected_item_html.includes('aria-selected="true"'));
});

run_test("get_option_id", () => {
    const widget = make_widget();
    const any_folder_id = widget.get_option_id(-1);
    const uncategorized_id = widget.get_option_id(3);
    assert.equal(any_folder_id, "folder_filter-dropdown-listbox-option-0");
    assert.equal(uncategorized_id, "folder_filter-dropdown-listbox-option-1");
    // Ids stay stable across re-renders of the list.
    assert.equal(widget.get_option_id(-1), any_folder_id);
    // Ids can't contain whitespace, so unique_id values aren't used directly.
    assert.equal(widget.get_option_id("two words"), "folder_filter-dropdown-listbox-option-2");
});

run_test("update_hover_state sets aria-activedescendant", () => {
    const widget = make_widget();
    const {$popper, $search_input, $items} = make_popper(widget);

    set_current_selection($popper);
    widget.current_hover_index = 1;
    widget.update_hover_state($popper);
    assert.equal($search_input.attr("aria-activedescendant"), $items[1].attr("id"));
    assert.ok($items[1].hasClass("current_selection"));

    // Moving back up updates the active option and clears the old one.
    set_current_selection($popper, $items[1]);
    widget.current_hover_index = 0;
    widget.update_hover_state($popper);
    assert.equal($search_input.attr("aria-activedescendant"), $items[0].attr("id"));
    assert.ok(!$items[1].hasClass("current_selection"));
});

run_test("update_hover_state renders the hovered item if needed", () => {
    const widget = make_widget();
    const {$popper, $search_input, $items} = make_popper(widget);
    set_current_selection($popper);

    // Simulate the hovered item not being rendered yet.
    const item_selector = `.list-item[data-unique-id="3"]`;
    $popper.set_find_results(item_selector, $.create("not-rendered-yet", {elements: []}));
    let rendered_count;
    widget.list_widget.render = (count) => {
        rendered_count = count;
        $popper.set_find_results(item_selector, $items[1]);
    };

    widget.current_hover_index = 1;
    widget.update_hover_state($popper);
    assert.equal(rendered_count, 2);
    assert.equal($search_input.attr("aria-activedescendant"), $items[1].attr("id"));
    assert.ok($items[1].hasClass("current_selection"));
});

run_test("update_hover_state clears aria-activedescendant without an option", () => {
    const widget = make_widget({sticky_bottom_option: "Create folder"});
    const {$popper, $search_input, $items, $sticky_bottom_option} = make_popper(widget);

    set_current_selection($popper);
    widget.current_hover_index = 0;
    widget.update_hover_state($popper);
    assert.equal($search_input.attr("aria-activedescendant"), $items[0].attr("id"));

    // The sticky bottom button is outside the listbox.
    set_current_selection($popper, $items[0]);
    widget.current_hover_index = options.length;
    widget.update_hover_state($popper);
    assert.equal($search_input.attr("aria-activedescendant"), undefined);
    assert.ok($sticky_bottom_option.hasClass("current_selection"));

    // No matching options.
    widget.list_widget.get_current_list = () => [];
    widget.current_hover_index = 0;
    widget.update_hover_state($popper);
    assert.equal($search_input.attr("aria-activedescendant"), undefined);
});
