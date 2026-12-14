"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {completion_text, get_completion, get_suggestions} = zrequire("moi/typeahead");

const users = [
    {user_id: 1, email: "thu@example.com", full_name: "Lê Thu Hà", avatar_url: null},
    {user_id: 2, email: "tam@example.com", full_name: "Bùi Thanh Tâm", avatar_url: null},
    {user_id: 3, email: "tam2@example.com", full_name: "Bùi Thanh Tâm", avatar_url: null},
];
const state = {
    user_id: 1,
    users: new Map(users.map((user) => [user.user_id, user])),
    muted_users: new Set(),
    user_groups: [
        {
            id: 1,
            name: "Kế toán",
            description: "Tổ kế toán",
            is_system_group: false,
            members: [],
            direct_subgroup_ids: [],
            can_mention_group: 2,
        },
        {
            id: 2,
            name: "role:members",
            description: "",
            is_system_group: true,
            members: [1],
            direct_subgroup_ids: [],
            can_mention_group: 3,
        },
        {
            id: 3,
            name: "Ban giám đốc",
            description: "",
            is_system_group: false,
            members: [],
            direct_subgroup_ids: [],
            can_mention_group: 3,
        },
    ],
    subscriptions: [
        {stream_id: 10, name: "Kinh doanh", is_archived: false},
        {stream_id: 11, name: "Cũ", is_archived: true},
    ],
    realm_emoji: [{name: "uway", source_url: "/uway.png", deactivated: false}],
};

run_test("get_completion", () => {
    assert.deepEqual(get_completion("hi @thu"), {start: 3, kind: "mention", query: "thu"});
    assert.deepEqual(get_completion("@_bu"), {start: 0, kind: "silent_mention", query: "bu"});
    assert.deepEqual(get_completion("(#kin"), {start: 1, kind: "channel", query: "kin"});
    assert.deepEqual(get_completion("ok :smi"), {start: 3, kind: "emoji", query: "smi"});
    assert.deepEqual(get_completion("/po"), {start: 0, kind: "slash", query: "po"});
    assert.equal(get_completion("hi /po"), undefined);
    assert.equal(get_completion("/poll x"), undefined);
    assert.deepEqual(get_completion("@Lê Thu"), {start: 0, kind: "mention", query: "Lê Thu"});
    assert.deepEqual(get_completion("#**Kinh doanh** >gi"), {
        start: 0,
        kind: "topic",
        query: "gi",
        stream_name: "Kinh doanh",
    });
    // Emoticons, email addresses, finished mentions and earlier lines
    // are left alone.
    assert.equal(get_completion("ok :)"), undefined);
    assert.equal(get_completion("ok :P"), undefined);
    assert.equal(get_completion("a@b"), undefined);
    assert.equal(get_completion("@**Lê Thu Hà** "), undefined);
    assert.equal(get_completion("@thu\nok"), undefined);
    assert.equal(get_completion("@ thu"), undefined);
});

run_test("get_suggestions", () => {
    const names = (completion, is_dm = false) =>
        get_suggestions(
            state,
            completion,
            is_dm ? ["all", "everyone"] : ["all", "everyone", "channel", "topic"],
            ["giao việc", "chung"],
        ).map((s) => s.name ?? s.topic);
    // Diacritics don't matter, and later words match too.
    assert.deepEqual(names({kind: "mention", query: "ha"}), ["Lê Thu Hà"]);
    assert.deepEqual(names({kind: "mention", query: "ke"}), ["Kế toán"]);
    // Groups whose can_mention_group excludes the user aren't offered.
    assert.deepEqual(names({kind: "mention", query: "giam"}), []);
    assert.deepEqual(names({kind: "mention", query: "a"}), ["all"]);
    // Names starting with the query come first.
    assert.deepEqual(names({kind: "mention", query: "to"}, true), ["Kế toán"]);
    assert.deepEqual(names({kind: "mention", query: "to"}), ["topic", "Kế toán"]);
    assert.deepEqual(names({kind: "silent_mention", query: "a"}), []);
    assert.deepEqual(names({kind: "channel", query: "c"}), []);
    assert.deepEqual(names({kind: "channel", query: "doanh"}), ["Kinh doanh"]);
    assert.deepEqual(names({kind: "topic", query: "", stream_name: "Kinh doanh"}), [
        "giao việc",
        "chung",
    ]);
    assert.deepEqual(names({kind: "emoji", query: "uwa"}), ["uway"]);
    assert.deepEqual(names({kind: "slash", query: ""}), ["me", "poll", "todo"]);
    assert.deepEqual(names({kind: "slash", query: "t"}), ["todo"]);
    assert.ok(names({kind: "emoji", query: "smile"}).includes("smile"));
});

run_test("completion_text", () => {
    const user = (user_id, name) => ({type: "user", user_id, name});
    assert.equal(completion_text(state, user(1, "Lê Thu Hà"), false), "@**Lê Thu Hà** ");
    assert.equal(completion_text(state, user(2, "Bùi Thanh Tâm"), true), "@_**Bùi Thanh Tâm|2** ");
    assert.equal(completion_text(state, {type: "group", name: "Kế toán"}, false), "@*Kế toán* ");
    assert.equal(completion_text(state, {type: "wildcard", name: "all"}, false), "@**all** ");
    assert.equal(
        completion_text(state, {type: "channel", stream_id: 10, name: "Kinh doanh"}, false),
        "#**Kinh doanh** ",
    );
    assert.equal(
        completion_text(state, {type: "topic", stream_name: "Kinh doanh", topic: "chung"}, false),
        "#**Kinh doanh>chung** ",
    );
    assert.equal(completion_text(state, {type: "emoji", name: "smile"}, false), ":smile: ");
    assert.equal(
        completion_text(state, {type: "slash", name: "poll", placeholder: "Question"}, false),
        "/poll Question",
    );
});
