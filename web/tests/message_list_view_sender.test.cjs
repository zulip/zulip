"use strict";

// This uses the real jQuery, since zjquery can't move around the
// child nodes of an element.

const assert = require("node:assert/strict");

const {jQueryFactory} = require("jquery/factory");
const {JSDOM} = require("jsdom");

const {make_realm} = require("./lib/example_realm.cjs");
const {make_user} = require("./lib/example_user.cjs");
const {mock_jquery, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {window} = new JSDOM();
set_global("document", window.document);
const $ = mock_jquery(jQueryFactory(window));

const {MessageListView} = zrequire("message_list_view");
const people = zrequire("people");
const {set_realm} = zrequire("state_data");
const {initialize_user_settings} = zrequire("user_settings");

set_realm(make_realm());
initialize_user_settings({user_settings: {}});

const iago = make_user({user_id: 5});
people.add_active_user(iago);

function render_message({content, include_sender}) {
    iago.avatar_url = "/old-avatar.png";
    const view = new MessageListView({id: 1}, true, true);
    const msg = {
        id: 10,
        type: "private",
        sender_id: iago.user_id,
        sender_full_name: "Old name",
        content,
        is_me_message: content.startsWith("<p>/me "),
        message_reactions: [],
        clean_reactions: new Map(),
        timestamp: 1500000000,
        url: "#narrow/dm/5-dm/near/10",
    };
    const message_container = {
        msg,
        ...view.get_calculated_message_container_variables(msg, include_sender),
    };
    const $row = $(view._get_message_template(message_container));
    return {view, message_container, $row};
}

function rerender_with_new_name_and_avatar({view, message_container, $row}) {
    message_container.msg.sender_full_name = "New name";
    iago.avatar_url = "/new-avatar.png";
    view._rerender_sender(message_container, $row);
}

run_test("rerender sender", () => {
    const rendered = render_message({content: "<p>hello</p>", include_sender: true});
    const {$row} = rendered;
    const content = $row.find(".message_content")[0];
    assert.equal($row.find(".sender_name_text").text().trim(), "Old name");

    rerender_with_new_name_and_avatar(rendered);

    assert.equal($row.find(".sender_name_text").text().trim(), "New name");
    assert.equal($row.find(".message-avatar").length, 1);
    assert.equal($row.find(".message-avatar img").attr("src"), "/new-avatar.png");
    // The content element is the same one as before.
    assert.equal($row.find(".message_content").length, 1);
    assert.equal($row.find(".message_content")[0], content);
});

run_test("rerender sender of a /me message", () => {
    const rendered = render_message({content: "<p>/me waves</p>", include_sender: true});
    const {$row} = rendered;
    const status_message = $row.find(".status-message")[0];
    assert.equal($row.find(".sender_name_text").text().trim(), "Old name");

    rerender_with_new_name_and_avatar(rendered);

    assert.equal($row.find(".sender_name_text").length, 1);
    assert.equal($row.find(".sender_name_text").text().trim(), "New name");
    // The content of a "/me" message is next to the sender's name, and
    // its element is the same one as before.
    assert.equal($row.find(".status-message").length, 1);
    assert.equal($row.find(".status-message")[0], status_message);
    assert.equal($row.find(".message_sender > .sender_name + .status-message").length, 1);
    assert.equal($row.find(".status-message").text().trim(), "waves");
});

run_test("rerender a message without a sender", () => {
    const rendered = render_message({content: "<p>hello</p>", include_sender: false});
    const html = rendered.$row[0].outerHTML;

    rerender_with_new_name_and_avatar(rendered);

    assert.equal(rendered.$row[0].outerHTML, html);
});
