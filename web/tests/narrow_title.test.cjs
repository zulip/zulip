"use strict";

const assert = require("node:assert/strict");

const {make_realm} = require("./lib/example_realm.cjs");
const {make_stream} = require("./lib/example_stream.cjs");
const {make_user} = require("./lib/example_user.cjs");
const {mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");

mock_esm("../src/electron_bridge", {electron_bridge: undefined});
mock_esm("../src/favicon", {update_favicon: noop});
const unread = mock_esm("../src/unread");

set_global("document", {});

const people = zrequire("people");
const stream_data = zrequire("stream_data");
const inbox_util = zrequire("inbox_util");
const {Filter} = zrequire("filter");
const narrow_title = zrequire("narrow_title");
const {set_current_user, set_realm} = zrequire("state_data");
const {initialize_user_settings} = zrequire("user_settings");

set_current_user({});
set_realm(make_realm());
const user_settings = {desktop_icon_count_display: 5};
initialize_user_settings({user_settings});

const me = make_user({user_id: 1, email: "me@example.com", full_name: "Me"});
const joe = make_user({
    user_id: 2,
    email: "joe@example.com",
    full_name: "Joe",
});
people.add_active_user(me, "server_events");
people.add_active_user(joe, "server_events");
people.initialize_current_user(me.user_id);
stream_data.add_sub_for_tests(make_stream({name: "Foo", stream_id: 10}));

run_test("current_conversation_badge", ({override}) => {
    override(unread, "get_counts", () => ({direct_message_count: 3}));
    override(unread, "calculate_notifiable_count", () => 25);
    override(unread, "num_unread_for_topic", (stream_id, topic) => {
        assert.equal(stream_id, 10);
        assert.equal(topic, "bar");
        return 5;
    });
    override(unread, "num_unread_for_user_ids_string", (user_ids_string) => {
        assert.equal(user_ids_string, "2");
        return 2;
    });

    narrow_title.update_narrow_title(
        new Filter([
            {operator: "channel", operand: "10"},
            {operator: "topic", operand: "bar"},
        ]),
    );
    assert.equal(narrow_title.unread_count, 5);

    narrow_title.update_narrow_title(new Filter([{operator: "dm", operand: [joe.user_id]}]));
    assert.equal(narrow_title.unread_count, 2);

    // A channel view is not a single conversation.
    narrow_title.update_narrow_title(new Filter([{operator: "channel", operand: "10"}]));
    assert.equal(narrow_title.unread_count, 25);

    inbox_util.set_visible(true);
    narrow_title.update_narrow_title(undefined);
    assert.equal(narrow_title.unread_count, 25);
});
