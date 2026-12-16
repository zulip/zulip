"use strict";

const assert = require("node:assert/strict");

const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const fetched = [];
let fetching;
mock_esm("../src/moi/store.ts", {
    fetch_topics(stream_id) {
        fetched.push(stream_id);
        fetching = Promise.resolve([
            {name: "#6 Đã chuyển đi", max_id: 10},
            {name: "#6 Hoàn thiện mockup", max_id: 20},
            {name: "chung", max_id: 30},
        ]);
        return fetching;
    },
});

const {parse_hash, route_hash} = zrequire("moi/route");

run_test("task topics get short links", () => {
    const route = {view: "channel", stream_id: 40, topic: "#5 Tích hợp VNPay"};
    assert.equal(route_hash(route), "#channel/40/viec/5");
    assert.deepEqual(parse_hash("#channel/40/viec/5"), route);
});

run_test("other topics keep their name", () => {
    const route = {view: "channel", stream_id: 40, topic: "chung"};
    assert.equal(route_hash(route), "#channel/40/chung");
    assert.deepEqual(parse_hash("#channel/40/chung"), route);
    assert.deepEqual(parse_hash("#channel/40/%236%20Ho%C3%A0n"), {
        view: "channel",
        stream_id: 40,
        topic: "#6 Hoàn",
    });
});

run_test("settings sections", () => {
    assert.equal(route_hash({view: "settings"}), "#cai-dat");
    assert.deepEqual(parse_hash("#cai-dat"), {view: "settings"});
    const route = {view: "settings", section: "trang-thai"};
    assert.equal(route_hash(route), "#cai-dat/trang-thai");
    assert.deepEqual(parse_hash("#cai-dat/trang-thai"), route);
    assert.deepEqual(parse_hash("#cai-dat/khong-co"), {view: "settings"});
});

run_test("short links opened fresh are resolved", async () => {
    assert.deepEqual(parse_hash("#channel/41/viec/6"), {view: "channel", stream_id: 41});
    await fetching;
    await Promise.resolve();
    assert.deepEqual(fetched, [41]);
    assert.deepEqual(parse_hash("#channel/41/viec/6"), {
        view: "channel",
        stream_id: 41,
        topic: "#6 Hoàn thiện mockup",
    });
});
