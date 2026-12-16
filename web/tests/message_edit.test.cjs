"use strict";

const assert = require("node:assert/strict");

const {make_realm} = require("./lib/example_realm.cjs");
const {clock, mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

const bootstrap_typeahead = zrequire("bootstrap_typeahead");
const message_edit = zrequire("message_edit");
const server_time = zrequire("server_time");
const {set_current_user, set_realm} = zrequire("state_data");

const is_content_editable = message_edit.is_content_editable;

const compose_ui = mock_esm("../src/compose_ui");
const message_lists = mock_esm("../src/message_lists");
const stream_data = mock_esm("../src/stream_data");

const realm = make_realm();
set_realm(realm);
const current_user = {};
set_current_user(current_user);

run_test("is_content_editable", ({override}) => {
    // You can't edit a null message
    assert.equal(is_content_editable(null), false);
    // You can't edit a message you didn't send
    assert.equal(
        is_content_editable({
            sent_by_me: false,
        }),
        false,
    );

    // Failed request are currently not editable (though we want to
    // change this back).
    assert.equal(
        is_content_editable({
            sent_by_me: true,
            failed_request: true,
        }),
        false,
    );

    // Locally echoed messages are not editable, since the message hasn't
    // finished being sent yet.
    assert.equal(
        is_content_editable({
            sent_by_me: true,
            locally_echoed: true,
        }),
        false,
    );

    // For the rest of these tests, we only consider messages sent by the
    // user, and that were successfully sent (i.e. no failed_request or local_id)
    const message = {
        sent_by_me: true,
        submessages: [],
    };

    override(realm, "realm_allow_message_editing", false);
    assert.equal(is_content_editable(message), false);

    override(realm, "realm_allow_message_editing", true);
    // Limit of 0 means no time limit on editing messages
    override(realm, "realm_message_content_edit_limit_seconds", null);
    assert.equal(is_content_editable(message), true);

    override(realm, "realm_message_content_edit_limit_seconds", 10);
    const now = new Date();
    const current_timestamp = now / 1000;
    message.timestamp = current_timestamp - 60;
    // Have 55+10 > 60 seconds from message.timestamp to edit the message; we're good!
    assert.equal(is_content_editable(message, 55), true);
    // It's been 60 > 45+10 since message.timestamp. When realm_allow_message_editing
    // is true, we can edit the topic if there is one.
    assert.equal(is_content_editable(message, 45), false);
    // Right now, we prevent users from editing widgets.
    message.submessages = ["/poll"];
    assert.equal(is_content_editable(message, 55), false);
    message.submessages = [];
    message.type = "private";
    assert.equal(is_content_editable(message, 45), false);

    assert.equal(is_content_editable(message, 55), true);
    // If we don't pass a second argument, treat it as 0
    assert.equal(is_content_editable(message), false);
});

run_test("is_topic_editable", ({override}) => {
    const now = new Date();
    const current_timestamp = now / 1000;

    const message = {
        sent_by_me: true,
        locally_echoed: true,
        type: "stream",
    };
    override(realm, "realm_allow_message_editing", true);
    override(stream_data, "is_stream_archived_by_id", () => false);
    override(stream_data, "user_can_move_messages_within_channel", () => true);
    override(stream_data, "get_sub_by_id", () => ({}));
    override(stream_data, "is_empty_topic_only_channel", () => false);
    override(current_user, "is_moderator", true);

    assert.equal(message_edit.is_topic_editable(message), false);

    message.locally_echoed = false;
    message.failed_request = true;
    assert.equal(message_edit.is_topic_editable(message), false);

    message.failed_request = false;
    assert.equal(message_edit.is_topic_editable(message), true);

    message.sent_by_me = false;
    assert.equal(message_edit.is_topic_editable(message), true);

    override(stream_data, "user_can_move_messages_within_channel", () => false);
    assert.equal(message_edit.is_topic_editable(message), false);

    override(current_user, "is_moderator", false);
    assert.equal(message_edit.is_topic_editable(message), false);

    message.topic = "translated: (no topic)";
    assert.equal(message_edit.is_topic_editable(message), false);

    message.topic = "test topic";
    override(stream_data, "user_can_move_messages_within_channel", () => false);
    assert.equal(message_edit.is_topic_editable(message), false);

    override(realm, "realm_move_messages_within_stream_limit_seconds", 259200);
    message.timestamp = current_timestamp - 60;

    override(stream_data, "user_can_move_messages_within_channel", () => true);
    assert.equal(message_edit.is_topic_editable(message), true);

    message.timestamp = current_timestamp - 600000;
    assert.equal(message_edit.is_topic_editable(message), false);

    override(current_user, "is_moderator", true);
    assert.equal(message_edit.is_topic_editable(message), true);

    override(realm, "realm_allow_message_editing", false);
    assert.equal(message_edit.is_topic_editable(message), true);
});

run_test("is_stream_editable", ({override}) => {
    const now = new Date();
    const current_timestamp = now / 1000;

    const message = {
        sent_by_me: true,
        locally_echoed: true,
        type: "stream",
    };
    override(realm, "realm_allow_message_editing", true);
    override(stream_data, "user_can_move_messages_out_of_channel", () => true);
    override(stream_data, "get_sub_by_id", () => ({}));
    override(current_user, "is_moderator", true);
    override(stream_data, "is_stream_archived_by_id", () => false);

    assert.equal(message_edit.is_stream_editable(message), false);

    message.locally_echoed = false;
    message.failed_request = true;
    assert.equal(message_edit.is_stream_editable(message), false);

    message.failed_request = false;
    assert.equal(message_edit.is_stream_editable(message), true);

    message.sent_by_me = false;
    assert.equal(message_edit.is_stream_editable(message), true);

    override(stream_data, "user_can_move_messages_out_of_channel", () => false);
    assert.equal(message_edit.is_stream_editable(message), false);

    override(current_user, "is_moderator", false);
    assert.equal(message_edit.is_stream_editable(message), false);

    override(realm, "realm_move_messages_between_streams_limit_seconds", 259200);
    message.timestamp = current_timestamp - 60;

    override(stream_data, "user_can_move_messages_out_of_channel", () => true);
    assert.equal(message_edit.is_stream_editable(message), true);

    message.timestamp = current_timestamp - 600000;
    assert.equal(message_edit.is_stream_editable(message), false);

    override(current_user, "is_moderator", true);
    assert.equal(message_edit.is_stream_editable(message), true);
});

run_test("time limits use the server's clock", ({override}) => {
    override(realm, "realm_allow_message_editing", true);
    override(realm, "realm_message_content_edit_limit_seconds", 600);
    override(realm, "realm_move_messages_within_stream_limit_seconds", 600);
    override(realm, "realm_move_messages_between_streams_limit_seconds", 600);
    override(current_user, "is_moderator", false);
    override(stream_data, "is_stream_archived_by_id", () => false);
    override(stream_data, "is_empty_topic_only_channel", () => false);
    override(stream_data, "get_sub_by_id", () => ({}));
    override(stream_data, "user_can_move_messages_within_channel", () => true);
    override(stream_data, "user_can_move_messages_out_of_channel", () => true);

    const message = {
        sent_by_me: true,
        submessages: [],
        type: "stream",
        stream_id: 1,
        timestamp: 5000,
    };

    // The server sent the message 50 seconds ago, by its clock, which
    // is an hour behind the client's.
    clock.setSystemTime((5050 + 3600) * 1000);
    server_time.update_offset(5050, server_time.get_request_start());
    assert.equal(is_content_editable(message), true);
    assert.equal(message_edit.is_topic_editable(message), true);
    assert.equal(message_edit.is_stream_editable(message), true);
    assert.equal(message_edit.remaining_content_edit_time(message), 550);
    assert.equal(message_edit.remaining_message_move_time(message), 550);

    // The server sent the message 650 seconds ago, by its clock, which
    // is an hour ahead of the client's.
    clock.setSystemTime((5650 - 3600) * 1000);
    server_time.update_offset(5650, server_time.get_request_start());
    assert.equal(is_content_editable(message), false);
    assert.equal(message_edit.is_topic_editable(message), false);
    assert.equal(message_edit.is_stream_editable(message), false);
    assert.equal(message_edit.remaining_content_edit_time(message), 0);
    assert.equal(message_edit.remaining_message_move_time(message), 0);

    server_time.clear_for_testing();
    clock.reset();
});

run_test("stream_and_topic_exist_in_edit_history", () => {
    // A message with no edit history should always return false;
    // the message's current stream_id and topic are not compared
    // to the stream_id and topic parameters.
    const message_no_edits = {
        stream_id: 1,
        type: "stream",
        topic: "topic match",
    };
    assert.equal(
        message_edit.stream_and_topic_exist_in_edit_history(message_no_edits, 2, "no match"),
        false,
    );
    assert.equal(
        message_edit.stream_and_topic_exist_in_edit_history(message_no_edits, 1, "topic match"),
        false,
    );

    // A non-stream message (object has no stream_id or topic)
    // with content edit history, should return false.
    const private_message = {
        edit_history: [{prev_content: "content edit to direct message"}],
    };
    assert.equal(
        message_edit.stream_and_topic_exist_in_edit_history(private_message, 1, "topic match"),
        false,
    );

    // A stream message with only content edits should return false,
    // even if the message's current stream_id and topic are a match.
    const message_content_edit = {
        stream_id: 1,
        type: "stream",
        topic: "topic match",
        edit_history: [{prev_content: "content edit"}],
    };
    assert.equal(
        message_edit.stream_and_topic_exist_in_edit_history(message_content_edit, 1, "topic match"),
        false,
    );

    const message_stream_edit = {
        stream_id: 6,
        type: "stream",
        topic: "topic match",
        edit_history: [{stream: 6, prev_stream: 1}],
    };
    assert.equal(
        message_edit.stream_and_topic_exist_in_edit_history(message_stream_edit, 2, "topic match"),
        false,
    );
    assert.equal(
        message_edit.stream_and_topic_exist_in_edit_history(message_stream_edit, 1, "topic match"),
        true,
    );

    const message_topic_edit = {
        stream_id: 1,
        type: "stream",
        topic: "final topic",
        edit_history: [{topic: "final topic", prev_topic: "topic match"}],
    };
    assert.equal(
        message_edit.stream_and_topic_exist_in_edit_history(message_topic_edit, 1, "no match"),
        false,
    );
    assert.equal(
        message_edit.stream_and_topic_exist_in_edit_history(message_topic_edit, 1, "topic match"),
        true,
    );

    const message_many_edits = {
        stream_id: 6,
        type: "stream",
        topic: "final topic",
        edit_history: [
            {stream: 6, prev_stream: 5},
            {prev_content: "content only edit"},
            {topic: "final topic", prev_topic: "topic match"},
            {stream: 5, prev_stream: 1},
        ],
    };
    assert.equal(
        message_edit.stream_and_topic_exist_in_edit_history(message_many_edits, 1, "no match"),
        false,
    );
    assert.equal(
        message_edit.stream_and_topic_exist_in_edit_history(message_many_edits, 2, "topic match"),
        false,
    );
    assert.equal(
        message_edit.stream_and_topic_exist_in_edit_history(message_many_edits, 1, "topic match"),
        true,
    );

    // When the topic and stream_id exist in the message's edit history
    // individually, but not together in a historical state, it should return false.
    const message_no_historical_match = {
        stream_id: 6,
        type: "stream",
        topic: "final topic",
        edit_history: [
            {stream: 6, prev_stream: 1}, // stream matches, topic does not
            {stream: 1, prev_stream: 5}, // neither match
            {topic: "final topic", prev_topic: "topic match"}, // topic matches, stream does not
        ],
    };
    assert.equal(
        message_edit.stream_and_topic_exist_in_edit_history(
            message_no_historical_match,
            1,
            "topic match",
        ),
        false,
    );
});

run_test("update_preview_embeds", ({override}) => {
    const content = "http://example.com/";
    const rendered_content = "<p>message with an embed</p>";
    const $row = $.create("message row being edited");
    const $message_edit_content = $.create("textarea.message_edit_content");
    $message_edit_content.set_closest_results("div.message_row", $row);
    message_edit.currently_editing_messages.set(17, $message_edit_content);

    override(realm, "realm_default_code_block_language", "python");
    const applied_to = [];
    override(
        compose_ui,
        "apply_preview_embeds",
        ($preview_container, _content, _rendered_content, default_code_block_language) => {
            applied_to.push([$preview_container.selector, default_code_block_language]);
        },
    );

    $message_edit_content.val("http://example.com/ edited");
    message_edit.update_preview_embeds(content, rendered_content);
    assert.equal(applied_to.length, 0);

    $message_edit_content.val(content);
    message_edit.update_preview_embeds(content, rendered_content);
    assert.deepEqual(applied_to, [["message row being edited", "python"]]);

    message_edit.currently_editing_messages.clear();
});

run_test("timer_text", () => {
    const timer_text = message_edit.timer_text;
    const minute = 60;
    const hour = 60 * minute;
    const day = 24 * hour;

    assert.equal(timer_text(7), "translated: 7 sec to edit");
    assert.equal(timer_text(59), "translated: 55 sec to edit");
    assert.equal(timer_text(minute), "translated: 1 min to edit");
    assert.equal(timer_text(hour - 1), "translated: 59 min to edit");
    assert.equal(timer_text(hour), "translated: 1 hr to edit");
    assert.equal(timer_text(hour + minute - 1), "translated: 1 hr to edit");
    assert.equal(timer_text(day - 1), "translated: 23 hr and 59 min to edit");
    assert.equal(timer_text(day), "translated: 1 day to edit");
    assert.equal(timer_text(day + hour - 1), "translated: 1 day to edit");
    assert.equal(timer_text(day + 12 * hour), "translated: 1 day and 12 hr to edit");
    assert.equal(timer_text(7 * day - 1), "translated: 6 days and 23 hr to edit");
});

run_test("get_edit_time_limit_tooltip", () => {
    assert.equal(
        message_edit.get_edit_time_limit_tooltip(30),
        "translated: This organization is configured to restrict editing of message content to 30 seconds after it is sent.",
    );
    assert.equal(
        message_edit.get_edit_time_limit_tooltip(90 * 60),
        "translated: This organization is configured to restrict editing of message content to 90 minutes after it is sent.",
    );
    assert.equal(
        message_edit.get_edit_time_limit_tooltip(60 * 60),
        "translated: This organization is configured to restrict editing of message content to 1 hour after it is sent.",
    );
    assert.equal(
        message_edit.get_edit_time_limit_tooltip(24 * 60 * 60),
        "translated: This organization is configured to restrict editing of message content to 1 day after it is sent.",
    );
    assert.equal(
        message_edit.get_edit_time_limit_tooltip(7 * 24 * 60 * 60),
        "translated: This organization is configured to restrict editing of message content to 7 days after it is sent.",
    );
});

run_test("handle_inline_topic_edit_keydown ignores IME Escape and Enter", ({override}) => {
    const $recipient_row = $.create("recipient-row");
    const $message_header = $.create("message-header");
    $message_header.addClass("sticky_header");
    $recipient_row.set_find_results(".message_header", $message_header);
    const $form = $.create("topic-edit-form");
    const $inline_input = $.create("inline-topic-edit-input");
    $form.set_find_results("input.inline_topic_edit", $inline_input);
    $form.set_closest_results(".recipient_row", $recipient_row);
    $recipient_row.set_find_results("input.inline_topic_edit", $inline_input);
    $inline_input.val("existing topic");
    $inline_input.trigger("focus");

    let ended = false;
    override(message_lists, "current", {
        view: {sticky_recipient_message_id: 42},
        get: () => ({type: "stream", topic: "existing topic"}),
        hide_edit_topic_on_recipient_row() {
            ended = true;
        },
    });

    const make_keydown = (key, {isComposing = false, keyCode = 13} = {}) => {
        let prevented = false;
        let stopped = false;
        return {
            key,
            originalEvent: {isComposing, keyCode},
            preventDefault() {
                prevented = true;
            },
            stopPropagation() {
                stopped = true;
            },
            is_prevented: () => prevented,
            is_stopped: () => stopped,
        };
    };

    const typeahead = Object.create(bootstrap_typeahead.Typeahead.prototype);
    typeahead.in_ime_composition = true;
    typeahead.ignore_next_enter_for_selection = false;
    typeahead.ignore_enter_timer = undefined;
    typeahead.shown = false;
    typeahead.lookup = () => {};

    const ime_escape = make_keydown("Escape", {isComposing: true, keyCode: 27});
    message_edit.handle_inline_topic_edit_keydown($form, typeahead, ime_escape);
    assert.ok(ime_escape.is_stopped());
    assert.ok(!ime_escape.is_prevented());

    typeahead.in_ime_composition = false;
    const ime_enter_229 = make_keydown("Enter", {isComposing: false, keyCode: 229});
    message_edit.handle_inline_topic_edit_keydown($form, typeahead, ime_enter_229);
    assert.ok(ime_enter_229.is_stopped());
    assert.ok(!ime_enter_229.is_prevented());
    assert.ok(!ended);

    // Post-compositionend confirming Enter (isComposing: false, keyCode: 13)
    // must prevent native form submission without prematurely saving even when
    // typeahead.shown is false.
    typeahead.compositionstart();
    typeahead.compositionend();
    assert.ok(typeahead.ignore_next_enter_for_selection);
    const confirming_enter = make_keydown("Enter", {isComposing: false, keyCode: 13});
    message_edit.handle_inline_topic_edit_keydown($form, typeahead, confirming_enter);
    assert.ok(confirming_enter.is_stopped());
    assert.ok(confirming_enter.is_prevented());
    assert.ok(!ended);

    // After the immediate turn clears ignore_next_enter_for_selection,
    // an intentional Enter saves/closes inline topic editing.
    clock.tick(0);
    assert.ok(!typeahead.ignore_next_enter_for_selection);
    const intentional_enter = make_keydown("Enter", {isComposing: false, keyCode: 13});
    message_edit.handle_inline_topic_edit_keydown($form, typeahead, intentional_enter);
    assert.ok(intentional_enter.is_stopped());
    assert.ok(intentional_enter.is_prevented());
    assert.ok(ended);

    // Outside IME composition, Escape calls preventDefault and exits inline topic edit.
    $(".topic_edit").set_find_results(":focus", []);
    const real_escape = make_keydown("Escape", {isComposing: false, keyCode: 27});
    message_edit.handle_inline_topic_edit_keydown($form, typeahead, real_escape);
    assert.ok(real_escape.is_stopped());
    assert.ok(real_escape.is_prevented());
});
