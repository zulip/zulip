"use strict";

const assert = require("node:assert/strict");

const {clock, mock_esm, with_overrides, zrequire} = require("./lib/namespace.cjs");
const {noop, run_test} = require("./lib/test.cjs");
const blueslip = require("./lib/zblueslip.cjs");

const channel = mock_esm("../src/channel", {
    xhr_error_is_transient: (xhr) => xhr.status === 0 || xhr.status >= 500,
});
const message_live_update = mock_esm("../src/message_live_update");

mock_esm("../src/starred_messages", {
    add() {},
    get_count: () => 5,
    get_starred_msg_ids: () => [1, 2, 3, 4, 5],
    remove() {},
});
mock_esm("../src/left_sidebar_navigation_area", {
    update_starred_count() {},
});

const message_flags = zrequire("message_flags");
const message_store = zrequire("message_store");
const retry_backoff = zrequire("retry_backoff");
const starred_messages_ui = zrequire("starred_messages_ui");
const {initialize_user_settings} = zrequire("user_settings");

initialize_user_settings({user_settings: {}});

function capture_read_flag_requests(override) {
    const requests = [];
    override(channel, "post", (opts) => {
        requests.push(opts);
    });
    return {
        requests,
        sent_requests: () => requests.map((opts) => `${opts.data.op} ${opts.data.messages}`),
    };
}

function capture_retry_backoff_attempts(override_rewire) {
    const backoff_attempts = [];
    override_rewire(retry_backoff, "get_retry_backoff_seconds", (_xhr, attempts) => {
        backoff_attempts.push(attempts);
        return 10;
    });
    return backoff_attempts;
}

run_test("starred", ({override}) => {
    const message = {
        id: 50,
    };
    let ui_updated;

    override(message_live_update, "update_starred_view", () => {
        ui_updated = true;
    });

    let posted_data;

    override(channel, "post", (opts) => {
        assert.equal(opts.url, "/json/messages/flags");
        posted_data = opts.data;
    });

    starred_messages_ui.toggle_starred_and_update_server(message);

    assert.ok(ui_updated);

    assert.deepEqual(posted_data, {
        messages: "[50]",
        flag: "starred",
        op: "add",
    });

    assert.deepEqual(message, {
        id: 50,
        starred: true,
    });

    ui_updated = false;

    starred_messages_ui.toggle_starred_and_update_server(message);

    assert.ok(ui_updated);

    assert.deepEqual(posted_data, {
        messages: "[50]",
        flag: "starred",
        op: "remove",
    });

    assert.deepEqual(message, {
        id: 50,
        starred: false,
    });
});

run_test("starring local echo", () => {
    // verify early return for locally echoed message
    const locally_echoed_message = {
        id: 51,
        starred: false,
        locally_echoed: true,
    };

    starred_messages_ui.toggle_starred_and_update_server(locally_echoed_message);

    // message_live_update.update_starred_view not called

    // channel post request not made

    // starred flag unchanged
    assert.deepEqual(locally_echoed_message, {
        id: 51,
        locally_echoed: true,
        starred: false,
    });
});

run_test("unstar_all", ({override}) => {
    // Way to capture posted info in every request
    let posted_data;
    override(channel, "post", (opts) => {
        assert.equal(opts.url, "/json/messages/flags");
        posted_data = opts.data;
    });

    // we've set get_starred_msg_ids to return [1, 2, 3, 4, 5]
    const expected_data = {messages: "[1,2,3,4,5]", flag: "starred", op: "remove"};

    message_flags.unstar_all_messages();

    assert.deepEqual(posted_data, expected_data);
});

run_test("unstar_all_in_topic", ({override}) => {
    // Way to capture posted info in every request
    let channel_post_opts;
    let channel_get_opts;

    override(channel, "get", (opts) => {
        assert.equal(opts.url, "/json/messages");
        channel_get_opts = opts;
        opts.success({
            messages: [{id: 2}, {id: 3}, {id: 5}],
        });
    });

    override(channel, "post", (opts) => {
        assert.equal(opts.url, "/json/messages/flags");
        channel_post_opts = opts;
    });

    message_flags.unstar_all_messages_in_topic(20, "topic");

    assert.deepEqual(channel_get_opts.data, {
        anchor: "newest",
        num_before: 1000,
        num_after: 0,
        narrow: JSON.stringify([
            {operator: "channel", operand: 20},
            {operator: "topic", operand: "topic"},
            {operator: "is", operand: "starred"},
        ]),
        allow_empty_topic_name: true,
    });

    assert.deepEqual(channel_post_opts.data, {
        messages: "[2,3,5]",
        flag: "starred",
        op: "remove",
    });
});

run_test("read", ({override}) => {
    // Way to capture posted info in every request
    let channel_post_opts;
    override(channel, "post", (opts) => {
        channel_post_opts = opts;
    });

    // For testing purpose limit the batch size value to 5 instead of 1000
    function send_read(messages) {
        with_overrides(({override_rewire}) => {
            override_rewire(message_flags, "_unread_batch_size", 5);
            message_flags.send_read(messages);
        });
    }

    let msgs_to_flag_read = [
        {locally_echoed: false, id: 1},
        {locally_echoed: false, id: 2},
        {locally_echoed: false, id: 3},
        {locally_echoed: false, id: 4},
        {locally_echoed: false, id: 5},
        {locally_echoed: false, id: 6},
        {locally_echoed: false, id: 7},
    ];
    send_read(msgs_to_flag_read);
    assert.deepEqual(channel_post_opts, {
        url: "/json/messages/flags",
        data: {
            messages: "[1,2,3,4,5]",
            op: "add",
            flag: "read",
        },
        timeout: 90 * 1000,
        suppress_rate_limit_banner: true,
        success: channel_post_opts.success,
        error: channel_post_opts.error,
        complete: channel_post_opts.complete,
    });

    // Mock successful flagging of ids
    let success_response_data = {
        messages: [1, 2, 3, 4, 5],
    };
    channel_post_opts.success(success_response_data);
    clock.runAll();
    assert.deepEqual(channel_post_opts, {
        url: "/json/messages/flags",
        data: {
            messages: "[6,7]",
            op: "add",
            flag: "read",
        },
        timeout: 90 * 1000,
        suppress_rate_limit_banner: true,
        success: channel_post_opts.success,
        error: channel_post_opts.error,
        complete: channel_post_opts.complete,
    });
    success_response_data = {
        messages: [6, 7],
    };
    channel_post_opts.success(success_response_data);

    // Don't flag locally echoed messages as read
    const local_msg_1 = {locally_echoed: true, id: 1};
    const local_msg_2 = {locally_echoed: true, id: 2};
    msgs_to_flag_read = [
        local_msg_1,
        local_msg_2,
        {locally_echoed: false, id: 3},
        {locally_echoed: false, id: 4},
        {locally_echoed: false, id: 5},
        {locally_echoed: false, id: 6},
        {locally_echoed: false, id: 7},
    ];
    send_read(msgs_to_flag_read);
    assert.deepEqual(channel_post_opts, {
        url: "/json/messages/flags",
        data: {
            messages: "[3,4,5,6,7]",
            op: "add",
            flag: "read",
        },
        timeout: 90 * 1000,
        suppress_rate_limit_banner: true,
        success: channel_post_opts.success,
        error: channel_post_opts.error,
        complete: channel_post_opts.complete,
    });

    // Messages still not acked yet
    // Mock successful flagging of ids
    success_response_data = {
        messages: [3, 4, 5, 6, 7],
    };
    channel_post_opts.success(success_response_data);
    clock.tick(1100);

    // Mark them non-local
    local_msg_1.locally_echoed = false;
    local_msg_2.locally_echoed = false;
    clock.runAll();

    // Former locally echoed messages flagging retried
    assert.deepEqual(channel_post_opts, {
        url: "/json/messages/flags",
        data: {
            messages: "[1,2]",
            op: "add",
            flag: "read",
        },
        timeout: 90 * 1000,
        suppress_rate_limit_banner: true,
        success: channel_post_opts.success,
        error: channel_post_opts.error,
        complete: channel_post_opts.complete,
    });
    channel_post_opts.success({messages: [1, 2]});

    msgs_to_flag_read = [1, 2, 3, 4, 5];
    message_flags.mark_as_read(msgs_to_flag_read);
    assert.deepEqual(channel_post_opts, {
        url: "/json/messages/flags",
        data: {
            messages: "[1,2,3,4,5]",
            op: "add",
            flag: "read",
        },
        timeout: 90 * 1000,
        complete: channel_post_opts.complete,
    });
    channel_post_opts.complete();

    clock.reset();
});

run_test("read_empty_data", ({override}) => {
    // Way to capture posted info in every request
    let channel_post_opts;
    override(channel, "post", (opts) => {
        channel_post_opts = opts;
    });

    // For testing purpose limit the batch size value to 5 instead of 1000
    function send_read(messages) {
        with_overrides(({override_rewire}) => {
            override_rewire(message_flags, "_unread_batch_size", 5);
            message_flags.send_read(messages);
        });
    }

    // send read to obtain success callback
    send_read([{locally_echoed: false, id: 1}]);

    // verify early return on empty data
    const success_callback = channel_post_opts.success;
    channel_post_opts = {};
    let empty_data;
    success_callback(empty_data);
    assert.deepEqual(channel_post_opts, {});
    empty_data = {messages: undefined};
    success_callback(empty_data);
    assert.deepEqual(channel_post_opts, {});
});

run_test("read flag changes are sent in order", ({override}) => {
    const {requests, sent_requests} = capture_read_flag_requests(override);
    const msg_1 = {id: 1};
    const msg_2 = {id: 2};
    const msg_3 = {id: 3};

    clock.tick(2000);
    message_flags.send_read([msg_1, msg_2]);
    assert.deepEqual(sent_requests(), ["add [1,2]"]);

    // Nothing else is sent while a request is in flight.
    message_flags.send_unread([msg_2, msg_3]);
    message_flags.send_read([msg_3]);
    clock.runAll();
    assert.deepEqual(sent_requests(), ["add [1,2]"]);

    // Message 2 was marked unread after the first request was sent,
    // so that change gets sent next. Message 3 was marked read before
    // its unread change was sent, so only the read change is sent.
    requests.at(-1).success();
    assert.deepEqual(sent_requests(), ["add [1,2]", "remove [2]"]);

    // We throttle the next request.
    requests.at(-1).success();
    clock.tick(999);
    assert.equal(requests.length, 2);
    clock.tick(1);
    assert.deepEqual(sent_requests(), ["add [1,2]", "remove [2]", "add [3]"]);
    requests.at(-1).success();
    clock.runAll();
    assert.equal(requests.length, 3);
});

run_test("read flag requests with a 401 error", ({override}) => {
    const {requests, sent_requests} = capture_read_flag_requests(override);
    const msg_1 = {id: 1};
    const msg_2 = {id: 2};

    // channel doesn't call our error handler for a 401. We send those
    // changes again with the next change, and not before.
    clock.tick(2000);
    message_flags.send_read([msg_1]);
    requests.at(-1).complete({status: 401});
    clock.runAll();
    assert.deepEqual(sent_requests(), ["add [1]"]);
    message_flags.send_unread([msg_2]);
    assert.deepEqual(sent_requests(), ["add [1]", "add [1]"]);

    // Other responses don't affect the request we send after them.
    clock.tick(1000);
    const request = requests.at(-1);
    request.success();
    request.complete({status: 200});
    message_flags.send_read([msg_1]);
    clock.runAll();
    assert.deepEqual(sent_requests(), ["add [1]", "add [1]", "remove [2]"]);
    requests.at(-1).success();
    clock.runAll();
    assert.deepEqual(sent_requests().slice(3), ["add [1]"]);
    requests.at(-1).success();
});

run_test("read flag request errors", ({override, override_rewire}) => {
    const {requests, sent_requests} = capture_read_flag_requests(override);
    const backoff_attempts = capture_retry_backoff_attempts(override_rewire);
    const msg_1 = {id: 1};
    const msg_2 = {id: 2};

    // We retry with backoff while we're offline, or the server is down
    // or rate-limiting us.
    clock.tick(2000);
    message_flags.send_read([msg_1]);
    requests.at(-1).error({status: 0});
    clock.tick(10000);
    requests.at(-1).error({status: 502});
    clock.tick(10000);
    requests.at(-1).error({status: 429});
    clock.tick(10000);
    assert.deepEqual(sent_requests(), ["add [1]", "add [1]", "add [1]", "add [1]"]);
    assert.deepEqual(backoff_attempts, [0, 1, 2]);

    // If the user changes a message again while its request is in
    // flight, only the newer change is retried.
    message_flags.send_unread([msg_1]);
    requests.at(-1).error({status: 0});
    clock.tick(9999);
    assert.equal(requests.length, 4);
    clock.tick(1);
    assert.deepEqual(sent_requests().slice(4), ["remove [1]"]);

    // When the user makes another change, we retry right away.
    requests.at(-1).error({status: 0});
    message_flags.send_read([msg_2]);
    clock.tick(1000);
    assert.deepEqual(sent_requests().slice(4), ["remove [1]", "remove [1]"]);
    requests.at(-1).success();
    clock.runAll();
    assert.deepEqual(sent_requests().slice(4), ["remove [1]", "remove [1]", "add [2]"]);
    requests.at(-1).success();
    assert.deepEqual(backoff_attempts, [0, 1, 2, 3, 4]);

    // But when the server is rate-limiting us, we wait as long as it
    // asked us to.
    clock.tick(1000);
    message_flags.send_unread([msg_2]);
    requests.at(-1).error({status: 429});
    message_flags.send_unread([msg_1]);
    clock.tick(9999);
    assert.equal(requests.length, 8);
    clock.tick(1);
    assert.deepEqual(sent_requests().slice(7), ["remove [2]", "remove [2,1]"]);
    requests.at(-1).success();

    // The backoff starts over after a request succeeds.
    clock.tick(1000);
    message_flags.send_read([msg_1]);
    requests.at(-1).error({status: 0});
    assert.deepEqual(backoff_attempts, [0, 1, 2, 3, 4, 0, 0]);
    clock.tick(10000);
    requests.at(-1).success();
    clock.runAll();
    assert.equal(requests.length, 11);
});

run_test("read flag requests retry when back online", ({override, override_rewire}) => {
    const {requests, sent_requests} = capture_read_flag_requests(override);
    const backoff_attempts = capture_retry_backoff_attempts(override_rewire);
    let on_online;
    override(window, "addEventListener", (event_name, f) => {
        assert.equal(event_name, "online");
        on_online = f;
    });
    message_flags.initialize({on_unread_rejected: noop});
    const msg_1 = {id: 1};

    clock.tick(2000);
    message_flags.send_read([msg_1]);
    requests.at(-1).error({status: 0});
    clock.tick(10000);
    requests.at(-1).error({status: 0});
    assert.deepEqual(backoff_attempts, [0, 1]);

    // Coming back online retries right away, and starts the backoff
    // over, instead of waiting for the retry we had scheduled.
    clock.tick(1000);
    on_online();
    assert.equal(requests.length, 3);
    requests.at(-1).error({status: 0});
    assert.deepEqual(backoff_attempts, [0, 1, 0]);
    clock.tick(9999);
    assert.equal(requests.length, 3);
    clock.tick(1);
    assert.equal(requests.length, 4);
    requests.at(-1).success();
    clock.runAll();
    assert.deepEqual(sent_requests(), ["add [1]", "add [1]", "add [1]", "add [1]"]);

    // There's nothing to send if nothing failed.
    on_online();
    clock.runAll();
    assert.equal(requests.length, 4);

    // We still wait as long as a rate limit asked us to.
    clock.tick(1000);
    message_flags.send_unread([msg_1]);
    requests.at(-1).error({status: 429});
    on_online();
    clock.tick(9999);
    assert.equal(requests.length, 5);
    clock.tick(1);
    assert.equal(requests.length, 6);
    requests.at(-1).success();
});

run_test("read flag changes rejected by the server", ({override, override_rewire}) => {
    const {requests, sent_requests} = capture_read_flag_requests(override);
    const backoff_attempts = capture_retry_backoff_attempts(override_rewire);
    const msg_1 = {id: 1};
    const msg_2 = {id: 2};

    // Retrying won't help, so we drop the rejected change, and send
    // the rest.
    clock.tick(2000);
    message_flags.send_read([msg_1]);
    message_flags.send_unread([msg_2]);
    clock.runAll();
    assert.deepEqual(sent_requests(), ["add [1]"]);
    blueslip.expect("error", "Failed to mark messages as read");
    requests.at(-1).error({status: 400, responseText: "{}"});
    clock.runAll();
    assert.deepEqual(sent_requests(), ["add [1]", "remove [2]"]);

    // The backoff starts over after a request is rejected.
    requests.at(-1).error({status: 0});
    clock.tick(10000);
    blueslip.expect("error", "Failed to mark messages as unread");
    requests.at(-1).error({status: 400, responseText: "{}"});
    clock.tick(1000);
    message_flags.send_read([msg_1]);
    requests.at(-1).error({status: 0});
    assert.deepEqual(backoff_attempts, [0, 0]);
    clock.tick(10000);
    requests.at(-1).success();
    clock.runAll();
    assert.deepEqual(sent_requests(), [
        "add [1]",
        "remove [2]",
        "remove [2]",
        "add [1]",
        "add [1]",
    ]);
});

run_test("rejected unread changes", ({override}) => {
    const {requests, sent_requests} = capture_read_flag_requests(override);
    override(window, "addEventListener", noop);
    const rejected_messages = [];
    message_flags.initialize({
        on_unread_rejected(messages) {
            rejected_messages.push(...messages);
        },
    });
    const msg_1 = {id: 1};
    const msg_2 = {id: 2};

    // When the server rejects marking messages as unread, we undo that
    // locally, except for messages the user has marked read again since.
    clock.tick(2000);
    message_flags.send_unread([msg_1, msg_2]);
    message_flags.send_read([msg_2]);
    blueslip.expect("error", "Failed to mark messages as unread");
    requests.at(-1).error({status: 400, responseText: "{}"});
    assert.deepEqual(rejected_messages, [msg_1]);
    clock.runAll();
    assert.deepEqual(sent_requests(), ["remove [1,2]", "add [2]"]);
    requests.at(-1).success();

    // Rejected read changes aren't undone.
    clock.tick(1000);
    message_flags.send_read([msg_1]);
    blueslip.expect("error", "Failed to mark messages as read");
    requests.at(-1).error({status: 400, responseText: "{}"});
    assert.deepEqual(sent_requests(), ["remove [1,2]", "add [2]", "add [1]"]);
    assert.deepEqual(rejected_messages, [msg_1]);
});

run_test("has_newer_read_flag_change", ({override, override_rewire}) => {
    const {requests} = capture_read_flag_requests(override);
    capture_retry_backoff_attempts(override_rewire);
    const msg_1 = {id: 1};
    const msg_2 = {id: 2};
    message_store.set_messages_for_tests([{message: msg_1}, {message: msg_2}]);

    // While a request is in flight, the opposite change for the same
    // message is older than the one in the request.
    clock.tick(2000);
    message_flags.send_read([msg_1]);
    assert.ok(message_flags.has_newer_read_flag_change(1, "remove"));
    assert.ok(!message_flags.has_newer_read_flag_change(1, "add"));
    assert.ok(!message_flags.has_newer_read_flag_change(2, "remove"));

    // Changes we haven't sent yet are even newer.
    message_flags.send_unread([msg_1, msg_2]);
    assert.ok(message_flags.has_newer_read_flag_change(1, "add"));
    assert.ok(!message_flags.has_newer_read_flag_change(1, "remove"));
    assert.ok(message_flags.has_newer_read_flag_change(2, "add"));
    assert.ok(!message_flags.has_newer_read_flag_change(3, "add"));

    // That's still the case while we wait to retry a failed request,
    // but not once the server has confirmed or rejected the change.
    requests.at(-1).success();
    clock.tick(1000);
    requests.at(-1).error({status: 0});
    assert.ok(message_flags.has_newer_read_flag_change(1, "add"));
    clock.tick(10000);
    requests.at(-1).success();
    assert.ok(!message_flags.has_newer_read_flag_change(1, "add"));
    assert.ok(!message_flags.has_newer_read_flag_change(2, "add"));

    clock.tick(1000);
    message_flags.send_read([msg_1]);
    assert.ok(message_flags.has_newer_read_flag_change(1, "remove"));
    blueslip.expect("error", "Failed to mark messages as read");
    requests.at(-1).error({status: 400});
    assert.ok(!message_flags.has_newer_read_flag_change(1, "remove"));
    message_store.set_messages_for_tests([]);
});

run_test("bulk read flag updates", ({override, override_rewire}) => {
    const {requests, sent_requests} = capture_read_flag_requests(override);
    capture_retry_backoff_attempts(override_rewire);
    const msg_1 = {id: 1};
    const msg_2 = {id: 2};
    message_store.set_messages_for_tests([{message: msg_1}, {message: msg_2}]);
    const started_updates = [];
    const finish_update = new Map();
    function queue_bulk_update(name, op = "add") {
        message_flags.queue_bulk_read_flag_update(op, (on_finished) => {
            started_updates.push(name);
            finish_update.set(name, on_finished);
        });
    }

    // A bulk update waits for the changes queued before it, including
    // the request in flight.
    clock.tick(2000);
    message_flags.send_read([msg_1]);
    message_flags.send_unread([msg_2]);
    queue_bulk_update("A");
    requests.at(-1).success();
    clock.tick(1000);
    assert.deepEqual(sent_requests(), ["add [1]", "remove [2]"]);
    assert.deepEqual(started_updates, []);
    requests.at(-1).success();
    assert.deepEqual(started_updates, ["A"]);

    // Bulk updates with no changes between them run at the same time,
    // and changes made after one wait until it's done.
    queue_bulk_update("B");
    message_flags.send_read([msg_2]);
    queue_bulk_update("C");
    message_flags.send_unread([msg_1]);
    queue_bulk_update("D");
    assert.deepEqual(started_updates, ["A", "B"]);
    assert.ok(message_flags.has_newer_read_flag_change(1, "add"));
    assert.ok(message_flags.has_newer_read_flag_change(2, "remove"));
    finish_update.get("A")();
    clock.runAll();
    assert.equal(requests.length, 2);
    finish_update.get("B")();
    clock.runAll();
    assert.deepEqual(sent_requests().slice(2), ["add [2]"]);
    assert.deepEqual(started_updates, ["A", "B"]);
    requests.at(-1).success();
    assert.deepEqual(started_updates, ["A", "B", "C"]);
    clock.runAll();
    assert.equal(requests.length, 3);
    finish_update.get("C")();
    clock.runAll();
    assert.deepEqual(sent_requests().slice(3), ["remove [1]"]);
    assert.deepEqual(started_updates, ["A", "B", "C"]);
    requests.at(-1).success();
    assert.deepEqual(started_updates, ["A", "B", "C", "D"]);
    finish_update.get("D")();

    // When a request fails, we retry it before starting the updates
    // after it. A new bulk update makes us retry right away.
    clock.tick(1000);
    message_flags.send_read([msg_1]);
    requests.at(-1).error({status: 0});
    queue_bulk_update("E");
    clock.tick(1000);
    assert.deepEqual(sent_requests().slice(4), ["add [1]", "add [1]"]);
    message_flags.send_unread([msg_1]);
    assert.equal(started_updates.length, 4);
    assert.ok(message_flags.has_newer_read_flag_change(1, "add"));
    requests.at(-1).success();
    assert.deepEqual(started_updates, ["A", "B", "C", "D", "E"]);
    finish_update.get("E")();
    clock.runAll();
    assert.deepEqual(sent_requests().slice(6), ["remove [1]"]);
    requests.at(-1).success();

    // Rejected changes don't hold up the bulk updates after them.
    clock.tick(1000);
    message_flags.send_read([msg_2]);
    queue_bulk_update("F");
    blueslip.expect("error", "Failed to mark messages as read");
    requests.at(-1).error({status: 400});
    assert.deepEqual(started_updates.slice(5), ["F"]);
    finish_update.get("F")();

    // A bulk update waits for the ones in progress if they make the
    // opposite change.
    queue_bulk_update("G", "add");
    queue_bulk_update("H", "remove");
    queue_bulk_update("I", "remove");
    assert.deepEqual(started_updates.slice(6), ["G"]);
    finish_update.get("G")();
    assert.deepEqual(started_updates.slice(6), ["G", "H", "I"]);
    finish_update.get("H")();
    finish_update.get("I")();

    // Sending no changes doesn't hold up the bulk updates after it.
    message_flags.send_read([]);
    queue_bulk_update("J");
    assert.deepEqual(started_updates.slice(9), ["J"]);
    finish_update.get("J")();
    message_store.set_messages_for_tests([]);
});

run_test("collapse_and_uncollapse", ({override}) => {
    // Way to capture posted info in every request
    let channel_post_opts;
    override(channel, "post", (opts) => {
        channel_post_opts = opts;
    });

    const msg = {id: 5};

    message_flags.save_collapsed(msg);

    assert.deepEqual(channel_post_opts, {
        url: "/json/messages/flags",
        data: {
            messages: "[5]",
            op: "add",
            flag: "collapsed",
        },
    });

    message_flags.save_uncollapsed(msg);

    assert.deepEqual(channel_post_opts, {
        url: "/json/messages/flags",
        data: {
            messages: "[5]",
            op: "remove",
            flag: "collapsed",
        },
    });
});
