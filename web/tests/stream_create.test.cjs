"use strict";

const assert = require("node:assert/strict");

const {make_realm} = require("./lib/example_realm.cjs");
const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {set_realm} = zrequire("state_data");
const realm = make_realm();
realm.max_stream_name_length = 60;
set_realm(realm);

const stream_create = zrequire("stream_create");

run_test("truncate_channel_name_to_max_length", () => {
    // A name within the limit is left unchanged.
    assert.equal(stream_create.truncate_channel_name_to_max_length("general"), "general");

    // A name of exactly the maximum length in code points is left
    // unchanged, even though it is longer than the limit in UTF-16
    // code units: the emoji is two code units but one code point.
    const name_with_emoji_at_limit = "a".repeat(59) + "😀";
    assert.equal(name_with_emoji_at_limit.length, 61);
    assert.equal(
        stream_create.truncate_channel_name_to_max_length(name_with_emoji_at_limit),
        name_with_emoji_at_limit,
    );

    // An over-long ASCII name is truncated to the limit.
    assert.equal(stream_create.truncate_channel_name_to_max_length("a".repeat(61)), "a".repeat(60));

    // An over-long name ending in an emoji drops the emoji whole,
    // instead of splitting it into a lone surrogate.
    assert.equal(
        stream_create.truncate_channel_name_to_max_length("a".repeat(60) + "😀"),
        "a".repeat(60),
    );

    // An emoji at the boundary is kept whole when it fits, and the
    // characters after it are dropped.
    const name_with_emoji_inside = "a".repeat(59) + "😀b";
    assert.equal(
        stream_create.truncate_channel_name_to_max_length(name_with_emoji_inside),
        "a".repeat(59) + "😀",
    );

    // A name made entirely of emojis is truncated by code points.
    assert.equal(
        stream_create.truncate_channel_name_to_max_length("😀".repeat(61)),
        "😀".repeat(60),
    );

    // The result never contains a lone surrogate.
    for (const name of [
        name_with_emoji_at_limit,
        "a".repeat(60) + "😀",
        name_with_emoji_inside,
        "😀".repeat(61),
    ]) {
        const truncated = stream_create.truncate_channel_name_to_max_length(name);
        assert.equal([...truncated].length, Math.min([...name].length, 60));
        for (const char of truncated) {
            const code_point = char.codePointAt(0);
            assert.ok(code_point < 0xd800 || code_point > 0xdfff);
        }
    }
});
