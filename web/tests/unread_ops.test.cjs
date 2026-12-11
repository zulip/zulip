"use strict";

const assert = require("node:assert/strict");

const {make_stream} = require("./lib/example_stream.cjs");
const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

mock_esm("../src/desktop_notifications", {close_notification: noop});
const feedback_widget = mock_esm("../src/feedback_widget");
const message_flags = mock_esm("../src/message_flags", {send_read: noop});
const unread_ui = mock_esm("../src/unread_ui", {
    hide_unread_banner: noop,
    update_unread_counts: noop,
});
const recent_view_ui = mock_esm("../src/recent_view_ui");

const {Filter} = zrequire("filter");
const message_lists = zrequire("message_lists");
const message_store = zrequire("message_store");
const {get_topic_key} = zrequire("recent_view_util");
const stream_data = zrequire("stream_data");
const unread = zrequire("unread");
const unread_ops = zrequire("unread_ops");

run_test("get_message_count_text", () => {
    unread.set_old_unreads_missing_for_tests(true);
    assert.equal(
        unread_ops.get_message_count_text(5),
        "translated: 5+ messages will be marked as read.",
    );
    assert.equal(
        unread_ops.get_message_count_text(1),
        "translated: 1+ messages will be marked as read.",
    );

    unread.set_old_unreads_missing_for_tests(false);
    assert.equal(
        unread_ops.get_message_count_text(5),
        "translated: 5 messages will be marked as read.",
    );
    assert.equal(
        unread_ops.get_message_count_text(1),
        "translated: 1 message will be marked as read.",
    );
});

const stream_id = 7;
const dm_user_ids_string = "5";

function track_unread_stream_message(id, topic) {
    unread.process_unread_message({
        id,
        type: "stream",
        stream_id,
        topic,
        unread: true,
        mentioned: false,
        mentioned_me_directly: false,
    });
}

function track_unread_direct_message(id) {
    unread.process_unread_message({
        id,
        type: "private",
        user_ids_string: dm_user_ids_string,
        unread: true,
        mentioned: false,
        mentioned_me_directly: false,
    });
}

run_test("process_read_messages_event", ({override}) => {
    unread.declare_bankruptcy();
    // Only the first message was fetched; the others are known to the
    // unread data alone, as with reads on another client of messages
    // older than what this client has loaded.
    const fetched_message = {id: 101, type: "stream", stream_id, topic: "Lunch", unread: true};
    message_store.set_messages_for_tests([{message: fetched_message}]);
    track_unread_stream_message(101, "Lunch");
    track_unread_stream_message(102, "lunch");
    track_unread_stream_message(103, "dinner");
    track_unread_direct_message(104);

    let rerendered_conversation_keys;
    override(recent_view_ui, "bulk_inplace_rerender", (conversation_keys) => {
        rerendered_conversation_keys = conversation_keys;
    });

    // Recent view rerenders each affected conversation once, whether or
    // not its messages were fetched. Message 105 is not unread.
    unread_ops.process_read_messages_event([101, 102, 103, 104, 105]);
    assert.deepEqual(
        rerendered_conversation_keys,
        new Set([
            get_topic_key(stream_id, "lunch"),
            get_topic_key(stream_id, "dinner"),
            dm_user_ids_string,
        ]),
    );
    assert.equal(fetched_message.unread, false);
    assert.equal(unread.get_unread_message_count(), 0);

    // Nothing happens for messages that are already read.
    rerendered_conversation_keys = undefined;
    unread_ops.process_read_messages_event([101, 102]);
    assert.equal(rerendered_conversation_keys, undefined);

    // A message tracked without a conversation, as a direct message with
    // no recipients would be, leaves recent view alone.
    unread.process_unread_message({
        id: 106,
        type: "private",
        user_ids_string: "",
        unread: true,
        mentioned: false,
        mentioned_me_directly: false,
    });
    unread_ops.process_read_messages_event([106]);
    assert.equal(rerendered_conversation_keys, undefined);
    assert.equal(unread.get_unread_message_count(), 0);
});

run_test("notify_server_messages_read", ({override}) => {
    // Recent view rerenders each conversation once: the first two messages
    // share a topic, and the last one is already read.
    unread.declare_bankruptcy();
    const messages = [
        {id: 201, type: "stream", stream_id, topic: "Lunch", unread: true},
        {id: 202, type: "stream", stream_id, topic: "lunch", unread: true},
        {id: 203, type: "private", to_user_ids: dm_user_ids_string, unread: true},
        {id: 204, type: "stream", stream_id, topic: "already read", unread: false},
    ];
    track_unread_stream_message(201, "Lunch");
    track_unread_stream_message(202, "lunch");
    track_unread_direct_message(203);

    let rerendered_conversation_keys;
    override(recent_view_ui, "bulk_inplace_rerender", (conversation_keys) => {
        rerendered_conversation_keys = conversation_keys;
    });

    unread_ops.notify_server_messages_read(messages);
    assert.deepEqual(
        rerendered_conversation_keys,
        new Set([get_topic_key(stream_id, "lunch"), dm_user_ids_string]),
    );
    assert.equal(unread.get_unread_message_count(), 0);
});

run_test("mark_as_unread_from_here", ({override}) => {
    override(window, "to_$", () => $("window-stub"));
    let updated_views;
    unread_ops.initialize({
        update_views_filtered_on_message_property(message_ids, property_term_type, property_value) {
            updated_views = {message_ids, property_term_type, property_value};
        },
    });

    unread.declare_bankruptcy();
    stream_data.add_sub_for_tests(make_stream({stream_id, name: "Food", subscribed: true}));
    const unsubscribed_stream_id = 8;
    stream_data.add_sub_for_tests(
        make_stream({stream_id: unsubscribed_stream_id, name: "Other", subscribed: false}),
    );
    const messages = [
        {id: 301, type: "stream", stream_id, topic: "Lunch", unread: false},
        {id: 302, type: "stream", stream_id, topic: "Lunch", unread: true},
        {id: 303, type: "stream", stream_id: unsubscribed_stream_id, topic: "Lunch", unread: false},
        {
            id: 304,
            type: "stream",
            stream_id,
            topic: "Lunch",
            unread: false,
            mentioned: true,
            mentioned_me_directly: true,
        },
        {id: 305, type: "private", display_recipient: [{id: 5}], unread: false},
        {
            id: 305.01,
            type: "stream",
            stream_id,
            topic: "Lunch",
            unread: false,
            locally_echoed: true,
        },
    ];
    message_store.set_messages_for_tests(messages.map((message) => ({message})));
    track_unread_stream_message(302, "Lunch");

    let reading_prevented = false;
    message_lists.set_current({
        data: {
            filter: new Filter([{operator: "in", operand: "home"}]),
            fetch_status: {has_found_newest: () => true},
        },
        prevent_reading() {
            reading_prevented = true;
        },
        can_mark_messages_read: () => !reading_prevented,
        has_unread_messages: () => unread.get_unread_message_count() > 0,
        all_messages: () => messages,
    });
    const rows_shown_as_unread = new Set();
    message_lists.rendered_message_lists.set(1, {
        view: {
            show_messages_as_unread(message_ids) {
                for (const message_id of message_ids) {
                    rows_shown_as_unread.add(message_id);
                }
            },
            show_message_as_read(message) {
                rows_shown_as_unread.delete(message.id);
            },
        },
    });
    let sent_messages;
    override(message_flags, "send_unread", (messages) => {
        sent_messages = messages;
    });
    let feedback;
    override(feedback_widget, "show", (opts) => {
        feedback = opts;
    });
    override(recent_view_ui, "complete_rerender", noop);
    override(recent_view_ui, "bulk_inplace_rerender", noop);
    override(unread_ui, "notify_messages_remain_unread", noop);

    // We mark messages as unread locally right away, skipping
    // messages that are already unread, not sent yet, or in channels
    // we're not subscribed to.
    unread_ops.mark_as_unread_from_here(301);
    assert.ok(reading_prevented);
    assert.deepEqual(
        sent_messages.map((message) => message.id),
        [301, 304, 305],
    );
    assert.deepEqual(
        unread.get_unread_message_ids([301, 302, 303, 304, 305]),
        [301, 302, 304, 305],
    );
    assert.deepEqual(
        messages.map((message) => message.unread),
        [true, true, false, true, true, false],
    );
    assert.deepEqual([...unread.unread_mentions_counter], [304]);
    assert.equal(unread.num_unread_for_user_ids_string(dm_user_ids_string), 1);
    assert.deepEqual([...rows_shown_as_unread], [301, 304, 305]);
    assert.deepEqual(updated_views, {
        message_ids: [301, 304, 305],
        property_term_type: "is-unread",
        property_value: true,
    });
    assert.equal(feedback.title_text, "translated: Skipped unsubscribed channels");

    // Nothing else happens if every message is in an unsubscribed channel.
    const marked_unread_messages = sent_messages;
    sent_messages = undefined;
    updated_views = undefined;
    feedback = undefined;
    unread_ops.mark_as_unread_from_here(303);
    assert.equal(sent_messages, undefined);
    assert.equal(updated_views, undefined);
    assert.equal(feedback.title_text, "translated: Skipped unsubscribed channels");

    // If the server rejects the change, we mark those messages read
    // again, and tell the user.
    unread_ops.revert_mark_as_unread(marked_unread_messages);
    assert.deepEqual(unread.get_unread_message_ids([301, 302, 303, 304, 305]), [302]);
    assert.deepEqual(
        messages.map((message) => message.unread),
        [false, true, false, false, false, false],
    );
    assert.deepEqual([...unread.unread_mentions_counter], []);
    assert.equal(unread.num_unread_for_user_ids_string(dm_user_ids_string), 0);
    assert.deepEqual([...rows_shown_as_unread], []);
    assert.deepEqual(updated_views, {
        message_ids: [301, 304, 305],
        property_term_type: "is-unread",
        property_value: false,
    });
    assert.equal(feedback.title_text, "translated: Could not mark messages as unread");
    const $feedback_content = $.create("feedback-content-stub");
    feedback.populate($feedback_content);
    assert.equal(
        $feedback_content.text(),
        "translated: The messages have been marked as read again.",
    );

    // There's nothing to undo if the user has since marked them all as
    // read.
    feedback = undefined;
    unread_ops.revert_mark_as_unread([]);
    assert.equal(feedback, undefined);

    message_lists.rendered_message_lists.delete(1);
    message_lists.set_current(undefined);
});
