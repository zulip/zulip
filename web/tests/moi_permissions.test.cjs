"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const permissions = zrequire("moi/permissions");

const ME = 1;
const OTHER = 2;
const MY_BOT = 3;
const MEMBERS = 10;
const ADMINS = 11;
const NOBODY = 12;

function make_state({role = 400, realm = {}, subscription = {}} = {}) {
    return {
        user_id: ME,
        users: new Map([
            [ME, {user_id: ME, role, is_bot: false}],
            [OTHER, {user_id: OTHER, role: 400, is_bot: false}],
            [MY_BOT, {user_id: MY_BOT, is_bot: true, bot_owner_id: ME}],
        ]),
        user_groups: [
            {id: MEMBERS, members: [ME, OTHER], direct_subgroup_ids: [ADMINS]},
            {id: ADMINS, members: [], direct_subgroup_ids: []},
            {id: NOBODY, members: [], direct_subgroup_ids: []},
        ],
        subscriptions: [
            {
                stream_id: 9,
                is_archived: false,
                can_delete_any_message_group: NOBODY,
                can_delete_own_message_group: NOBODY,
                ...subscription,
            },
        ],
        message_permissions: {
            allow_message_editing: true,
            message_content_edit_limit_seconds: 600,
            message_content_delete_limit_seconds: null,
            can_delete_any_message_group: ADMINS,
            can_delete_own_message_group: MEMBERS,
            ...realm,
        },
    };
}

function message(fields = {}) {
    return {
        sender_id: ME,
        type: "stream",
        stream_id: 9,
        timestamp: Date.now() / 1000,
        submessages: [],
        ...fields,
    };
}

run_test("is_user_in_setting_group", () => {
    const state = make_state();
    assert.ok(permissions.is_user_in_setting_group(state, MEMBERS, ME));
    assert.ok(!permissions.is_user_in_setting_group(state, ADMINS, ME));
    assert.ok(
        permissions.is_user_in_setting_group(
            state,
            {direct_members: [ME], direct_subgroups: []},
            ME,
        ),
    );
    assert.ok(
        permissions.is_user_in_setting_group(
            state,
            {direct_members: [], direct_subgroups: [MEMBERS]},
            ME,
        ),
    );
    // Guests don't get settings that can't include everyone.
    const guest = make_state({role: 600});
    assert.ok(permissions.has_permission(guest, MEMBERS));
    assert.ok(!permissions.has_permission(guest, MEMBERS, false));
});

run_test("can_edit_content", () => {
    const state = make_state();
    assert.ok(permissions.can_edit_content(state, message()));
    assert.ok(!permissions.can_edit_content(state, message({sender_id: OTHER})));
    assert.ok(!permissions.can_edit_content(state, message({submessages: [{}]})));
    assert.ok(!permissions.can_edit_content(state, message({timestamp: Date.now() / 1000 - 601})));
    assert.ok(
        permissions.can_edit_content(
            make_state({realm: {message_content_edit_limit_seconds: null}}),
            message({timestamp: 0}),
        ),
    );
    assert.ok(
        !permissions.can_edit_content(
            make_state({realm: {allow_message_editing: false}}),
            message(),
        ),
    );
    assert.ok(
        !permissions.can_edit_content(make_state({subscription: {is_archived: true}}), message()),
    );
});

run_test("can_delete", () => {
    const state = make_state();
    assert.ok(permissions.can_delete(state, message()));
    assert.ok(permissions.can_delete(state, message({sender_id: MY_BOT})));
    assert.ok(!permissions.can_delete(state, message({sender_id: OTHER})));
    assert.ok(
        permissions.can_delete(
            make_state({subscription: {can_delete_any_message_group: MEMBERS}}),
            message({sender_id: OTHER}),
        ),
    );
    assert.ok(
        permissions.can_delete(
            make_state({realm: {can_delete_any_message_group: MEMBERS}}),
            message({sender_id: OTHER}),
        ),
    );
    const no_own = make_state({realm: {can_delete_own_message_group: NOBODY}});
    assert.ok(!permissions.can_delete(no_own, message()));
    assert.ok(!permissions.can_delete(no_own, message({type: "private", stream_id: undefined})));
    assert.ok(
        permissions.can_delete(
            make_state({
                realm: {can_delete_own_message_group: NOBODY},
                subscription: {can_delete_own_message_group: MEMBERS},
            }),
            message(),
        ),
    );
    assert.ok(
        !permissions.can_delete(
            make_state({realm: {message_content_delete_limit_seconds: 60}}),
            message({timestamp: Date.now() / 1000 - 61}),
        ),
    );
    assert.ok(!permissions.can_delete(make_state({subscription: {is_archived: true}}), message()));
});

run_test("moving and resolving", () => {
    const move_state = (realm = {}, subscription = {}, role = 400) => {
        const state = make_state({
            role,
            realm: {
                move_messages_within_stream_limit_seconds: 600,
                move_messages_between_streams_limit_seconds: null,
                can_move_messages_between_topics_group: MEMBERS,
                can_move_messages_between_channels_group: ADMINS,
                can_resolve_topics_group: NOBODY,
                topics_policy: "allow_empty_topic",
                ...realm,
            },
            subscription: {
                can_administer_channel_group: NOBODY,
                can_move_messages_within_channel_group: NOBODY,
                can_move_messages_out_of_channel_group: NOBODY,
                can_resolve_topics_group: MEMBERS,
                ...subscription,
            },
        });
        return state;
    };
    const old = message({timestamp: Date.now() / 1000 - 601});

    assert.ok(permissions.can_move_to_topic(move_state(), message()));
    assert.ok(!permissions.can_move_to_topic(move_state(), old));
    // Moderators have no time limit.
    assert.ok(permissions.can_move_to_topic(move_state({}, {}, 300), old));
    assert.ok(
        !permissions.can_move_to_topic(
            move_state({can_move_messages_between_topics_group: NOBODY}),
            message(),
        ),
    );
    assert.ok(
        permissions.can_move_to_topic(
            move_state(
                {can_move_messages_between_topics_group: NOBODY},
                {can_move_messages_within_channel_group: MEMBERS},
            ),
            message(),
        ),
    );
    assert.ok(
        !permissions.can_move_to_topic(
            move_state({}, {topics_policy: "empty_topic_only"}),
            message(),
        ),
    );
    assert.ok(
        !permissions.can_move_to_topic(
            move_state({topics_policy: "empty_topic_only"}, {topics_policy: "inherit"}),
            message(),
        ),
    );
    assert.ok(
        !permissions.can_move_to_topic(
            move_state(),
            message({type: "private", stream_id: undefined}),
        ),
    );

    assert.ok(!permissions.can_move_to_channel(move_state(), message()));
    assert.ok(
        permissions.can_move_to_channel(
            move_state({}, {can_move_messages_out_of_channel_group: MEMBERS}),
            message(),
        ),
    );
    assert.ok(
        permissions.can_move_to_channel(
            move_state({}, {can_administer_channel_group: MEMBERS}),
            message(),
        ),
    );

    // The topic menu leaves the time limit to the server.
    const can_move_topics = (state) =>
        permissions.can_move_topics_in_channel(state, state.subscriptions[0]);
    assert.ok(can_move_topics(move_state()));
    assert.ok(!can_move_topics(move_state({can_move_messages_between_topics_group: NOBODY})));
    assert.ok(!can_move_topics(move_state({}, {is_archived: true})));
    assert.ok(!permissions.can_move_topics_in_channel(move_state(), undefined));

    const state = move_state();
    assert.ok(permissions.can_resolve_topics(state, state.subscriptions[0]));
    const archived = move_state({}, {is_archived: true});
    assert.ok(!permissions.can_resolve_topics(archived, archived.subscriptions[0]));
    const nobody = move_state({}, {can_resolve_topics_group: NOBODY});
    assert.ok(!permissions.can_resolve_topics(nobody, nobody.subscriptions[0]));
});

run_test("wildcard_mentions", () => {
    const all = ["all", "everyone", "channel", "topic"];
    const small = {subscriber_count: 15};
    const large = {subscriber_count: 16};
    assert.deepEqual(permissions.wildcard_mentions(make_state(), undefined), ["all", "everyone"]);
    assert.deepEqual(
        permissions.wildcard_mentions(
            make_state({realm: {can_mention_many_users_group: ADMINS}, subscription: small}),
            9,
        ),
        all,
    );
    assert.deepEqual(
        permissions.wildcard_mentions(
            make_state({realm: {can_mention_many_users_group: ADMINS}, subscription: large}),
            9,
        ),
        ["topic"],
    );
    assert.deepEqual(
        permissions.wildcard_mentions(
            make_state({realm: {can_mention_many_users_group: MEMBERS}, subscription: large}),
            9,
        ),
        all,
    );
});

run_test("compose_blocked_reason", () => {
    const channel = {type: "channel", stream_id: 9};
    assert.equal(
        permissions.compose_blocked_reason(
            make_state({subscription: {can_send_message_group: MEMBERS}}),
            channel,
        ),
        undefined,
    );
    assert.equal(
        permissions.compose_blocked_reason(
            make_state({subscription: {can_send_message_group: ADMINS}}),
            channel,
        ),
        "compose_no_post_permission",
    );
    assert.equal(
        permissions.compose_blocked_reason(
            make_state({subscription: {is_archived: true}}),
            channel,
        ),
        "compose_channel_archived",
    );
    // Channels the user isn't subscribed to are left to the server.
    assert.equal(
        permissions.compose_blocked_reason(make_state(), {type: "channel", stream_id: 99}),
        undefined,
    );

    const dm = (direct_message_permission_group, user_ids = [OTHER]) =>
        permissions.compose_blocked_reason(make_state({realm: {direct_message_permission_group}}), {
            type: "dm",
            user_ids,
        });
    assert.equal(dm(MEMBERS), undefined);
    assert.equal(dm(NOBODY), "compose_dm_disabled");
    assert.equal(dm({direct_members: [], direct_subgroups: [NOBODY]}), "compose_dm_disabled");
    // An admin among the recipients authorizes the conversation.
    assert.equal(dm({direct_members: [OTHER], direct_subgroups: []}), undefined);
    const someone_else = {direct_members: [99], direct_subgroups: []};
    assert.equal(dm(someone_else), "compose_dm_not_authorized");
    // Messages to oneself and to bots are always allowed.
    assert.equal(dm(someone_else, [ME]), undefined);
    assert.equal(dm(someone_else, [MY_BOT]), undefined);
});

run_test("topic_blocked_reason", () => {
    const blocked = (subscription, topic, known_topics = ["Plans"], realm = {}) =>
        permissions.topic_blocked_reason(
            make_state({
                realm: {topics_policy: "allow_empty_topic", ...realm},
                subscription: {can_create_topic_group: MEMBERS, ...subscription},
            }),
            9,
            topic,
            known_topics,
        );
    assert.equal(blocked({}, "New"), undefined);
    assert.equal(blocked({}, ""), undefined);
    assert.equal(blocked({topics_policy: "disable_empty_topic"}, " "), "compose_topic_required");
    assert.equal(
        blocked({}, "", ["Plans"], {topics_policy: "disable_empty_topic"}),
        "compose_topic_required",
    );

    const no_create = {can_create_topic_group: NOBODY};
    assert.equal(blocked(no_create, "plans "), undefined);
    assert.equal(blocked(no_create, "New"), "compose_no_new_topic");
    assert.equal(blocked(no_create, ""), "compose_topic_required");
    assert.equal(blocked(no_create, "", ["Plans", ""]), undefined);
    // While the topic history loads, the server decides.
    assert.equal(
        permissions.topic_blocked_reason(
            make_state({subscription: no_create}),
            9,
            "New",
            undefined,
        ),
        undefined,
    );
    assert.equal(permissions.topic_blocked_reason(make_state(), 99, "New", []), undefined);
});

run_test("can_create_topic", () => {
    const can_create = (subscription, realm = {}) =>
        permissions.can_create_topic(
            make_state({
                realm: {topics_policy: "allow_empty_topic", ...realm},
                subscription,
            }),
            {
                is_archived: false,
                can_send_message_group: MEMBERS,
                can_create_topic_group: MEMBERS,
                ...subscription,
            },
        );
    assert.ok(can_create({}));
    assert.ok(!can_create({is_archived: true}));
    assert.ok(!can_create({can_send_message_group: ADMINS}));
    assert.ok(!can_create({can_create_topic_group: NOBODY}));
    assert.ok(!can_create({topics_policy: "empty_topic_only"}));
    assert.ok(!can_create({}, {topics_policy: "empty_topic_only"}));
    assert.ok(
        can_create({topics_policy: "allow_empty_topic"}, {topics_policy: "empty_topic_only"}),
    );
});

run_test("can_join_channel", () => {
    const channel = (fields) => ({
        invite_only: false,
        can_subscribe_group: NOBODY,
        can_add_subscribers_group: NOBODY,
        ...fields,
    });
    assert.ok(permissions.can_join_channel(make_state(), channel()));
    assert.ok(!permissions.can_join_channel(make_state({role: 600}), channel()));
    assert.ok(!permissions.can_join_channel(make_state(), channel({invite_only: true})));
    assert.ok(
        permissions.can_join_channel(
            make_state(),
            channel({invite_only: true, can_subscribe_group: MEMBERS}),
        ),
    );
    assert.ok(
        permissions.can_join_channel(
            make_state(),
            channel({invite_only: true, can_add_subscribers_group: MEMBERS}),
        ),
    );
});

run_test("channel_icon", () => {
    assert.equal(permissions.channel_icon(make_state(), 9), "hash");
    assert.equal(
        permissions.channel_icon(make_state({subscription: {invite_only: true}}), 9),
        "lock",
    );
});

run_test("channel creation and adding subscribers", () => {
    const realm = {
        can_create_public_channel_group: MEMBERS,
        can_create_private_channel_group: ADMINS,
        can_add_subscribers_group: ADMINS,
    };
    const state = make_state({realm, subscription: {can_add_subscribers_group: NOBODY}});
    assert.ok(permissions.can_create_public_channel(state));
    assert.ok(!permissions.can_create_private_channel(state));
    assert.ok(!permissions.can_create_public_channel(make_state({role: 600, realm})));

    const subscription = (fields) => ({
        is_archived: false,
        can_administer_channel_group: NOBODY,
        can_add_subscribers_group: NOBODY,
        ...fields,
    });
    assert.ok(!permissions.can_add_subscribers(state, subscription({})));
    assert.ok(
        permissions.can_add_subscribers(state, subscription({can_add_subscribers_group: MEMBERS})),
    );
    assert.ok(
        permissions.can_add_subscribers(
            state,
            subscription({can_administer_channel_group: MEMBERS}),
        ),
    );
    assert.ok(
        !permissions.can_add_subscribers(
            state,
            subscription({can_add_subscribers_group: MEMBERS, is_archived: true}),
        ),
    );
    assert.ok(
        permissions.can_add_subscribers(
            make_state({realm: {...realm, can_add_subscribers_group: MEMBERS}}),
            subscription({}),
        ),
    );
});
