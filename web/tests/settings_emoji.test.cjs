"use strict";

const assert = require("node:assert/strict");

const {make_user} = require("./lib/example_user.cjs");
const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const ListWidget = mock_esm("../src/list_widget", {
    generic_sort_functions: () => ({}),
});
const upload_widget = mock_esm("../src/upload_widget");

const emoji_codes = zrequire("../../static/generated/emoji/emoji_codes.json");
const emoji = zrequire("emoji");
const people = zrequire("people");
const {set_current_user} = zrequire("state_data");
const settings_emoji = zrequire("settings_emoji");

set_current_user({});

run_test("add_custom_emoji_post_render", () => {
    let build_widget_stub = false;
    upload_widget.build_widget = (
        get_file_input,
        $file_name_field,
        $input_error,
        $clear_button,
        $upload_button,
    ) => {
        assert.equal(get_file_input()[0], $("#emoji_file_input")[0]);
        assert.equal($file_name_field[0], $("#emoji-file-name")[0]);
        assert.equal($input_error[0], $("#emoji_file_input_error")[0]);
        assert.equal($clear_button[0], $("#emoji_image_clear_button")[0]);
        assert.equal($upload_button[0], $("#emoji_upload_button")[0]);
        build_widget_stub = true;
    };
    settings_emoji.add_custom_emoji_post_render();
    assert.ok(build_widget_stub);
});

run_test("sort by author puts the current user's emoji first", ({override}) => {
    $("#admin_emoji_table").set_closest_results(".settings-section", $("#emoji-settings"));
    $("#emoji-settings").set_find_results("input.search", $("#emoji-settings input.search"));

    const me = make_user({full_name: "King Hamlet"});
    const cordelia = make_user({full_name: "Cordelia, Lear's daughter"});
    const iago = make_user({full_name: "Iago"});
    // Shares the current user's name, but their emoji aren't "mine".
    const other_hamlet = make_user({full_name: "King Hamlet"});
    people.add_active_user(me);
    people.add_active_user(cordelia);
    people.add_active_user(iago);
    people.add_active_user(other_hamlet);
    people.initialize_current_user(me.user_id);

    const make_realm_emoji = (id, name, author) => ({
        id: String(id),
        name,
        author_id: author.user_id,
        deactivated: false,
        source_url: `/user_avatars/1/emoji/images/${id}.png`,
        still_url: null,
    });
    emoji.initialize({
        realm_emoji: {
            1: make_realm_emoji(1, "alpha", iago),
            2: make_realm_emoji(2, "bravo", me),
            3: make_realm_emoji(3, "charlie", cordelia),
            4: make_realm_emoji(4, "delta", me),
            5: make_realm_emoji(5, "echo", iago),
            6: make_realm_emoji(6, "foxtrot", other_hamlet),
        },
        emoji_codes,
    });

    let emoji_list;
    let sort_author_full_name;
    override(ListWidget, "create", (_$container, list, opts) => {
        emoji_list = list;
        sort_author_full_name = opts.sort_fields.author_full_name;
    });

    settings_emoji.set_up();

    const emoji_names = (list) => list.map(({name}) => name);
    const by_author = emoji_list.toSorted(sort_author_full_name);
    assert.deepEqual(emoji_names(by_author), [
        "bravo",
        "delta",
        "charlie",
        "alpha",
        "echo",
        "foxtrot",
    ]);

    // Emoji by the same author tie, so the table's previous sort
    // decides their order.
    const [bravo, delta] = by_author;
    assert.equal(sort_author_full_name(bravo, delta), 0);

    settings_emoji.reset();
});
