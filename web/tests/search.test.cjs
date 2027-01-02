"use strict";

const assert = require("node:assert/strict");

const render_decorated_channel_name = require("../templates/decorated_channel_name.hbs");

const {make_realm} = require("./lib/example_realm.cjs");
const {make_stream} = require("./lib/example_stream.cjs");
const {mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const bootstrap_typeahead = mock_esm("../src/bootstrap_typeahead");

const {Filter} = zrequire("filter");
const {UNKNOWN_USER_ID} = zrequire("filter_util");
const people = zrequire("people");
const search = zrequire("search");
const search_pill = zrequire("search_pill");
const search_suggestion = zrequire("search_suggestion");
const {set_current_user, set_realm} = zrequire("state_data");
const stream_color = zrequire("stream_color");
const stream_data = zrequire("stream_data");

const current_user = {};
set_current_user(current_user);
const realm = make_realm();
set_realm(realm);

function stub_pills() {
    const $pill_container = $("#searchbox-input-container.pill-container");
    const $pill_input = $.create("pill_input");
    $pill_container.set_find_results(".input", $pill_input);
    $pill_input[0].before = noop;
}

let caret_moved_to_end = false;
set_global("getSelection", () => ({
    modify(alter, direction, granularity) {
        assert.deepEqual([alter, direction, granularity], ["move", "forward", "line"]);
        caret_moved_to_end = true;
    },
}));

let typeahead_forced_open = false;
let search_typeahead;

const verona = make_stream({
    subscribed: true,
    color: "#76ce90",
    name: "Verona",
    stream_id: 1,
});
stream_data.add_sub_for_tests(verona);
// Channel pills color the channel's privacy icon as recipient bars
// do, adjusting the channel's color for contrast in both themes.
const verona_pill_decorated = render_decorated_channel_name({
    stream: verona,
    inline_with_text: true,
    modified_privacy_icon_color: stream_color.get_stream_privacy_icon_light_dark_color(
        verona.color,
    ),
});

const zoe = {
    email: "user7@zulipdev.com",
    user_id: 3,
    full_name: "Zoe",
};
people.add_active_user(zoe, "server_events");

run_test("initialize", ({override, override_rewire, mock_template}) => {
    const $search_query_box = $("#search_query");
    const $searchbox_form = $("#searchbox_form");
    stub_pills();

    mock_template("search_list_item.hbs", true, (_data, html) => html);
    mock_template("search_description.hbs", true, (_data, html) => html);

    let expected_pill_display_value = "";
    let input_pill_displayed;
    mock_template("input_pill.hbs", true, (data, html) => {
        assert.equal(data.display_value, expected_pill_display_value);
        input_pill_displayed = true;
        return html;
    });

    override_rewire(search_suggestion, "max_num_of_search_results", 999);
    let terms;

    function mock_pill_removes(widget) {
        const pills = widget._get_pills_for_testing();
        for (const pill of pills) {
            pill.$element[0].remove = noop;
        }
    }

    let opts;
    let typeahead_items_refreshed = false;
    override(bootstrap_typeahead, "Typeahead", (input_element, opts_) => {
        opts = opts_;
        assert.equal(input_element.$element[0], $search_query_box[0]);
        assert.equal(opts.items, 999);
        assert.equal(opts.helpOnEmptyStrings(), true);
        assert.equal(opts.matcher("")(), true);

        search_typeahead = {
            shown: false,
            active_item: false,
            has_active_item() {
                return this.shown && this.active_item;
            },
            lookup() {
                typeahead_forced_open = true;
            },
            refresh_items() {
                typeahead_items_refreshed = true;
            },
            hide() {
                this.shown = false;
            },
        };
        return search_typeahead;
    });

    let narrow_collapses_search_bar = false;
    let narrowed_terms;
    search.initialize({
        on_narrow_search(search_terms) {
            narrowed_terms = search_terms;
            if (narrow_collapses_search_bar) {
                // Like a common narrow, which closes the search bar.
                $.set_results(".navbar-search.expanded", []);
                $search_query_box.trigger("blur");
            }
        },
    });

    // Removing a search pill with its "x" triggers a "change" event on
    // the search box. When the typeahead is closed, that shouldn't open
    // it; an already-open typeahead is refreshed instead.
    typeahead_forced_open = false;
    search_typeahead.shown = false;
    $search_query_box.trigger("change");
    assert.ok(!typeahead_forced_open);
    search_typeahead.shown = true;
    $search_query_box.trigger("change");
    assert.ok(typeahead_forced_open);
    search_typeahead.shown = false;

    {
        {
            const search_suggestions = ["dm", "dm:"];

            /* Test highlighter */
            let expected_value = `<div class="search_list_item">\n            <div class="description">Search for dm</div>\n    \n</div>\n`;
            assert.equal(opts.item_html("dm")(search_suggestions[0]), expected_value);

            expected_value = `<div class="search_list_item">\n            <span class="pill-container"><div class='pill ' tabindex=0>\n    <span class="pill-label">\n        <span class="pill-value">\ndm:\n        </span></span>\n    <div class="exit">\n        <i role="button" class="zulip-icon zulip-icon-close pill-close-button" aria-label="translated: Remove"></i>\n    </div>\n</div>\n</span>\n            <div class="description">Direct messages with</div>\n</div>\n`;
            assert.equal(opts.item_html("dm")(search_suggestions[1]), expected_value);

            /* Test sorter */
            assert.equal(opts.sorter(search_suggestions.strings), search_suggestions.strings);
        }

        {
            const search_suggestions = ["ver", "stream:Verona"];

            /* Test highlighter */
            let expected_value = `<div class="search_list_item">\n            <div class="description">Search for ver</div>\n    \n</div>\n`;
            assert.equal(opts.item_html("ver")(search_suggestions[0]), expected_value);

            const verona_decorated = `<span class="decorated-channel-name-wrapper inline-decorated-channel-name"><span class="channel-privacy-type-icon"><i class="zulip-icon zulip-icon-hashtag" aria-hidden="true"></i></span><span class="decorated-channel-name">Verona</span></span>`;
            const description_html = `Messages in ${verona_decorated}`;
            expected_value = `<div class="search_list_item">\n            <span class="pill-container"><div class='pill ' tabindex=0>\n    <span class="pill-label">\n        <span class="pill-value">\n                <span class="search-pill-operator-for-screen-readers">channel: </span>${verona_pill_decorated}\n        </span></span>\n    <div class="exit">\n        <i role="button" class="zulip-icon zulip-icon-close pill-close-button" aria-label="translated: Remove"></i>\n    </div>\n</div>\n</span>\n            <div class="description">${description_html}</div>\n</div>\n`;
            assert.equal(opts.item_html("ver")(search_suggestions[1]), expected_value);

            /* Test sorter */
            assert.equal(opts.sorter(search_suggestions.strings), search_suggestions.strings);
        }

        {
            const search_suggestions = [
                "zo",
                `sender:${zoe.user_id}`,
                `dm:${zoe.user_id}`,
                `dm-including:${zoe.user_id}`,
                `mentions:${zoe.user_id}`,
            ];

            /* Test highlighter */
            const description_html = "Search for zo";
            let expected_value = `<div class="search_list_item">\n            <div class="description">${description_html}</div>\n    \n</div>\n`;
            assert.equal(opts.item_html("zo")(search_suggestions[0]), expected_value);

            override(realm, "realm_enable_guest_user_indicator", true);
            expected_value = `<div class="search_list_item">\n            <span class="pill-container"><div class="user-pill-container pill" tabindex=0>\n    <span class="pill-label">sender:\n    </span>\n        <div class="pill" data-user-id="3">\n            <img class="pill-image" src="/avatar/3" />\n            <div class="pill-image-border"></div>\n            <span class="pill-label">\n                <span class="pill-value">Zoe</span></span>\n            <div class="exit">\n                <i role="button" class="zulip-icon zulip-icon-close pill-close-button" aria-label="translated: Remove"></i>\n            </div>\n        </div>\n</div>\n</span>\n    \n</div>\n`;
            assert.equal(opts.item_html("zo")(search_suggestions[1]), expected_value);

            expected_value = `<div class="search_list_item">\n            <span class="pill-container"><div class="user-pill-container pill" tabindex=0>\n    <span class="pill-label">dm:\n    </span>\n        <div class="pill" data-user-id="3">\n            <img class="pill-image" src="/avatar/3" />\n            <div class="pill-image-border"></div>\n            <span class="pill-label">\n                <span class="pill-value">Zoe</span></span>\n            <div class="exit">\n                <i role="button" class="zulip-icon zulip-icon-close pill-close-button" aria-label="translated: Remove"></i>\n            </div>\n        </div>\n</div>\n</span>\n    \n</div>\n`;
            assert.equal(opts.item_html("zo")(search_suggestions[2]), expected_value);

            expected_value = `<div class="search_list_item">\n            <span class="pill-container"><div class="user-pill-container pill" tabindex=0>\n    <span class="pill-label">dm-including:\n    </span>\n        <div class="pill" data-user-id="3">\n            <img class="pill-image" src="/avatar/3" />\n            <div class="pill-image-border"></div>\n            <span class="pill-label">\n                <span class="pill-value">Zoe</span></span>\n            <div class="exit">\n                <i role="button" class="zulip-icon zulip-icon-close pill-close-button" aria-label="translated: Remove"></i>\n            </div>\n        </div>\n</div>\n</span>\n    \n</div>\n`;
            assert.equal(opts.item_html("zo")(search_suggestions[3]), expected_value);

            expected_value = `<div class="search_list_item">\n            <span class="pill-container"><div class="user-pill-container pill" tabindex=0>\n    <span class="pill-label">mentions:\n    </span>\n        <div class="pill" data-user-id="3">\n            <img class="pill-image" src="/avatar/3" />\n            <div class="pill-image-border"></div>\n            <span class="pill-label">\n                <span class="pill-value">Zoe</span></span>\n            <div class="exit">\n                <i role="button" class="zulip-icon zulip-icon-close pill-close-button" aria-label="translated: Remove"></i>\n            </div>\n        </div>\n</div>\n</span>\n    \n</div>\n`;
            assert.equal(opts.item_html("zo")(search_suggestions[4]), expected_value);

            /* Test sorter */
            assert.equal(opts.sorter(search_suggestions.strings), search_suggestions.strings);
        }

        {
            /* Test updater */
            const _setup = (terms) => {
                const pills = search.search_pill_widget._get_pills_for_testing();
                for (const pill of pills) {
                    pill.$element[0].remove = noop;
                }
                search_pill.set_search_bar_contents(
                    terms,
                    search.search_pill_widget,
                    false,
                    (text) => $search_query_box.text(text),
                );
            };

            terms = [
                {
                    negated: false,
                    operator: "search",
                    operand: "ver",
                },
            ];
            expected_pill_display_value = null;
            _setup(terms);
            input_pill_displayed = false;
            mock_pill_removes(search.search_pill_widget);
            assert.equal(opts.updater("ver"), "ver");
            assert.ok(!input_pill_displayed);

            const verona_stream_id = verona.stream_id.toString();
            terms = [
                {
                    negated: false,
                    operator: "channel",
                    operand: verona_stream_id,
                },
            ];
            // Channel pills render the decorated channel name, not a display value.
            expected_pill_display_value = undefined;
            _setup(terms);
            input_pill_displayed = false;
            mock_pill_removes(search.search_pill_widget);
            assert.equal(opts.updater(`channel:${verona_stream_id}`), "");
            assert.ok(input_pill_displayed);

            override_rewire(search, "is_using_input_method", true);
            _setup(terms);
            input_pill_displayed = false;
            mock_pill_removes(search.search_pill_widget);
            assert.equal(opts.updater(`channel:${verona_stream_id}`), "");
            assert.ok(input_pill_displayed);
        }

        {
            /* Test hideAfterSelect */
            // An empty search bar means the selected term became a pill,
            // so the typeahead should hide.
            $search_query_box.text("");
            assert.ok(opts.hideAfterSelect());

            // A bare operator still needs an operand, so keep the
            // typeahead open.
            $search_query_box.text("channel:");
            assert.ok(!opts.hideAfterSelect());

            // A complete operator term is done, so hide the typeahead.
            $search_query_box.text("channel:Verona");
            assert.ok(opts.hideAfterSelect());

            // A plain search term is also complete, so hide.
            $search_query_box.text("ver");
            assert.ok(opts.hideAfterSelect());
        }
    }

    $search_query_box.text("test string");

    override_rewire(search, "is_using_input_method", false);
    $searchbox_form.trigger("compositionend");
    assert.ok(search.is_using_input_method);

    const keydown = $searchbox_form.get_on_handler("keydown");
    let default_prevented = false;
    let ev = {
        type: "keydown",
        which: 15,
        preventDefault() {
            default_prevented = true;
        },
    };
    $search_query_box.trigger("blur");
    assert.equal(keydown(ev), undefined);
    assert.ok(!default_prevented);

    ev.key = "Enter";
    assert.equal(keydown(ev), undefined);
    assert.ok(!default_prevented);

    ev.key = "Enter";
    $search_query_box.trigger("focus");
    assert.equal(keydown(ev), undefined);
    assert.ok(default_prevented);

    ev = {
        type: "keyup",
    };

    const _setup = (terms) => {
        const pills = search.search_pill_widget._get_pills_for_testing();
        for (const pill of pills) {
            pill.$element[0].remove = noop;
        }
        search_pill.set_search_bar_contents(terms, search.search_pill_widget, false, (text) =>
            $search_query_box.text(text),
        );
    };

    terms = [
        {
            negated: false,
            operator: "search",
            operand: "",
        },
    ];
    _setup(terms);

    ev.key = "a";
    /* istanbul ignore next */
    $search_query_box.trigger("blur");
    $searchbox_form.trigger(ev);

    let search_exited = false;
    override_rewire(search, "exit_search", () => {
        search_exited = true;
    });

    ev.key = "Enter";
    $search_query_box.trigger("blur");
    $searchbox_form.trigger(ev);
    assert.ok(!search_exited);

    ev.key = "Enter";
    $search_query_box.trigger("focus");
    $searchbox_form.trigger(ev);
    assert.ok(search_exited);

    terms = [
        {
            negated: false,
            operator: "search",
            operand: "ver",
        },
    ];
    expected_pill_display_value = "ver";
    _setup(terms);
    ev.key = "Enter";
    override_rewire(search, "is_using_input_method", true);
    $searchbox_form.trigger(ev);
    // No change on first Enter keyup event
    assert.ok($search_query_box.is(":focus"));

    let search_bar_reopened = false;
    override_rewire(search, "open_search_bar_and_close_narrow_description", () => {
        search_bar_reopened = true;
    });

    // Like selecting a typeahead item, narrowing on Enter leaves the
    // search box focused with the cursor at the end. When the search
    // bar stays open after narrowing, it isn't reopened.
    caret_moved_to_end = false;
    $searchbox_form.trigger(ev);
    assert.ok($search_query_box.is(":focus"));
    assert.ok(caret_moved_to_end);
    assert.ok(!search_bar_reopened);

    // When narrowing closes the search bar, it's reopened with the
    // search box focused.
    $.reset_selector(".navbar-search.expanded");
    narrow_collapses_search_bar = true;
    caret_moved_to_end = false;
    $searchbox_form.trigger(ev);
    assert.ok($search_query_box.is(":focus"));
    assert.ok(caret_moved_to_end);
    assert.ok(search_bar_reopened);
    narrow_collapses_search_bar = false;
    $.reset_selector(".navbar-search.expanded");

    // With the typeahead open, Enter narrows to the current search
    // terms unless a typeahead item is highlighted. In that case, Enter
    // selects the item, and the typeahead's updater narrows if needed.
    terms = [
        {
            negated: false,
            operator: "search",
            operand: "ver",
        },
    ];
    expected_pill_display_value = "ver";
    _setup(terms);
    $search_query_box.trigger("focus");
    search_typeahead.shown = true;

    function search_enter() {
        ev.type = "keydown";
        keydown(ev);

        ev.type = "keyup";
        $searchbox_form.trigger(ev);
    }

    ev = {type: "keydown", key: "Enter", preventDefault: noop};

    // An item is highlighted, so the keyup handler does not narrow.
    search_typeahead.active_item = true;
    narrowed_terms = null;
    search_enter();
    assert.equal(narrowed_terms, null);

    // Nothing highlighted: Enter narrows even though the typeahead is open.
    search_typeahead.active_item = false;
    narrowed_terms = null;
    search_enter();
    assert.deepEqual(narrowed_terms, terms);
    search_typeahead.shown = false;

    search.handle_users_fetched();
    assert.ok(typeahead_items_refreshed);
});

run_test("initiate_search", ({override_rewire}) => {
    let search_bar_opened = false;
    override_rewire(search, "open_search_bar_and_close_narrow_description", () => {
        search_bar_opened = true;
    });
    $.set_results(".navbar-search.expanded", []);
    $("#search_query").text("");
    search.initiate_search();
    assert.ok(typeahead_forced_open);
    assert.ok(search_bar_opened);
    assert.equal($("#search_query").text(), "");
});

run_test("close_search", () => {
    search_typeahead.shown = true;
    $(".navbar-search").addClass("expanded");

    search.close_search();

    assert.equal(search_typeahead.shown, false);
    assert.ok(!$(".navbar-search").hasClass("expanded"));
});

run_test("create_item_from_search_string with invalid string", () => {
    search_pill.create_item_from_search_string("is:invalid");
    const pills = search.search_pill_widget._get_pills_for_testing();
    assert.equal(pills.length, 0);
});

run_test("channel pills", ({mock_template}) => {
    mock_template("search_list_item.hbs", true, (_data, html) => html);
    const search_bar_pills_html = [];
    mock_template("input_pill.hbs", true, (_data, html) => {
        search_bar_pills_html.push(html);
        return html;
    });

    // Channel pills show the channel's privacy icon and name. The
    // `channel:` operator is visually hidden, but stays in the pill's
    // text for screen readers. Negated channel pills keep showing the
    // operator.
    const hidden_operator = `<span class="search-pill-operator-for-screen-readers">channel: </span>`;
    const verona_pill_value = `<span class="pill-value">\n                ${hidden_operator}${verona_pill_decorated}\n        </span>`;
    const negated_verona_pill_value = `<span class="pill-value">\n-channel: Verona\n        </span>`;

    let html = search_pill.generate_pills_html(`channel:${verona.stream_id}`, "");
    assert.ok(html.includes(verona_pill_value));
    // The icon's color is adjusted from the channel's color for each theme.
    assert.ok(html.includes("light-dark(#46ba69, #73cb8d)"));
    // Live updates of the channel's color find the icon by this class.
    assert.ok(html.includes(`stream-privacy-modified-color-${verona.stream_id}`));
    html = search_pill.generate_pills_html(`-channel:${verona.stream_id}`, "");
    assert.ok(html.includes(negated_verona_pill_value));
    assert.ok(!html.includes("search-pill-operator-for-screen-readers"));

    const verona_stream_id = verona.stream_id.toString();
    search_pill.set_search_bar_contents(
        [
            {operator: "channel", operand: verona_stream_id, negated: false},
            {operator: "channel", operand: verona_stream_id, negated: true},
        ],
        search.search_pill_widget,
        false,
        noop,
    );
    assert.equal(search_bar_pills_html.length, 2);
    assert.ok(search_bar_pills_html[0].includes(verona_pill_value));
    assert.ok(search_bar_pills_html[1].includes(negated_verona_pill_value));

    // The pills' text, used when copying them, keeps the operator.
    const pills = search.search_pill_widget._get_pills_for_testing();
    assert.deepEqual(
        pills.map((pill) => search_pill.get_search_string_from_item(pill.item)),
        ["channel: Verona", "-channel: Verona"],
    );

    for (const pill of pills) {
        pill.$element[0].remove = noop;
    }
    search.search_pill_widget.clear(true);
});

run_test("generate_pills_html with unknown channel", ({mock_template, override}) => {
    mock_template("search_list_item.hbs", true, (_data, html) => html);
    override(realm, "realm_empty_topic_display_name", "general chat");

    // A known channel followed by a topic is rendered as a combined
    // `#channel > topic` pill.
    let html = search_pill.generate_pills_html(`channel:${verona.stream_id} topic:lunch`, "");
    assert.ok(html.includes("decorated-channel-name"));

    // The channel can be unknown to this client, e.g. a channel
    // deleted while a pill referenced it. We render separate pills,
    // with the channel term rendered as invalid.
    const unknown_stream_id_string = "999";
    assert.equal(stream_data.get_sub_by_id_string(unknown_stream_id_string), undefined);
    html = search_pill.generate_pills_html(`channel:${unknown_stream_id_string} topic:lunch`, "");
    assert.ok(!html.includes("decorated-channel-name"));
    assert.ok(html.includes(`channel:${unknown_stream_id_string}`));
    assert.ok(html.includes("topic: lunch"));

    // The same, for an empty string topic.
    html = search_pill.generate_pills_html(`channel:${unknown_stream_id_string} topic:`, "");
    assert.ok(!html.includes("decorated-channel-name"));
    assert.ok(html.includes(`channel:${unknown_stream_id_string}`));
    assert.ok(html.includes("empty-topic-display"));
});

run_test("generate_pills_html with an empty topic operand", ({mock_template, override}) => {
    mock_template("search_list_item.hbs", true, (_data, html) => html);
    override(realm, "realm_empty_topic_display_name", "general chat");

    const empty_topic_pill_value = `topic:<span class="empty-topic-display"> translated: general chat</span>`;

    // With nothing typed into the search input, the `topic:` term comes
    // from an existing pill, where an empty operand means "general chat".
    let html = search_pill.generate_pills_html("topic:", "");
    assert.ok(html.includes(empty_topic_pill_value));

    // When another term is being typed after `topic:` (from an existing
    // pill), the existing `topic:` term still represents an empty operand,
    // so "general chat" is displayed for it.
    html = search_pill.generate_pills_html("topic: zo", "zo");
    assert.ok(html.includes(empty_topic_pill_value));

    // Having typed `topic:` out in full, the user is picking an operand,
    // so "general chat" is a useful completion. Trailing whitespace
    // doesn't change that.
    html = search_pill.generate_pills_html("topic:", "topic:");
    assert.ok(html.includes(empty_topic_pill_value));
    html = search_pill.generate_pills_html("topic:", "topic: ");
    assert.ok(html.includes(empty_topic_pill_value));

    // But when we're suggesting `topic` as an operator to add, for a
    // partially typed operator, the user hasn't asked for an operand
    // yet, so we suggest the bare operator.
    html = search_pill.generate_pills_html("topic:", "to");
    assert.ok(html.includes("topic:"));
    assert.ok(!html.includes("empty-topic-display"));

    html = search_pill.generate_pills_html("-topic:", "-to");
    assert.ok(html.includes("-topic:"));
    assert.ok(!html.includes("empty-topic-display"));
});

run_test("generate_pills_html for general chat suggestions", ({mock_template, override}) => {
    mock_template("search_list_item.hbs", true, (_data, html) => html);
    override(realm, "realm_empty_topic_display_name", "general chat");

    const channel_topic_suggestion = `channel:${verona.stream_id} topic:`;

    function assert_suggests_general_chat(suggestion, text_query) {
        const html = search_pill.generate_pills_html(suggestion, text_query);
        assert.ok(html.includes("empty-topic-display"));
        assert.ok(html.includes("translated: general chat"));
    }

    function assert_suggests_topic_operator(suggestion, text_query) {
        const html = search_pill.generate_pills_html(suggestion, text_query);
        assert.ok(!html.includes("empty-topic-display"));
        assert.ok(!html.includes("translated: general chat"));
        assert.ok(html.includes("topic:"));
    }

    // An empty topic operand is rendered as general chat when it's an
    // already formed pill, a bare `topic:` operator, a topic of a
    // channel the user has typed, or matches the text the user is
    // typing for the topic.
    assert_suggests_general_chat(channel_topic_suggestion, "");
    assert_suggests_general_chat(channel_topic_suggestion, "topic:");
    assert_suggests_general_chat(channel_topic_suggestion, "-topic:");
    assert_suggests_general_chat(channel_topic_suggestion, `channel:${verona.stream_id}`);
    assert_suggests_general_chat(channel_topic_suggestion, "topic:gen");
    assert_suggests_general_chat(channel_topic_suggestion, "topic:general chat");
    assert_suggests_general_chat(channel_topic_suggestion, "general");
    assert_suggests_general_chat(channel_topic_suggestion, "chat");

    // But when the user is still typing the `topic` operator itself,
    // we're suggesting the operator, not the general chat topic.
    assert_suggests_topic_operator(channel_topic_suggestion, "to");
    assert_suggests_topic_operator(channel_topic_suggestion, "Topic");
    assert_suggests_topic_operator(`channel:${verona.stream_id} -topic:`, "-to");

    // The operator suggestion only applies to the last term; an
    // earlier empty topic term is always general chat.
    assert_suggests_general_chat(`channel:${verona.stream_id} topic: has:link`, "to");
});

run_test("set_search_bar_contents with an unknown user", () => {
    function search_bar_text(terms) {
        let text;
        search_pill.set_search_bar_contents(
            terms.map((term) => Filter.convert_term_to_suggestion(term)),
            search.search_pill_widget,
            false,
            (new_text) => {
                text = new_text;
            },
        );
        return text;
    }
    const mentions_unknown_user = {operator: "mentions", operand: UNKNOWN_USER_ID, negated: false};
    const dm_including_unknown_user = {
        operator: "dm-including",
        operand: [UNKNOWN_USER_ID, zoe.user_id],
        negated: false,
    };
    const search_lunch = {operator: "search", operand: "lunch", negated: false};

    assert.equal(search_bar_text([mentions_unknown_user]), "mentions:");
    assert.equal(search_bar_text([dm_including_unknown_user]), "dm-including:");
    // A term that isn't last is invalid input, which goes after the search text.
    assert.equal(search_bar_text([mentions_unknown_user, search_lunch]), "lunch mentions:");
    assert.equal(search.search_pill_widget._get_pills_for_testing().length, 0);
});

run_test("set_search_bar_contents with duplicate pills", () => {
    const duplicate_attachment_terms = [
        {
            negated: false,
            operator: "has",
            operand: "attachment",
        },
        {
            negated: false,
            operator: "has",
            operand: "attachment",
        },
    ];
    search_pill.set_search_bar_contents(
        duplicate_attachment_terms,
        search.search_pill_widget,
        false,
        noop,
    );
    const pills = search.search_pill_widget._get_pills_for_testing();
    assert.equal(pills.length, 1);
    assert.deepEqual(pills[0].item, {
        type: "generic_operator",
        operator: "has",
        operand: "attachment",
        negated: false,
    });
});

run_test("update_placeholder_user_pills", () => {
    const loading_user = {
        email: "user105@example.com",
        user_id: 105,
        full_name: "Loading…",
        is_placeholder_user: true,
    };
    people.add_active_user(loading_user, "server_events");

    const generic_pill = {
        item: {type: "generic_operator", operator: "is", operand: "starred", negated: false},
        $element: {0: {}},
    };
    const loaded_pill = {
        item: {type: "search_user", operator: "dm", negated: false, users: [zoe]},
        $element: {0: {}},
    };
    const loading_pill = {
        item: {
            type: "search_user",
            operator: "sender",
            negated: true,
            users: [{...loading_user, is_placeholder_user: true}],
        },
        $element: {0: {}},
    };
    const pills = [generic_pill, loaded_pill, loading_pill];

    let updated_pills = [];
    const pill_widget = {
        items: () => pills.map((pill) => pill.item),
        getPillByPredicate: (predicate) => pills.find((pill) => predicate(pill.item)),
        updatePill(element, item) {
            const updated_pill = pills.find((pill) => pill.$element[0] === element);
            updated_pill.item = item;
            updated_pills.push(updated_pill);
        },
    };

    // Only the pill with a placeholder user is rebuilt, and it keeps
    // its operator and negation.
    people.add_active_user({
        ...loading_user,
        full_name: "Grace Hopper",
        is_placeholder_user: false,
    });
    search_pill.update_placeholder_user_pills(pill_widget);
    assert.deepEqual(updated_pills, [loading_pill]);
    assert.equal(loading_pill.item.operator, "sender");
    assert.equal(loading_pill.item.negated, true);
    assert.equal(loading_pill.item.users[0].full_name, "Grace Hopper");
    assert.equal(loading_pill.item.users[0].is_placeholder_user, false);

    // A rebuilt pill is left alone afterwards.
    updated_pills = [];
    search_pill.update_placeholder_user_pills(pill_widget);
    assert.deepEqual(updated_pills, []);
});
