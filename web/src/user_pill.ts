import assert from "minimalistic-assert";

import render_input_pill from "../templates/input_pill.hbs";

import * as blueslip from "./blueslip.ts";
import * as group_permission_settings from "./group_permission_settings.ts";
import {$t} from "./i18n.ts";
import type {InputPillConfig, InputPillContainer} from "./input_pill.ts";
import * as input_pill from "./input_pill.ts";
import type {User} from "./people.ts";
import * as people from "./people.ts";
import type {
    CombinedPill,
    CombinedPillContainer,
    GroupSettingPillContainer,
} from "./typeahead_helper.ts";
import * as user_status from "./user_status.ts";

// This will be used for pills for things like composing
// direct messages or adding users to a stream/group.

export type UserPill = {
    type: "user";
    user_id: number;
    email: string;
    full_name: string;
    img_src?: string;
    deactivated?: boolean;
    status_emoji_info?: user_status.UserStatusEmojiInfo | undefined;
    should_add_guest_user_indicator?: boolean;
    is_bot?: boolean;
    is_placeholder_user?: boolean;
};

export type UserPillWidget = InputPillContainer<UserPill>;

export type UserPillData = {type: "user"; user: User};

export function create_item_from_user_id(
    user_id: string,
    current_items: CombinedPill[],
    pill_config?: InputPillConfig,
): input_pill.InputPillCreationResult<UserPill> {
    const existing_users = current_items.filter((item): item is UserPill => item.type === "user");
    const existing_user_id = people.get_user_id_from_text(user_id, existing_users);
    const existing_user = existing_users.find((user) => user.user_id === existing_user_id);

    if (existing_user) {
        return user_already_added_error(existing_user);
    }

    const user = people.maybe_get_user_by_id(Number(user_id), true);
    if (!user) {
        return undefined;
    }

    if (pill_config?.exclude_inaccessible_users && user.is_inaccessible_user) {
        return undefined;
    }

    const avatar_url = people.small_avatar_url_for_person(user);

    const status_emoji_info = user_status.get_status_emoji(user.user_id);

    const item: UserPill = {
        type: "user",
        full_name: user.full_name,
        user_id: user.user_id,
        email: user.email,
        img_src: avatar_url,
        deactivated: false,
        status_emoji_info,
        should_add_guest_user_indicator: people.should_add_guest_user_indicator(user.user_id),
        is_bot: user.is_bot,
        is_placeholder_user: user.is_placeholder_user ?? false,
    };

    // We pass deactivated true for a deactivated user
    //
    // We consider inaccessible users as active to avoid
    // falsely showing the user as deactivated as we do
    // not have any information about whether they are
    // active or not.
    if (!people.is_person_active(user.user_id) && !user.is_inaccessible_user) {
        item.deactivated = true;
    }

    return item;
}

export function get_unique_full_name_from_item(item: UserPill): string {
    return people.get_unique_full_name(item.full_name, item.user_id);
}

function user_already_added_error(user: UserPill): input_pill.InputPillCreationError {
    return {
        kind: "error",
        message: $t(
            {defaultMessage: "{user} is already added."},
            {user: get_unique_full_name_from_item(user)},
        ),
    };
}

export function make_user_error(
    user_id: number,
    get_message: (user_name: string) => string,
): input_pill.InputPillCreationError {
    const user = people.get_by_user_id(user_id);
    const user_name = people.get_unique_full_name(user.full_name, user.user_id);

    return {
        kind: "error",
        message: get_message(user_name),
    };
}

export function get_already_member_error(
    user_id: number,
    is_member: ((user_id: number) => boolean) | undefined,
    get_message: (user_name: string) => string,
): input_pill.InputPillCreationError | undefined {
    if (is_member?.(user_id)) {
        return make_user_error(user_id, get_message);
    }

    return undefined;
}

export function create_pill_data(person: User): UserPill {
    return {
        type: "user",
        full_name: person.full_name,
        user_id: person.user_id,
        email: person.email,
        img_src: people.small_avatar_url_for_person(person),
        status_emoji_info: user_status.get_status_emoji(person.user_id),
        should_add_guest_user_indicator: people.should_add_guest_user_indicator(person.user_id),
        is_bot: person.is_bot,
        is_placeholder_user: person.is_placeholder_user ?? false,
        deactivated: !people.is_person_active(person.user_id) && !person.is_inaccessible_user,
    };
}

export function append_person(
    opts: {
        person: User;
        pill_widget: UserPillWidget | CombinedPillContainer | GroupSettingPillContainer;
    },
    execute_oncreate_callback = true,
): void {
    const pill_widget = opts.pill_widget;
    const pill_data = create_pill_data(opts.person);
    pill_widget.appendValidatedData(pill_data, false, !execute_oncreate_callback);
    pill_widget.clear_text();
}

export function get_user_ids(
    pill_widget: UserPillWidget | CombinedPillContainer | GroupSettingPillContainer,
): number[] {
    const items = pill_widget.items();
    return items.flatMap((item) => (item.type === "user" ? item.user_id : []));
}

export function has_unconverted_data(pill_widget: UserPillWidget): boolean {
    // This returns true if we have text that hasn't been
    // turned into pills.
    if (pill_widget.is_pending()) {
        return true;
    }

    const items = pill_widget.items();
    const has_unknown_items = items.some((item) => item.user_id === undefined);

    return has_unknown_items;
}

export function typeahead_source(
    pill_widget: UserPillWidget | CombinedPillContainer | GroupSettingPillContainer,
    exclude_bots?: boolean,
    setting_name?: string,
    setting_type?: "realm" | "stream" | "group",
): UserPillData[] {
    let users = exclude_bots ? people.get_realm_active_human_users() : people.get_realm_users();
    users = people.filter_placeholder_users(users);
    if (setting_name !== undefined) {
        assert(setting_type !== undefined);
        const group_setting_config = group_permission_settings.get_group_permission_setting_config(
            setting_name,
            setting_type,
        );
        assert(group_setting_config !== undefined);
        if (!group_setting_config.allow_everyone_group) {
            users = users.filter((user) => !user.is_guest);
        }
    }
    return filter_taken_users(users, pill_widget).map((user) => ({type: "user", user}));
}

export function filter_taken_users(
    items: User[],
    pill_widget: UserPillWidget | CombinedPillContainer | GroupSettingPillContainer,
): User[] {
    const taken_user_ids = get_user_ids(pill_widget);
    items = items.filter((item) => !taken_user_ids.includes(item.user_id));
    return items;
}

export function append_user(
    user: User,
    pills: UserPillWidget | CombinedPillContainer | GroupSettingPillContainer,
    execute_oncreate_callback = true,
): void {
    if (user) {
        append_person(
            {
                pill_widget: pills,
                person: user,
            },
            execute_oncreate_callback,
        );
    } else {
        blueslip.warn("Undefined user in function append_user");
    }
}

export function get_display_value_from_item(item: UserPill): string {
    return item.full_name ?? item.email;
}

export function update_pill_full_name(
    pill_widget: UserPillWidget,
    user_id: number,
    full_name: string,
): void {
    const pill = pill_widget.getPillByPredicate((item) => item.user_id === user_id);
    if (!pill) {
        return;
    }
    pill_widget.updatePill(pill.$element[0]!, {...pill.item, full_name});
}

export function update_placeholder_user_pills(
    pill_widget: UserPillWidget | CombinedPillContainer | GroupSettingPillContainer,
): void {
    for (const item of pill_widget.items()) {
        if (item.type !== "user" || !item.is_placeholder_user) {
            continue;
        }
        const user = people.maybe_get_user_by_id(item.user_id, true);
        if (user === undefined || user.is_placeholder_user) {
            continue;
        }
        const pill = pill_widget.getPillByPredicate(
            (pill_item: CombinedPill) =>
                pill_item.type === "user" && pill_item.user_id === item.user_id,
        );
        assert(pill !== undefined);
        // updatePill doesn't run the widget's create and remove
        // callbacks, so this isn't treated as an edit by the user.
        pill_widget.updatePill(pill.$element[0]!, create_pill_data(user));
    }
}

export function generate_pill_html(item: UserPill, show_user_status_emoji = false): string {
    let status_emoji_info;
    let has_status;
    if (show_user_status_emoji) {
        has_status = item.status_emoji_info !== undefined;
        if (has_status) {
            status_emoji_info = item.status_emoji_info;
        }
    }
    return render_input_pill({
        display_value: get_display_value_from_item(item),
        has_image: item.img_src !== undefined,
        deactivated: item.deactivated,
        should_add_guest_user_indicator: item.should_add_guest_user_indicator,
        user_id: item.user_id,
        img_src: item.img_src,
        has_status,
        status_emoji_info,
        is_bot: item.is_bot,
        is_placeholder_user: item.is_placeholder_user,
    });
}

export function create_pills(
    $pill_container: JQuery,
    pill_config?: InputPillConfig,
): input_pill.InputPillContainer<UserPill> {
    const pills = input_pill.create({
        $container: $pill_container,
        pill_config,
        create_item_from_text: create_item_from_user_id,
        get_text_from_item: get_unique_full_name_from_item,
        get_display_value_from_item,
        generate_pill_html,
    });
    return pills;
}
