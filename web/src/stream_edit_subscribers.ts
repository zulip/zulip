import {$} from "jquery";
import assert from "minimalistic-assert";
import * as z from "zod/mini";

import render_subscription_banner from "../templates/components/subscription_banner.hbs";
import render_confirm_bulk_unsubscribe_modal from "../templates/confirm_dialog/confirm_bulk_unsubscribe.hbs";
import render_unsubscribe_private_stream_modal from "../templates/confirm_dialog/confirm_unsubscribe_private_stream.hbs";
import render_decorated_channel_name from "../templates/decorated_channel_name.hbs";
import render_stream_member_list_entry from "../templates/stream_settings/stream_member_list_entry.hbs";
import render_stream_members_table from "../templates/stream_settings/stream_members_table.hbs";

import * as add_subscribers_pill from "./add_subscribers_pill.ts";
import * as blueslip from "./blueslip.ts";
import * as buttons from "./buttons.ts";
import * as confirm_dialog from "./confirm_dialog.ts";
import * as hash_parser from "./hash_parser.ts";
import {$t, $t_html} from "./i18n.ts";
import * as ListWidget from "./list_widget.ts";
import type {ListWidget as ListWidgetType} from "./list_widget.ts";
import * as loading from "./loading.ts";
import * as peer_data from "./peer_data.ts";
import * as people from "./people.ts";
import type {User} from "./people.ts";
import * as scroll_util from "./scroll_util.ts";
import {current_user, realm} from "./state_data.ts";
import * as stream_data from "./stream_data.ts";
import * as stream_settings_containers from "./stream_settings_containers.ts";
import type {SettingsSubscription} from "./stream_settings_data.ts";
import * as sub_store from "./sub_store.ts";
import type {StreamSubscription} from "./sub_store.ts";
import * as subscriber_api from "./subscriber_api.ts";
import type {CombinedPillContainer} from "./typeahead_helper.ts";
import * as user_groups from "./user_groups.ts";
import * as user_sort from "./user_sort.ts";

const remove_user_id_api_response_schema = z.object({
    removed: z.array(z.string()),
    not_removed: z.array(z.string()),
});

const add_user_ids_api_response_schema = z.object({
    subscribed: z.record(z.string(), z.array(z.string())),
    already_subscribed: z.record(z.string(), z.array(z.string())),
});

export let pill_widget: CombinedPillContainer;
export let remove_pill_widget: CombinedPillContainer;
let current_stream_id: number;
let subscribers_list_widget: ListWidgetType<User, User>;

export function set_current_stream_id_for_testing(stream_id: number): void {
    current_stream_id = stream_id;
}

function format_member_list_elem(person: User, user_can_remove_subscribers: boolean): string {
    return render_stream_member_list_entry({
        name: person.full_name,
        user_id: person.user_id,
        is_current_user: person.user_id === current_user.user_id,
        email: person.delivery_email,
        can_remove_subscribers: user_can_remove_subscribers,
        for_user_group_members: false,
        img_src: people.small_avatar_url_for_person(person),
        is_bot: person.is_bot,
    });
}

function get_sub(stream_id: number): StreamSubscription | undefined {
    const sub = sub_store.get(stream_id);
    if (!sub) {
        blueslip.error("get_sub() failed id lookup", {stream_id});
        return undefined;
    }
    return sub;
}

function show_stream_subscription_request_error_result(error_message: string): void {
    const $stream_subscription_req_result_elem = $(
        ".stream_subscription_request_result",
    ).expectOne();
    const rendered_error_banner = render_subscription_banner({
        error_message,
        intent: "danger",
    });
    scroll_util
        .get_content_element($stream_subscription_req_result_elem)
        .html(rendered_error_banner);
}

function show_stream_unsubscription_request_error_result(error_message: string): void {
    const $stream_unsubscription_req_result_elem = $(
        ".stream_unsubscription_request_result",
    ).expectOne();
    const rendered_error_banner = render_subscription_banner({
        error_message,
        intent: "danger",
    });
    scroll_util
        .get_content_element($stream_unsubscription_req_result_elem)
        .html(rendered_error_banner);
}

function show_stream_unsubscription_request_success_result({
    unsubscribed_users,
    already_not_subscribed_users,
}: {
    unsubscribed_users: User[];
    already_not_subscribed_users: User[];
}): void {
    const unsubscribed_users_count = unsubscribed_users.length;
    const already_not_subscribed_users_count = already_not_subscribed_users.length;
    const is_total_user_count_more_than_five =
        unsubscribed_users_count + already_not_subscribed_users_count > 5;

    const $stream_unsubscription_req_result_elem = $(
        ".stream_unsubscription_request_result",
    ).expectOne();

    const rendered_success_banner = render_subscription_banner({
        intent: "success",
        is_unsubscribe: true,
        unsubscribed_users,
        already_not_subscribed_users,
        unsubscribed_users_count,
        already_not_subscribed_users_count,
        is_total_user_count_more_than_five,
    });
    scroll_util
        .get_content_element($stream_unsubscription_req_result_elem)
        .html(rendered_success_banner);
}

function show_stream_subscription_request_success_result({
    subscribed_users,
    already_subscribed_users,
    ignored_deactivated_users,
}: {
    subscribed_users: User[];
    already_subscribed_users: User[];
    ignored_deactivated_users: User[];
}): void {
    const subscribed_users_count = subscribed_users.length;
    const already_subscribed_users_count = already_subscribed_users.length;
    const ignored_deactivated_users_count = ignored_deactivated_users.length;
    const is_total_subscriber_more_than_five =
        subscribed_users_count + already_subscribed_users_count + ignored_deactivated_users_count >
        5;

    const $stream_subscription_req_result_elem = $(
        ".stream_subscription_request_result",
    ).expectOne();

    const rendered_success_banner = render_subscription_banner({
        intent: "success",
        subscribed_users,
        already_subscribed_users,
        subscribed_users_count,
        already_subscribed_users_count,
        is_total_subscriber_more_than_five,
        ignored_deactivated_users,
        ignored_deactivated_users_count,
    });
    scroll_util
        .get_content_element($stream_subscription_req_result_elem)
        .html(rendered_success_banner);
}

function update_notification_choice_checkbox(added_user_count: number): void {
    const $send_notification_checkbox = $(".send_notification_to_new_subscribers");
    const $send_notification_container = $(".send_notification_to_new_subscribers_container");
    if (added_user_count > realm.max_bulk_subscription_messages) {
        $send_notification_checkbox.prop("checked", false);
        $send_notification_checkbox.prop("disabled", true);
        $send_notification_container.addClass("control-label-disabled");
    } else {
        $send_notification_checkbox.prop("disabled", false);
        $send_notification_container.removeClass("control-label-disabled");
    }
}

async function stream_edit_update_notification_choice($loading_spinner: JQuery): Promise<void> {
    loading.make_indicator($loading_spinner, {
        height: 28, // 2em at 14px / 1em
    });
    const result = await add_subscribers_pill.get_pill_user_ids(pill_widget);
    loading.destroy_indicator($loading_spinner);
    if (result.status === "failed") {
        return;
    }
    update_notification_choice_checkbox(result.user_ids.length);
}

function update_remove_subscribers_section(
    user_can_remove_subscribers: boolean,
    $parent_container: JQuery,
): void {
    $parent_container
        .find(".remove-subscribers-section")
        .toggleClass("no-display", !user_can_remove_subscribers);
}

export function enable_subscriber_management({
    sub,
    $parent_container,
}: {
    sub: SettingsSubscription;
    $parent_container: JQuery;
}): void {
    const stream_id = sub.stream_id;

    const $pill_container = $parent_container.find(".add_subscribers_container .pill-container");

    // current_stream_id and pill_widget are module-level variables
    current_stream_id = stream_id;

    function get_potential_subscribers(): User[] {
        return peer_data.potential_subscribers(stream_id);
    }

    const $loading_spinner = $parent_container.find(".add-subscriber-loading-spinner");
    const pill_update_callback = function (): void {
        void stream_edit_update_notification_choice($loading_spinner);
    };
    pill_widget = add_subscribers_pill.create({
        $parent_container,
        $pill_container,
        get_potential_subscribers,
        onPillCreateAction: pill_update_callback,
        onPillRemoveAction: pill_update_callback,
        action_button_pill_update_callback: pill_update_callback,
        get_user_groups: user_groups.get_all_realm_user_groups,
        with_action_button: true,
    });

    $pill_container.find(".input").on("input", () => {
        $parent_container.find(".stream_subscription_request_result").empty();
    });

    const $remove_pill_container = $parent_container.find(
        ".remove_subscribers_container .pill-container",
    );

    function get_current_subscribers(): User[] {
        const subscriber_ids = peer_data.get_subscriber_ids_assert_loaded(stream_id);
        return people.get_users_from_ids(subscriber_ids);
    }

    remove_pill_widget = add_subscribers_pill.create({
        $parent_container,
        $pill_container: $remove_pill_container,
        get_potential_subscribers: get_current_subscribers,
        get_user_groups: user_groups.get_all_realm_user_groups,
        with_action_button: true,
        include_stream_pill: false,
    });

    $remove_pill_container.find(".input").on("input", () => {
        $parent_container.find(".stream_unsubscription_request_result").empty();
    });

    const user_can_remove_subscribers = stream_data.can_unsubscribe_others(sub);
    update_remove_subscribers_section(user_can_remove_subscribers, $parent_container);

    void render_subscriber_list_widget(sub, user_can_remove_subscribers, $parent_container);
}

async function render_subscriber_list_widget(
    sub: StreamSubscription,
    user_can_remove_subscribers: boolean,
    $parent_container: JQuery,
): Promise<void> {
    $(".subscriber_list_settings_container").toggleClass("no-display", true);
    loading.make_indicator($(".subscriber-list-settings-loading"), {
        text: $t({defaultMessage: "Loading…"}),
    });

    const user_ids = await peer_data.get_subscribers_with_possible_fetch(sub.stream_id, true);
    // The channel was deleted or we lost access to it while waiting.
    if (user_ids === null) {
        loading.destroy_indicator($(".subscriber-list-settings-loading"));
        return;
    }

    // Make sure we're still editing this stream after waiting for subscriber data.
    if (!hash_parser.is_editing_stream(sub.stream_id)) {
        blueslip.info("ignoring subscriber data for stream that is no longer being edited");
        return;
    }

    // We track a single subscribers_list_widget for this module, since we
    // only ever have one list of subscribers visible at a time.
    subscribers_list_widget = make_list_widget({
        $parent_container,
        name: "stream_subscribers",
        user_ids,
        user_can_remove_subscribers,
    });
    loading.destroy_indicator($(".subscriber-list-settings-loading"));
    $(".subscriber_list_settings_container").toggleClass("no-display", false);
}

function make_list_widget({
    $parent_container,
    name,
    user_ids,
    user_can_remove_subscribers,
}: {
    $parent_container: JQuery;
    name: string;
    user_ids: number[];
    user_can_remove_subscribers: boolean;
}): ListWidgetType<User, User> {
    const users = people.get_users_from_ids(user_ids);
    people.sort_but_pin_current_user_on_top(users);

    const $list_container = $parent_container.find(".subscriber_table");
    $list_container.empty();

    const $simplebar_container = $parent_container.find(".subscriber_list_container");

    return ListWidget.create($list_container, users, {
        name,
        get_item: ListWidget.default_get_item,
        modifier_html(item) {
            return format_member_list_elem(item, user_can_remove_subscribers);
        },
        filter: {
            $element: $parent_container.find<HTMLInputElement>("input.search"),
            predicate(person, value) {
                const matcher = people.build_person_matcher(value);
                const match = matcher(person);

                return match;
            },
        },
        $parent_container: $("#stream_members_list").expectOne(),
        sort_fields: {
            email: user_sort.sort_email,
            id: user_sort.sort_user_id,
            ...ListWidget.generic_sort_functions("alphabetic", ["full_name"]),
        },
        $simplebar_container,
    });
}

function subscribe_new_users({pill_user_ids}: {pill_user_ids: number[]}): void {
    const sub = get_sub(current_stream_id);
    if (!sub) {
        return;
    }

    const deactivated_users = new Set<number>();
    const active_user_ids = pill_user_ids.filter((user_id) => {
        if (!people.is_person_active(user_id)) {
            deactivated_users.add(user_id);
            return false;
        }
        return true;
    });

    const user_id_set = new Set(active_user_ids);

    if (user_id_set.has(current_user.user_id) && sub.subscribed) {
        // We don't want to send a request to subscribe ourselves
        // if we are already subscribed to this stream. This
        // case occurs when creating user pills from a stream.
        user_id_set.delete(current_user.user_id);
    }
    let ignored_deactivated_users: User[] = [];
    if (deactivated_users.size > 0) {
        const ignored_deactivated_user_ids = [...deactivated_users];
        ignored_deactivated_users = ignored_deactivated_user_ids.map((user_id) =>
            people.get_by_user_id(user_id),
        );
    }

    const user_ids = [...user_id_set];
    if (user_ids.length === 0) {
        // No need to make a network call in this case.
        // This will show "All users were already subscribed."
        pill_widget.clear();
        show_stream_subscription_request_success_result({
            subscribed_users: [],
            already_subscribed_users: [],
            ignored_deactivated_users,
        });
        return;
    }

    const $pill_widget_button_wrapper = $(".add_subscriber_button_wrapper");
    const $add_subscriber_button = $pill_widget_button_wrapper.find(".add-subscriber-button");
    $add_subscriber_button.prop("disabled", true);
    const $add_subscribers_container = $(".edit_subscribers_for_stream .add_subscribers_container");
    add_subscribers_pill.set_pill_input_disabled(
        $add_subscribers_container,
        "add_subscribers_disabled",
        true,
    );
    buttons.show_button_loading_indicator($add_subscriber_button);

    function invite_success(raw_data: unknown): void {
        add_subscribers_pill.set_pill_input_disabled(
            $add_subscribers_container,
            "add_subscribers_disabled",
            false,
        );
        const data = add_user_ids_api_response_schema.parse(raw_data);
        pill_widget.clear();
        const subscribed_users = Object.keys(data.subscribed).map((user_id) =>
            people.get_by_user_id(Number(user_id)),
        );
        const already_subscribed_users = Object.keys(data.already_subscribed).map((user_id) =>
            people.get_by_user_id(Number(user_id)),
        );

        const $check_icon = $pill_widget_button_wrapper.find(".check");

        $check_icon.removeClass("hidden-below");
        $add_subscriber_button.addClass("hidden-below");
        setTimeout(() => {
            $check_icon.addClass("hidden-below");
            $add_subscriber_button.removeClass("hidden-below");
            buttons.hide_button_loading_indicator($add_subscriber_button);
            // To undo the effect of hide_button_loading_indicator enabling the button.
            // This will keep the `Add` button disabled when input is empty.
            $add_subscriber_button.prop("disabled", true);
        }, 1000);

        show_stream_subscription_request_success_result({
            subscribed_users,
            already_subscribed_users,
            ignored_deactivated_users,
        });
    }

    function invite_failure(xhr: JQuery.jqXHR): void {
        buttons.hide_button_loading_indicator($add_subscriber_button);
        add_subscribers_pill.set_pill_input_disabled(
            $add_subscribers_container,
            "add_subscribers_disabled",
            false,
        );

        let error_message = "Failed to subscribe user!";
        const parsed = z
            .object({
                result: z.literal("error"),
                msg: z.string(),
                code: z.string(),
            })
            .safeParse(xhr.responseJSON);

        if (parsed.success) {
            error_message = parsed.data.msg;
        }
        show_stream_subscription_request_error_result(error_message);
    }

    subscriber_api.add_user_ids_to_stream(
        user_ids,
        sub,
        $("#send_notification_to_new_subscribers").is(":checked"),
        invite_success,
        invite_failure,
    );
}

// Bulk removals of at least this many subscribers prompt a confirmation,
// since they unsubscribe a lot of people at once and are tedious to undo.
const BULK_UNSUBSCRIBE_CONFIRMATION_THRESHOLD = 10;

export type UnsubscribeModalProps = {
    needs_modal: boolean;
    show_private_stream_warning: boolean;
    unsubscribing_other_user: boolean;
    organization_will_lose_content_access: boolean;
};

export function compute_unsubscribe_modal_props({
    invite_only,
    subscribed_target_ids,
    sub_count,
    self_user_id,
    self_can_rejoin,
    nobody_can_subscribe,
}: {
    invite_only: boolean;
    subscribed_target_ids: number[];
    sub_count: number;
    self_user_id: number;
    self_can_rejoin: boolean;
    nobody_can_subscribe: boolean;
}): UnsubscribeModalProps {
    if (subscribed_target_ids.length === 0) {
        return {
            needs_modal: false,
            show_private_stream_warning: false,
            unsubscribing_other_user: true,
            organization_will_lose_content_access: false,
        };
    }

    let show_private_stream_warning = false;
    let unsubscribing_other_user = true;
    let organization_will_lose_content_access = false;

    if (invite_only) {
        const unsubscribing_self = subscribed_target_ids.includes(self_user_id);
        const self_without_rejoin = unsubscribing_self && !self_can_rejoin;
        const will_empty_channel = subscribed_target_ids.length === sub_count;
        const organization_will_lose_access = will_empty_channel && nobody_can_subscribe;
        // Only warn when the modal has something to say; emptying a channel
        // that still allows subscribing is recoverable, so it needs no warning.
        if (self_without_rejoin || organization_will_lose_access) {
            show_private_stream_warning = true;
            unsubscribing_other_user = !self_without_rejoin;
            organization_will_lose_content_access = organization_will_lose_access;
        }
    }

    const is_large_removal =
        subscribed_target_ids.length >= BULK_UNSUBSCRIBE_CONFIRMATION_THRESHOLD;

    return {
        needs_modal: show_private_stream_warning || is_large_removal,
        show_private_stream_warning,
        unsubscribing_other_user,
        organization_will_lose_content_access,
    };
}

export function unsubscribe_users({pill_user_ids}: {pill_user_ids: number[]}): void {
    const sub = get_sub(current_stream_id);
    if (!sub) {
        return;
    }

    const subscriber_ids = new Set(peer_data.get_subscriber_ids_assert_loaded(current_stream_id));
    const user_id_set = new Set(pill_user_ids);

    const subscribed_target_ids: number[] = [];
    const already_not_subscribed_ids: number[] = [];
    for (const user_id of user_id_set) {
        if (subscriber_ids.has(user_id)) {
            subscribed_target_ids.push(user_id);
        } else {
            already_not_subscribed_ids.push(user_id);
        }
    }

    const already_not_subscribed_users = already_not_subscribed_ids.map((user_id) =>
        people.get_by_user_id(user_id),
    );

    if (subscribed_target_ids.length === 0) {
        remove_pill_widget.clear();
        show_stream_unsubscription_request_success_result({
            unsubscribed_users: [],
            already_not_subscribed_users,
        });
        return;
    }

    function do_unsubscribe(): void {
        assert(sub !== undefined);
        const stream_sub = sub;
        const $pill_widget_button_wrapper = $(".remove_subscriber_button_wrapper");
        const $remove_button = $pill_widget_button_wrapper.find(".remove-subscriber-button-bulk");
        const $remove_subscribers_container = $(
            ".edit_subscribers_for_stream .remove_subscribers_container",
        );
        $remove_button.prop("disabled", true);
        add_subscribers_pill.set_pill_input_disabled(
            $remove_subscribers_container,
            "remove_subscribers_disabled",
            true,
        );
        buttons.show_button_loading_indicator($remove_button);

        function removal_success(raw_data: unknown): void {
            if (stream_sub.stream_id !== current_stream_id) {
                blueslip.info("Response for subscription removal came too late.");
                return;
            }
            add_subscribers_pill.set_pill_input_disabled(
                $remove_subscribers_container,
                "remove_subscribers_disabled",
                false,
            );
            // The API response is per-stream, not per-user, so we report
            // our client-side intersection in the banner.
            const data = remove_user_id_api_response_schema.parse(raw_data);
            remove_pill_widget.clear();

            const stream_was_updated = data.removed.length > 0;
            const targeted_users = subscribed_target_ids.map((user_id) =>
                people.get_by_user_id(user_id),
            );
            // If the server removed nobody here (e.g. a concurrent removal got
            // there first), report the targets as already unsubscribed.
            const unsubscribed_users = stream_was_updated ? targeted_users : [];
            const banner_already_not_subscribed_users = stream_was_updated
                ? already_not_subscribed_users
                : [...already_not_subscribed_users, ...targeted_users];

            const $check_icon = $pill_widget_button_wrapper.find(".check");
            $check_icon.removeClass("hidden-below");
            $remove_button.addClass("hidden-below");
            setTimeout(() => {
                $check_icon.addClass("hidden-below");
                $remove_button.removeClass("hidden-below");
                buttons.hide_button_loading_indicator($remove_button);
                // To undo the effect of hide_button_loading_indicator enabling the button.
                // This will keep the `Remove` button disabled when input is empty.
                $remove_button.prop(
                    "disabled",
                    !remove_pill_widget.is_pending() && remove_pill_widget.items().length === 0,
                );
            }, 1000);

            show_stream_unsubscription_request_success_result({
                unsubscribed_users,
                already_not_subscribed_users: banner_already_not_subscribed_users,
            });
        }

        function removal_failure(xhr: JQuery.jqXHR): void {
            if (stream_sub.stream_id !== current_stream_id) {
                blueslip.info("Response for subscription removal came too late.");
                return;
            }
            buttons.hide_button_loading_indicator($remove_button);
            add_subscribers_pill.set_pill_input_disabled(
                $remove_subscribers_container,
                "remove_subscribers_disabled",
                false,
            );

            let error_message = $t({defaultMessage: "Error removing users from this channel."});
            const parsed = z
                .object({
                    result: z.literal("error"),
                    msg: z.string(),
                    code: z.string(),
                })
                .safeParse(xhr.responseJSON);

            if (parsed.success) {
                error_message = parsed.data.msg;
            }
            show_stream_unsubscription_request_error_result(error_message);
        }

        subscriber_api.remove_user_ids_from_stream(
            subscribed_target_ids,
            stream_sub,
            removal_success,
            removal_failure,
        );
    }

    const nobody_can_subscribe =
        user_groups.is_setting_group_set_to_nobody_group(sub.can_subscribe_group) &&
        user_groups.is_setting_group_set_to_nobody_group(sub.can_add_subscribers_group);
    const modal_props = compute_unsubscribe_modal_props({
        invite_only: sub.invite_only,
        subscribed_target_ids,
        sub_count: peer_data.get_subscriber_count(current_stream_id),
        self_user_id: current_user.user_id,
        self_can_rejoin: stream_data.has_content_access_via_group_permissions(sub),
        nobody_can_subscribe,
    });

    if (!modal_props.needs_modal) {
        do_unsubscribe();
        return;
    }

    const stream_name_with_privacy_symbol_html = render_decorated_channel_name({
        inline_with_text: true,
        stream: sub,
    });
    const modal_content_html = modal_props.show_private_stream_warning
        ? render_unsubscribe_private_stream_modal({
              unsubscribing_other_user: modal_props.unsubscribing_other_user,
              organization_will_lose_content_access:
                  modal_props.organization_will_lose_content_access,
          })
        : render_confirm_bulk_unsubscribe_modal({
              unsubscribed_count: subscribed_target_ids.length,
              already_not_subscribed_count: already_not_subscribed_ids.length,
          });

    const unsubscribing_self_only =
        subscribed_target_ids.length === 1 && subscribed_target_ids[0] === current_user.user_id;
    const modal_title_html = unsubscribing_self_only
        ? $t_html(
              {defaultMessage: "Unsubscribe from <z-link></z-link>?"},
              {"z-link": () => stream_name_with_privacy_symbol_html},
          )
        : $t_html(
              {
                  defaultMessage:
                      "Unsubscribe {count, plural, one {# user} other {# users}} from <z-link></z-link>?",
              },
              {
                  count: subscribed_target_ids.length,
                  "z-link": () => stream_name_with_privacy_symbol_html,
              },
          );

    confirm_dialog.launch({
        modal_title_html,
        modal_content_html,
        on_click: do_unsubscribe,
    });
}

function remove_subscriber({
    stream_id,
    target_user_id,
    $list_entry,
    $remove_button,
}: {
    stream_id: number;
    target_user_id: number;
    $list_entry: JQuery;
    $remove_button: JQuery;
}): void {
    const sub = get_sub(stream_id);
    if (!sub) {
        return;
    }

    function removal_success(raw_data: unknown): void {
        const data = remove_user_id_api_response_schema.parse(raw_data);

        if (stream_id !== current_stream_id) {
            blueslip.info("Response for subscription removal came too late.");
            return;
        }

        if (data.removed.length > 0) {
            // Remove the user from the subscriber list.
            $list_entry.remove();
            // The rest of the work is done via the subscription -> remove event we will get
        }
    }

    function removal_failure(): void {
        buttons.hide_button_loading_indicator($remove_button);
        const error_message = $t({defaultMessage: "Error removing user from this channel."});
        show_stream_subscription_request_error_result(error_message);
    }

    function do_remove_subscriber(): void {
        buttons.show_button_loading_indicator($remove_button);
        assert(sub !== undefined);
        subscriber_api.remove_user_id_from_stream(
            target_user_id,
            sub,
            removal_success,
            removal_failure,
        );
    }

    const modal_props = compute_unsubscribe_modal_props({
        invite_only: sub.invite_only,
        subscribed_target_ids: [target_user_id],
        sub_count: peer_data.get_subscriber_count(stream_id),
        self_user_id: current_user.user_id,
        self_can_rejoin: stream_data.has_content_access_via_group_permissions(sub),
        nobody_can_subscribe:
            user_groups.is_setting_group_set_to_nobody_group(sub.can_subscribe_group) &&
            user_groups.is_setting_group_set_to_nobody_group(sub.can_add_subscribers_group),
    });

    if (!modal_props.needs_modal) {
        do_remove_subscriber();
        return;
    }

    const stream_name_with_privacy_symbol_html = render_decorated_channel_name({
        inline_with_text: true,
        stream: sub,
    });

    const modal_content_html = render_unsubscribe_private_stream_modal({
        unsubscribing_other_user: modal_props.unsubscribing_other_user,
        organization_will_lose_content_access: modal_props.organization_will_lose_content_access,
    });

    const modal_title_html = people.is_my_user_id(target_user_id)
        ? $t_html(
              {defaultMessage: "Unsubscribe from <z-link></z-link>?"},
              {"z-link": () => stream_name_with_privacy_symbol_html},
          )
        : $t_html(
              {defaultMessage: "Unsubscribe {full_name} from <z-link></z-link>?"},
              {
                  full_name: people.get_full_name(target_user_id),
                  "z-link": () => stream_name_with_privacy_symbol_html,
              },
          );

    confirm_dialog.launch({
        modal_title_html,
        modal_content_html,
        on_click: do_remove_subscriber,
    });
}

export function update_subscribers_list(sub: StreamSubscription): void {
    // This is for the "Subscribers" tab of the right panel.
    // Render subscriptions only if stream settings is open
    if (!hash_parser.is_editing_stream(sub.stream_id)) {
        return;
    }

    if (sub.stream_id !== current_stream_id) {
        // This should never happen if the prior check works correctly.
        blueslip.error("current_stream_id does not match sub.stream_id for some reason");
        return;
    }

    if (!stream_data.can_view_subscribers(sub)) {
        $(".subscriber_list_settings_container").hide();
    } else {
        // Re-render the whole list when we add new users.  This is
        // inefficient for the single-user case, but using the big-hammer
        // approach is superior when you do things like add subscribers
        // from an existing stream or a user group.
        const subscriber_ids = peer_data.get_subscriber_ids_assert_loaded(sub.stream_id);
        update_subscribers_list_widget(subscriber_ids);
    }
}

function update_subscribers_list_widget(subscriber_ids: number[]): void {
    // This can happen if we're still fetching user ids in
    // `render_subscriber_list_widget`, but we'll render the widget with
    // fetched ids after the fetch is complete, so we don't need to do
    // anything here.
    if (subscribers_list_widget === undefined) {
        return;
    }
    // This re-renders the subscribers_list_widget with a new
    // list of subscriber_ids.
    const users = people.get_users_from_ids(subscriber_ids);
    people.sort_but_pin_current_user_on_top(users);
    subscribers_list_widget.replace_list_data(users);
    $(".subscriber_list_settings_container").show();
}

export function rerender_subscribers_list(sub: sub_store.StreamSubscription): void {
    if (!hash_parser.is_editing_stream(sub.stream_id)) {
        blueslip.info("ignoring subscription for stream that is no longer being edited");
        return;
    }

    if (sub.stream_id !== current_stream_id) {
        // This should never happen if the prior check works correctly.
        blueslip.error("current_stream_id does not match sub.stream_id for some reason");
        return;
    }

    if (!stream_data.can_view_subscribers(sub)) {
        return;
    }

    const user_can_remove_subscribers = stream_data.can_unsubscribe_others(sub);
    const $parent_container = stream_settings_containers
        .get_edit_container(sub)
        .find(".edit_subscribers_for_stream");

    $parent_container.find(".subscriber-list-box").html(
        render_stream_members_table({
            can_remove_subscribers: user_can_remove_subscribers,
        }),
    );
    update_remove_subscribers_section(user_can_remove_subscribers, $parent_container);
    void render_subscriber_list_widget(sub, user_can_remove_subscribers, $parent_container);
}

export function initialize(): void {
    add_subscribers_pill.set_up_handlers({
        get_pill_widget: () => pill_widget,
        $parent_container: $("#channels_overlay_container"),
        pill_selector: ".edit_subscribers_for_stream .add_subscribers_container .pill-container",
        button_selector: ".edit_subscribers_for_stream .add-subscriber-button",
        spinner_selector: ".edit_subscribers_for_stream .add-subscriber-loading-spinner",
        disabled_class: "add_subscribers_disabled",
        action: subscribe_new_users,
    });

    add_subscribers_pill.set_up_handlers({
        get_pill_widget: () => remove_pill_widget,
        $parent_container: $("#channels_overlay_container"),
        pill_selector: ".edit_subscribers_for_stream .remove_subscribers_container .pill-container",
        button_selector: ".edit_subscribers_for_stream .remove-subscriber-button-bulk",
        disabled_class: "remove_subscribers_disabled",
        action: unsubscribe_users,
    });

    $("#channels_overlay_container").on(
        "click",
        ".edit_subscribers_for_stream .remove-subscriber-button",
        function (this: HTMLElement, e): void {
            e.preventDefault();

            const $list_entry = $(this).closest("tr");
            const target_user_id = Number.parseInt($list_entry.attr("data-subscriber-id")!, 10);
            const stream_id = current_stream_id;
            const $remove_button = $(this).closest(".remove-subscriber-button");
            remove_subscriber({stream_id, target_user_id, $list_entry, $remove_button});
        },
    );
}
