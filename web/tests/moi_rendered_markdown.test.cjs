"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

window.location = {origin: "https://chat.uway.asia"};

const {narrow_link_route} = zrequire("moi/rendered_markdown");

run_test("narrow_link_route", () => {
    assert.deepEqual(narrow_link_route("/#narrow/channel/9-design"), {
        view: "channel",
        stream_id: 9,
    });
    assert.deepEqual(
        narrow_link_route(
            "https://chat.uway.asia/#narrow/channel/9-design/topic/b.C3.A1o.20gi.C3.A1/near/12",
        ),
        {view: "channel", stream_id: 9, topic: "báo giá"},
    );
    assert.deepEqual(narrow_link_route("#narrow/stream/9-design/subject/logo"), {
        view: "channel",
        stream_id: 9,
        topic: "logo",
    });
    assert.deepEqual(narrow_link_route("/#narrow/dm/3,5-group"), {
        view: "dm",
        user_ids: [3, 5],
    });

    // Other sites, other pages, and views this app does not have.
    assert.equal(narrow_link_route("https://example.com/#narrow/channel/9-design"), undefined);
    assert.equal(narrow_link_route("/help/#narrow/channel/9-design"), undefined);
    assert.equal(narrow_link_route("/#narrow/channel/9-design/sender/3"), undefined);
    assert.equal(narrow_link_route("/#narrow/channel/9-design/dm/3"), undefined);
    assert.equal(narrow_link_route("/#narrow/is/starred"), undefined);
    assert.equal(narrow_link_route("/#settings"), undefined);
});
