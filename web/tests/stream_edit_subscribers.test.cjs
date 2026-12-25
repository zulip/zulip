"use strict";

const assert = require("node:assert/strict");

const {make_user_group} = require("./lib/example_group.cjs");
const {make_realm} = require("./lib/example_realm.cjs");
const {make_stream} = require("./lib/example_stream.cjs");
const {make_user} = require("./lib/example_user.cjs");
const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");

mock_esm("../src/add_subscribers_pill", {
    set_pill_input_disabled() {},
});
mock_esm("../src/buttons", {
    show_button_loading_indicator() {},
});
const confirm_dialog = mock_esm("../src/confirm_dialog");
const subscriber_api = mock_esm("../src/subscriber_api");

const peer_data = zrequire("peer_data");
const people = zrequire("people");
const {set_current_user, set_realm} = zrequire("state_data");
const stream_data = zrequire("stream_data");
const {compute_unsubscribe_modal_props, set_current_stream_id_for_testing, unsubscribe_users} =
    zrequire("stream_edit_subscribers");
const user_groups = zrequire("user_groups");

const me = make_user({email: "me@zulip.com", full_name: "Me", user_id: 1});
const alice = make_user({email: "alice@zulip.com", full_name: "Alice", user_id: 2});
const bob = make_user({email: "bob@zulip.com", full_name: "Bob", user_id: 3});

run_test("compute_unsubscribe_modal_props", () => {
    // Public channel with fewer than 10 users never shows a confirmation modal.
    assert.equal(
        compute_unsubscribe_modal_props({
            invite_only: false,
            subscribed_target_ids: [me.user_id, alice.user_id],
            sub_count: 5,
            self_user_id: me.user_id,
            self_can_rejoin: false,
            nobody_can_subscribe: true,
        }).needs_modal,
        false,
    );

    // Empty target list never shows a modal even on private channels.
    assert.equal(
        compute_unsubscribe_modal_props({
            invite_only: true,
            subscribed_target_ids: [],
            sub_count: 5,
            self_user_id: me.user_id,
            self_can_rejoin: false,
            nobody_can_subscribe: true,
        }).needs_modal,
        false,
    );

    // Removing self from a private channel with rejoin permission shows no modal.
    assert.equal(
        compute_unsubscribe_modal_props({
            invite_only: true,
            subscribed_target_ids: [me.user_id],
            sub_count: 5,
            self_user_id: me.user_id,
            self_can_rejoin: true,
            nobody_can_subscribe: false,
        }).needs_modal,
        false,
    );

    // Removing self from a private channel without rejoin permission warns about rejoining.
    assert.deepEqual(
        compute_unsubscribe_modal_props({
            invite_only: true,
            subscribed_target_ids: [me.user_id],
            sub_count: 5,
            self_user_id: me.user_id,
            self_can_rejoin: false,
            nobody_can_subscribe: false,
        }),
        {
            needs_modal: true,
            show_private_stream_warning: true,
            unsubscribing_other_user: false,
            organization_will_lose_content_access: false,
        },
    );

    // Removing other users from a private channel without emptying it shows no modal.
    assert.equal(
        compute_unsubscribe_modal_props({
            invite_only: true,
            subscribed_target_ids: [alice.user_id, bob.user_id],
            sub_count: 5,
            self_user_id: me.user_id,
            self_can_rejoin: false,
            nobody_can_subscribe: true,
        }).needs_modal,
        false,
    );

    // Emptying a private channel that still allows re-subscribing needs no warning modal.
    assert.equal(
        compute_unsubscribe_modal_props({
            invite_only: true,
            subscribed_target_ids: [alice.user_id, bob.user_id],
            sub_count: 2,
            self_user_id: me.user_id,
            self_can_rejoin: false,
            nobody_can_subscribe: false,
        }).needs_modal,
        false,
    );

    // Emptying a private channel when nobody can re-subscribe warns about org losing access.
    assert.deepEqual(
        compute_unsubscribe_modal_props({
            invite_only: true,
            subscribed_target_ids: [alice.user_id, bob.user_id],
            sub_count: 2,
            self_user_id: me.user_id,
            self_can_rejoin: false,
            nobody_can_subscribe: true,
        }),
        {
            needs_modal: true,
            show_private_stream_warning: true,
            unsubscribing_other_user: true,
            organization_will_lose_content_access: true,
        },
    );

    // Mixed self + others where self can rejoin and channel won't empty shows no modal.
    assert.equal(
        compute_unsubscribe_modal_props({
            invite_only: true,
            subscribed_target_ids: [me.user_id, alice.user_id],
            sub_count: 5,
            self_user_id: me.user_id,
            self_can_rejoin: true,
            nobody_can_subscribe: false,
        }).needs_modal,
        false,
    );

    // Mixed self + others where self can rejoin and channel stays subscribable shows no modal.
    assert.equal(
        compute_unsubscribe_modal_props({
            invite_only: true,
            subscribed_target_ids: [me.user_id, alice.user_id],
            sub_count: 2,
            self_user_id: me.user_id,
            self_can_rejoin: true,
            nobody_can_subscribe: false,
        }).needs_modal,
        false,
    );

    // Mixed self + others where self cannot rejoin and channel loses all access shows both warnings.
    assert.deepEqual(
        compute_unsubscribe_modal_props({
            invite_only: true,
            subscribed_target_ids: [me.user_id, alice.user_id],
            sub_count: 2,
            self_user_id: me.user_id,
            self_can_rejoin: false,
            nobody_can_subscribe: true,
        }),
        {
            needs_modal: true,
            show_private_stream_warning: true,
            unsubscribing_other_user: false,
            organization_will_lose_content_access: true,
        },
    );

    // Removing 10+ users on a public channel shows the volume confirmation modal.
    assert.deepEqual(
        compute_unsubscribe_modal_props({
            invite_only: false,
            subscribed_target_ids: Array.from({length: 10}, (_, i) => i + 100),
            sub_count: 50,
            self_user_id: me.user_id,
            self_can_rejoin: true,
            nobody_can_subscribe: false,
        }),
        {
            needs_modal: true,
            show_private_stream_warning: false,
            unsubscribing_other_user: true,
            organization_will_lose_content_access: false,
        },
    );

    // Removing 9 users on a public channel stays below the threshold and shows no modal.
    assert.equal(
        compute_unsubscribe_modal_props({
            invite_only: false,
            subscribed_target_ids: Array.from({length: 9}, (_, i) => i + 100),
            sub_count: 50,
            self_user_id: me.user_id,
            self_can_rejoin: true,
            nobody_can_subscribe: false,
        }).needs_modal,
        false,
    );

    // Large private-channel removal without private-access warnings falls back to volume confirmation.
    assert.deepEqual(
        compute_unsubscribe_modal_props({
            invite_only: true,
            subscribed_target_ids: Array.from({length: 12}, (_, i) => i + 100),
            sub_count: 50,
            self_user_id: me.user_id,
            self_can_rejoin: false,
            nobody_can_subscribe: true,
        }),
        {
            needs_modal: true,
            show_private_stream_warning: false,
            unsubscribing_other_user: true,
            organization_will_lose_content_access: false,
        },
    );

    // Large removal that also empties an un-rejoinable private channel prioritizes private warning.
    assert.deepEqual(
        compute_unsubscribe_modal_props({
            invite_only: true,
            subscribed_target_ids: Array.from({length: 10}, (_, i) => i + 100),
            sub_count: 10,
            self_user_id: me.user_id,
            self_can_rejoin: false,
            nobody_can_subscribe: true,
        }),
        {
            needs_modal: true,
            show_private_stream_warning: true,
            unsubscribing_other_user: true,
            organization_will_lose_content_access: true,
        },
    );

    // Invariant: whenever private-stream warning is shown, at least one warning paragraph renders.
    for (const self_in_targets of [false, true]) {
        for (const self_can_rejoin of [false, true]) {
            for (const will_empty of [false, true]) {
                for (const nobody_can_subscribe of [false, true]) {
                    const subscribed_target_ids = self_in_targets
                        ? [me.user_id, alice.user_id]
                        : [alice.user_id, bob.user_id];
                    const sub_count = will_empty
                        ? subscribed_target_ids.length
                        : subscribed_target_ids.length + 3;
                    const props = compute_unsubscribe_modal_props({
                        invite_only: true,
                        subscribed_target_ids,
                        sub_count,
                        self_user_id: me.user_id,
                        self_can_rejoin,
                        nobody_can_subscribe,
                    });
                    if (props.show_private_stream_warning) {
                        assert.ok(
                            !props.unsubscribing_other_user ||
                                props.organization_will_lose_content_access,
                            `empty private-warning body for ${JSON.stringify({
                                self_in_targets,
                                self_can_rejoin,
                                will_empty,
                                nobody_can_subscribe,
                            })}`,
                        );
                    }
                }
            }
        }
    }
});

run_test("unsubscribe_users confirmation modals", ({override, mock_template}) => {
    set_realm(make_realm());
    set_current_user({user_id: me.user_id, is_admin: false, is_guest: false});

    const nobody_group = make_user_group({
        id: 10,
        name: "role:nobody",
        is_system_group: true,
        members: new Set(),
        direct_subgroup_ids: new Set(),
    });
    const admins_group = make_user_group({
        id: 11,
        name: "role:administrators",
        is_system_group: true,
        members: new Set([alice.user_id]),
        direct_subgroup_ids: new Set(),
    });
    user_groups.initialize({realm_user_groups: [nobody_group, admins_group]});

    const bulk_users = Array.from({length: 13}, (_, i) =>
        make_user({
            email: `user${i + 100}@zulip.com`,
            full_name: `User ${i + 100}`,
            user_id: i + 100,
        }),
    );
    people.init();
    for (const user of [me, alice, bob, ...bulk_users]) {
        people.add_active_user(user);
    }

    mock_template("decorated_channel_name.hbs", false, ({stream}) => `<span>${stream.name}</span>`);

    let launched_modal;
    let bulk_modal_data;
    let private_modal_data;
    let api_calls;

    override(confirm_dialog, "launch", (opts) => {
        launched_modal = opts;
    });
    override(subscriber_api, "remove_user_ids_from_stream", (user_ids, sub) => {
        api_calls.push({user_ids, stream_id: sub.stream_id});
    });

    mock_template("confirm_dialog/confirm_bulk_unsubscribe.hbs", true, (data, html) => {
        bulk_modal_data = data;
        return html;
    });
    mock_template("confirm_dialog/confirm_unsubscribe_private_stream.hbs", true, (data, html) => {
        private_modal_data = data;
        return html;
    });

    function reset_captures() {
        launched_modal = undefined;
        bulk_modal_data = undefined;
        private_modal_data = undefined;
        api_calls = [];
    }

    const $remove_button = $.create("remove-subscriber-button-bulk");
    $(".remove_subscriber_button_wrapper").set_find_results(
        ".remove-subscriber-button-bulk",
        $remove_button,
    );

    // Public channel with >10 subscribed targets triggers the bulk confirmation modal and
    // defers the API call until confirmation.
    reset_captures();
    stream_data.clear_subscriptions();
    peer_data.clear_for_testing();
    const public_stream = make_stream({
        stream_id: 101,
        name: "Public",
        invite_only: false,
        can_subscribe_group: admins_group.id,
        can_add_subscribers_group: admins_group.id,
    });
    stream_data.add_sub_for_tests(public_stream);
    const eleven_subscribed_ids = bulk_users.slice(0, 11).map((u) => u.user_id);
    const two_unsubscribed_ids = bulk_users.slice(11, 13).map((u) => u.user_id);
    peer_data.set_subscribers(public_stream.stream_id, [me.user_id, ...eleven_subscribed_ids]);
    set_current_stream_id_for_testing(public_stream.stream_id);

    unsubscribe_users({pill_user_ids: [...eleven_subscribed_ids, ...two_unsubscribed_ids]});

    assert.ok(launched_modal !== undefined);
    assert.deepEqual(api_calls, []);
    assert.equal(
        launched_modal.modal_title_html,
        "translated: Unsubscribe 11 users from <span>Public</span>?",
    );
    assert.deepEqual(bulk_modal_data, {
        unsubscribed_count: 11,
        already_not_subscribed_count: 2,
    });
    assert.equal(private_modal_data, undefined);

    // Confirming the modal invokes subscriber_api with only the subscribed user IDs.
    launched_modal.on_click();
    assert.equal($remove_button.prop("disabled"), true);
    assert.deepEqual(api_calls, [
        {user_ids: eleven_subscribed_ids, stream_id: public_stream.stream_id},
    ]);

    // Private channel bulk removal including self (without rejoin permission) shows the
    // private-channel warning modal with the exact count of subscribed users being removed.
    reset_captures();
    stream_data.clear_subscriptions();
    peer_data.clear_for_testing();
    const private_stream = make_stream({
        stream_id: 102,
        name: "Private",
        invite_only: true,
        can_subscribe_group: nobody_group.id,
        can_add_subscribers_group: nobody_group.id,
    });
    stream_data.add_sub_for_tests(private_stream);
    peer_data.set_subscribers(private_stream.stream_id, [
        me.user_id,
        alice.user_id,
        bob.user_id,
        bulk_users[0].user_id,
        bulk_users[1].user_id,
    ]);
    set_current_stream_id_for_testing(private_stream.stream_id);

    unsubscribe_users({
        pill_user_ids: [me.user_id, alice.user_id, bob.user_id, bulk_users[12].user_id],
    });

    assert.ok(launched_modal !== undefined);
    assert.deepEqual(api_calls, []);
    assert.equal(
        launched_modal.modal_title_html,
        "translated: Unsubscribe 3 users from <span>Private</span>?",
    );
    assert.deepEqual(private_modal_data, {
        unsubscribing_other_user: false,
        organization_will_lose_content_access: false,
    });
    assert.equal(bulk_modal_data, undefined);

    // Private channel bulk removal emptying an un-rejoinable channel (11 subscribed + 1
    // non-subscribed) shows the private-channel warning with the count of 11 users.
    reset_captures();
    peer_data.set_subscribers(private_stream.stream_id, eleven_subscribed_ids);

    unsubscribe_users({pill_user_ids: [...eleven_subscribed_ids, bulk_users[12].user_id]});

    assert.ok(launched_modal !== undefined);
    assert.deepEqual(api_calls, []);
    assert.equal(
        launched_modal.modal_title_html,
        "translated: Unsubscribe 11 users from <span>Private</span>?",
    );
    assert.deepEqual(private_modal_data, {
        unsubscribing_other_user: true,
        organization_will_lose_content_access: true,
    });
    assert.equal(bulk_modal_data, undefined);
    launched_modal.on_click();
    assert.deepEqual(api_calls, [
        {user_ids: eleven_subscribed_ids, stream_id: private_stream.stream_id},
    ]);

    // Private channel bulk removal of >10 other users without emptying falls back to the
    // bulk confirmation modal with the subscribed user count.
    reset_captures();
    peer_data.set_subscribers(private_stream.stream_id, [alice.user_id, ...eleven_subscribed_ids]);

    unsubscribe_users({pill_user_ids: eleven_subscribed_ids});

    assert.ok(launched_modal !== undefined);
    assert.deepEqual(api_calls, []);
    assert.equal(
        launched_modal.modal_title_html,
        "translated: Unsubscribe 11 users from <span>Private</span>?",
    );
    assert.deepEqual(bulk_modal_data, {
        unsubscribed_count: 11,
        already_not_subscribed_count: 0,
    });
    assert.equal(private_modal_data, undefined);
});
