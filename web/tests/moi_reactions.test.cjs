"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const reactions = zrequire("moi/reactions");

const tada = {emoji_name: "tada", emoji_code: "1f389", reaction_type: "unicode_emoji"};
const party = {emoji_name: "party", emoji_code: "7", reaction_type: "realm_emoji"};

run_test("group_reactions", () => {
    assert.deepEqual(
        reactions.group_reactions([
            {...tada, user_id: 1},
            {...party, user_id: 1},
            {...tada, user_id: 2},
        ]),
        [
            {...tada, user_ids: [1, 2]},
            {...party, user_ids: [1]},
        ],
    );
});

run_test("apply_reaction_event", () => {
    let list = [];
    list = reactions.apply_reaction_event(list, "add", {...tada, user_id: 1});
    // The same reaction twice counts once.
    list = reactions.apply_reaction_event(list, "add", {...tada, user_id: 1});
    list = reactions.apply_reaction_event(list, "add", {...tada, user_id: 2});
    assert.equal(list.length, 2);
    list = reactions.apply_reaction_event(list, "remove", {...tada, user_id: 1});
    assert.deepEqual(list, [{...tada, user_id: 2}]);
});

run_test("search_emoji", () => {
    const state = {
        realm_emoji: [
            {id: "7", name: "party_parrot", deactivated: false},
            {id: "8", name: "old_party", deactivated: true},
        ],
    };
    const found = reactions.search_emoji(state, "party");
    assert.deepEqual(found[0], {
        emoji_name: "party_parrot",
        emoji_code: "7",
        reaction_type: "realm_emoji",
    });
    assert.ok(found.every((emoji) => emoji.emoji_name !== "old_party"));
    // Other names of an emoji find it too, under its main name.
    assert.deepEqual(reactions.search_emoji(state, "thumbs_up"), [
        {emoji_name: "+1", emoji_code: "1f44d", reaction_type: "unicode_emoji"},
    ]);
    assert.deepEqual(reactions.search_emoji(state, "no such emoji"), []);
});
