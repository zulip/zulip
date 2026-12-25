"use strict";

const assert = require("node:assert/strict");

const {clock, mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {noop, run_test} = require("./lib/test.cjs");
const {page_params} = require("./lib/zpage_params.cjs");

mock_esm("../src/electron_bridge");
mock_esm("../src/watchdog", {
    check_for_unsuspend: noop,
});

const channel = mock_esm("../src/channel");
const presence = mock_esm("../src/presence");

const people = zrequire("people");

set_global("document", {hasFocus: () => true});

const activity = zrequire("activity");
const server_time = zrequire("server_time");

run_test("send_presence_to_server (spectator)", ({override}) => {
    override(page_params, "is_spectator", true);
    activity.send_presence_to_server();
});

run_test("send_presence_to_server (no redraw)", ({override}) => {
    let success_function;

    assert.equal(activity.new_user_input, true);

    override(channel, "post", ({url, data, success}) => {
        success_function = success;
        assert.equal(url, "/json/users/me/presence");
        assert.deepEqual(data, {
            status: "active",
            ping_only: true,
            new_user_input: true,
            last_update_id: 42,
        });
    });

    override(presence, "presence_last_update_id", 42);
    clock.setSystemTime(1000 * 1000);
    activity.send_presence_to_server();

    // The server doesn't report its time for ping_only requests.
    const response = {
        msg: "",
        result: "success",
    };

    success_function(response);
    assert.equal(activity.new_user_input, false);
    assert.equal(server_time.now(), 1000);
    clock.reset();
});

run_test("send_presence_to_server (no redraw, redraw_user)", ({override}) => {
    const me_id = 101;
    people.initialize_current_user(me_id);

    let success_function;

    activity.set_new_user_input(true);
    assert.equal(activity.new_user_input, true);

    override(channel, "post", ({url, data, success}) => {
        success_function = success;
        assert.equal(url, "/json/users/me/presence");
        assert.deepEqual(data, {
            status: "active",
            ping_only: true,
            new_user_input: true,
            last_update_id: 42,
        });
    });

    let num_set_active_calls = 0;
    override(presence, "set_current_user_active", () => {
        num_set_active_calls += 1;
    });

    const redrawn_user_ids = [];
    function redraw_user(user_id) {
        redrawn_user_ids.push(user_id);
    }

    override(presence, "presence_last_update_id", 42);
    activity.send_presence_to_server(undefined, redraw_user);

    const response = {
        msg: "",
        result: "success",
    };

    success_function(response);

    assert.equal(num_set_active_calls, 1);
    assert.deepEqual(redrawn_user_ids, [me_id]);
});

run_test("send_presence_to_server (redraw)", ({override}) => {
    let success_function;

    activity.set_new_user_input(true);
    assert.equal(activity.new_user_input, true);

    override(channel, "post", ({url, data, success}) => {
        success_function = success;
        assert.equal(url, "/json/users/me/presence");
        assert.deepEqual(data, {
            status: "active",
            ping_only: false,
            new_user_input: true,
            last_update_id: 77,
        });
    });

    let num_redraw_callbacks = 0;

    function redraw() {
        num_redraw_callbacks += 1;
    }

    override(presence, "presence_last_update_id", 77);
    clock.setSystemTime(1000 * 1000);
    activity.send_presence_to_server(redraw);
    clock.tick(500);

    const response = {
        presences: {},
        msg: "",
        result: "success",
        server_timestamp: 9999,
        presence_last_update_id: 78,
    };

    override(presence, "set_info", (presences, server_timestamp, presence_last_update_id) => {
        assert.deepEqual(presences, {});
        assert.deepEqual(server_timestamp, 9999);
        assert.deepEqual(presence_last_update_id, 78);
    });

    success_function(response);
    assert.equal(activity.new_user_input, false);
    assert.equal(num_redraw_callbacks, 1);
    // The client's clock is far behind the server's, which read its
    // clock as 9999 sometime during the 0.5s request.
    assert.equal(server_time.now(), 9999);
    server_time.clear_for_testing();
    clock.reset();
});
