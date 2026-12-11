"use strict";

const assert = require("node:assert/strict");

const {clock, mock_esm, with_overrides, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const channel = mock_esm("../src/channel");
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
    });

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

run_test("read flag request errors", ({override}) => {
    const {requests, sent_requests} = capture_read_flag_requests(override);
    const msg_1 = {id: 1};
    const msg_2 = {id: 2};

    // A failed request's changes are sent with the next change.
    clock.tick(2000);
    message_flags.send_read([msg_1]);
    requests.at(-1).error({status: 0});
    clock.runAll();
    assert.deepEqual(sent_requests(), ["add [1]"]);
    message_flags.send_read([msg_2]);
    assert.deepEqual(sent_requests(), ["add [1]", "add [1,2]"]);

    // If the user changes a message again while its request is in
    // flight, only the newer change is sent after the request fails.
    message_flags.send_unread([msg_2]);
    requests.at(-1).error({status: 0});
    clock.runAll();
    assert.deepEqual(sent_requests().slice(2), ["add [1]"]);
    requests.at(-1).success();
    clock.runAll();
    assert.deepEqual(sent_requests().slice(2), ["add [1]", "remove [2]"]);
    requests.at(-1).success();
    clock.runAll();
    assert.equal(requests.length, 4);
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
