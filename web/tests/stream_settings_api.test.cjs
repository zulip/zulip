"use strict";

const assert = require("node:assert/strict");

const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {make_stub} = require("./lib/stub.cjs");
const {run_test} = require("./lib/test.cjs");

const channel = mock_esm("../src/channel");

const stream_settings_api = zrequire("../src/stream_settings_api");

run_test("set_default_stream_color", ({override}) => {
    const patch_stub = make_stub();
    override(channel, "patch", patch_stub.f);

    for (const color of ["#123456", null]) {
        const success = make_stub();
        const error = make_stub();
        stream_settings_api.set_default_stream_color(123, color, {
            success: success.f,
            error: error.f,
        });

        const {args} = patch_stub.get_args("args");
        assert.equal(args.url, "/json/streams/123");
        assert.deepEqual(args.data, {default_color: JSON.stringify(color)});
        assert.equal(args.success, success.f);
        assert.equal(args.error, error.f);
    }
});

run_test("set_default_color_decision", ({override}) => {
    const post_stub = make_stub();
    override(channel, "post", post_stub.f);

    for (const decision of ["use_default", "keep_current"]) {
        const success = make_stub();
        const error = make_stub();
        stream_settings_api.set_default_color_decision(123, decision, {
            success: success.f,
            error: error.f,
        });

        const {args} = post_stub.get_args("args");
        assert.equal(args.url, "/json/users/me/subscriptions/properties");
        assert.equal(args.timeout, 10 * 1000);
        assert.deepEqual(JSON.parse(args.data.subscription_data), [
            {
                stream_id: 123,
                property: "default_color_decision",
                value: decision,
            },
        ]);
        assert.equal(args.success, success.f);
        assert.equal(args.error, error.f);
    }
});
