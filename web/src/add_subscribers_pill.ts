import assert from "minimalistic-assert";

import * as blueslip from "./blueslip.ts";
import {$t} from "./i18n.ts";
import * as input_pill from "./input_pill.ts";
import * as keydown_util from "./keydown_util.ts";
import * as loading from "./loading.ts";
import type {User} from "./people.ts";
import * as people from "./people.ts";
import * as pill_typeahead from "./pill_typeahead.ts";
import * as stream_pill from "./stream_pill.ts";
import type {UserIdsFetchResult} from "./stream_pill.ts";
import type {CombinedPill, CombinedPillContainer} from "./typeahead_helper.ts";
import * as user_group_pill from "./user_group_pill.ts";
import * as user_groups from "./user_groups.ts";
import type {UserGroup} from "./user_groups.ts";
import * as user_pill from "./user_pill.ts";

export function create_item_from_text(
    text: string,
    current_items: CombinedPill[],
    is_user_subscribed?: (user_id: number) => boolean,
): input_pill.InputPillCreationResult<CombinedPill> {
    const funcs = [
        stream_pill.create_item_from_stream_name,
        user_group_pill.create_item_from_group_name,
        user_pill.create_item_from_user_id,
    ];
    for (const func of funcs) {
        const item = func(text, current_items);
        if (!item) {
            continue;
        }

        if (input_pill.is_creation_error(item)) {
            return item;
        }

        if (item.type === "user") {
            const error = user_pill.get_already_member_error(
                item.user_id,
                is_user_subscribed,
                (user_name) =>
                    $t(
                        {defaultMessage: "{user} is already subscribed to this channel"},
                        {user: user_name},
                    ),
            );
            if (error) {
                return error;
            }
        }

        return item;
    }

    const existing_users = current_items.filter(
        (item): item is user_pill.UserPill => item.type === "user",
    );
    const user_id = people.get_user_id_from_text(text, existing_users);

    if (user_id !== undefined) {
        return user_pill.get_already_member_error(user_id, is_user_subscribed, (user_name) =>
            $t(
                {defaultMessage: "{user} is already subscribed to this channel."},
                {user: user_name},
            ),
        );
    }

    return {
        kind: "error",
        message: $t(
            {defaultMessage: 'No user, group or channel matches "{text}".'},
            {text: text.trim()},
        ),
    };
}

export function get_text_from_item(item: CombinedPill): string {
    let text: string;
    switch (item.type) {
        case "stream":
            text = stream_pill.get_stream_name_from_item(item);
            break;
        case "user_group":
            text = user_group_pill.get_group_name_from_item(item);
            break;
        case "user":
            text = user_pill.get_unique_full_name_from_item(item);
            break;
    }
    return text;
}

export function set_up_pill_typeahead({
    pill_widget,
    $pill_container,
    get_users,
    get_user_groups,
    for_stream_subscribers,
}: {
    pill_widget: CombinedPillContainer;
    $pill_container: JQuery;
    get_users: () => User[];
    get_user_groups?: () => UserGroup[];
    for_stream_subscribers: boolean;
}): void {
    const opts: {
        user_source: () => User[];
        stream: boolean;
        user_group: boolean;
        user: boolean;
        user_group_source?: () => UserGroup[];
        for_stream_subscribers: boolean;
    } = {
        user_source: get_users,
        stream: true,
        user_group: true,
        user: true,
        for_stream_subscribers,
    };
    if (get_user_groups !== undefined) {
        opts.user_group_source = get_user_groups;
    }
    pill_typeahead.set_up_combined($pill_container.find(".input"), pill_widget, opts);
}

export function get_display_value_from_item(item: CombinedPill): string {
    if (item.type === "user_group") {
        const group = user_groups.get_user_group_from_id(item.group_id);
        return user_groups.get_display_group_name(group.name);
    }
    if (item.type === "stream") {
        return stream_pill.get_display_value_from_item(item);
    }
    assert(item.type === "user");
    return user_pill.get_display_value_from_item(item);
}

export function generate_pill_html(item: CombinedPill): string {
    if (item.type === "user_group") {
        return user_group_pill.generate_pill_html(item);
    }
    if (item.type === "user") {
        return user_pill.generate_pill_html(item);
    }
    assert(item.type === "stream");
    return stream_pill.generate_pill_html(item);
}

export function set_up_handlers_for_add_button_state(
    pill_widget: CombinedPillContainer | user_group_pill.UserGroupPillWidget,
    $pill_container: JQuery,
    pill_update_callback?: () => void,
): void {
    const $pill_widget_input = $pill_container.find(".input");
    const $pill_widget_button = $pill_container.closest(".add-button-container").find("button");
    // Disable the add button first time the pill container is created.
    $pill_widget_button.prop("disabled", true);

    // If all the pills are removed, disable the add button.
    pill_widget.onPillRemove(() => {
        $pill_widget_button.prop("disabled", pill_widget.items().length === 0);
        if (pill_update_callback) {
            pill_update_callback();
        }
    });
    // If a pill is added, enable the add button.
    pill_widget.onPillCreate(() => {
        $pill_widget_button.prop("disabled", false);
        if (pill_update_callback) {
            pill_update_callback();
        }
    });
    // Disable the add button when there is no pending text that can be converted
    // into a pill and the number of existing pills is zero.
    $pill_widget_input.on("input", () =>
        $pill_widget_button.prop(
            "disabled",
            !pill_widget.is_pending() && pill_widget.items().length === 0,
        ),
    );
}

export function create({
    $parent_container,
    $pill_container,
    $error_element,
    get_potential_subscribers,
    get_user_groups,
    with_add_button,
    onPillCreateAction,
    onPillRemoveAction,
    add_button_pill_update_callback,
    onTextInputCallback,
    is_user_subscribed,
}: {
    $parent_container: JQuery;
    $pill_container: JQuery;
    $error_element: JQuery;
    get_potential_subscribers: () => User[];
    get_user_groups: () => UserGroup[];
    with_add_button: boolean;
    onPillCreateAction?: (pill_user_ids: number[]) => void;
    onPillRemoveAction?: (pill_user_ids: number[]) => void;
    add_button_pill_update_callback?: () => void;
    onTextInputCallback?: () => void;
    is_user_subscribed?: (user_id: number) => boolean;
}): CombinedPillContainer {
    const pill_widget = input_pill.create<CombinedPill>({
        $container: $pill_container,
        $error_element,
        create_item_from_text: (text, existing_items) =>
            create_item_from_text(text, existing_items, is_user_subscribed),
        get_text_from_item,
        get_display_value_from_item,
        generate_pill_html,
        show_outline_on_invalid_input: true,
    });

    if (onPillCreateAction) {
        // Each pill starts its own subscriber fetch, and a fetch waits
        // only for the pills present when it started, so only the most
        // recent fetch knows about every pill and may hide the spinner.
        let latest_fetch_id = 0;
        const $loading_spinner = $parent_container.find(".add-subscriber-loading-spinner");
        pill_widget.onPillCreate(() => {
            void (async () => {
                latest_fetch_id += 1;
                const fetch_id = latest_fetch_id;
                loading.make_indicator($loading_spinner, {
                    height: 28, // 2em at 14px / 1em
                });
                const result = await get_pill_user_ids(pill_widget);
                if (fetch_id !== latest_fetch_id) {
                    return;
                }
                if (result.status === "success") {
                    onPillCreateAction(result.user_ids);
                }
                loading.destroy_indicator($loading_spinner);
            })();
        });
    }

    if (onPillRemoveAction) {
        pill_widget.onPillRemove(() => {
            void (async () => {
                const result = await get_pill_user_ids(pill_widget);
                if (result.status === "failed") {
                    return;
                }
                onPillRemoveAction(result.user_ids);
            })();
        });
    }

    if (onTextInputCallback) {
        pill_widget.onTextInputHook(() => {
            onTextInputCallback();
        });
    }

    function get_users(): User[] {
        const potential_subscribers = get_potential_subscribers();
        return user_pill.filter_taken_users(potential_subscribers, pill_widget);
    }

    function get_groups(): UserGroup[] {
        let groups = get_user_groups();
        groups = groups.filter((item) => item.name !== "role:nobody");
        return user_group_pill.filter_taken_groups(groups, pill_widget);
    }

    set_up_pill_typeahead({
        pill_widget,
        $pill_container,
        get_users,
        get_user_groups: get_groups,
        for_stream_subscribers: true,
    });

    if (with_add_button) {
        set_up_handlers_for_add_button_state(
            pill_widget,
            $pill_container,
            add_button_pill_update_callback,
        );
    }

    return pill_widget;
}

export function append_user_group_from_name(
    user_group_name: string,
    pill_widget: CombinedPillContainer,
): void {
    const user_group = user_groups.get_user_group_from_name(user_group_name);
    if (user_group === undefined) {
        // This shouldn't happen, but we'll give a warning for now if it
        // does.
        blueslip.error("User group with the given name does not exist.");
        return;
    }

    user_group_pill.append_user_group(user_group, pill_widget);
}

export async function get_pill_user_ids(
    pill_widget: CombinedPillContainer,
): Promise<UserIdsFetchResult> {
    const stream_result = await stream_pill.get_user_ids(pill_widget);
    if (stream_result.status === "failed") {
        return stream_result;
    }
    // Read the other pills only after waiting for subscriber data,
    // since pills may have been removed while we were waiting.
    const user_ids = user_pill.get_user_ids(pill_widget);
    const group_user_ids = user_group_pill.get_user_ids(pill_widget);
    return {
        status: "success",
        user_ids: [...user_ids, ...stream_result.user_ids, ...group_user_ids],
    };
}

export function set_pill_input_disabled(
    $add_button_container: JQuery,
    disabled_class: string,
    disabled: boolean,
): void {
    const $input = $add_button_container.find(".input");
    if (disabled) {
        $add_button_container.data("input_had_focus", $input.is(":focus"));
    }
    $add_button_container.toggleClass(disabled_class, disabled);
    $input.prop("contenteditable", !disabled);
    // Locking the input takes its focus away, so give the focus back
    // unless the user has moved on to something else.
    if (
        !disabled &&
        $add_button_container.data("input_had_focus") === true &&
        document.activeElement === document.body
    ) {
        $input.trigger("focus");
    }
}

export function set_up_handlers({
    get_pill_widget,
    $parent_container,
    pill_selector,
    button_selector,
    spinner_selector,
    disabled_class,
    action,
}: {
    get_pill_widget: () => CombinedPillContainer;
    $parent_container: JQuery;
    pill_selector: string;
    button_selector: string;
    spinner_selector: string;
    disabled_class: string;
    action: ({pill_user_ids}: {pill_user_ids: number[]}) => void;
}): void {
    /*
        This function handles events for any UI that looks like
        this:

            [pill-enabled input box for subscribers] [Add button]

        In an ideal world the above two widgets would be enclosed in
        a <form>...</form> section and we would have a single submit
        handler, but our current implementation of input pills has
        some magic that prevents the pills from playing nice with
        the vanilla HTML form/submit mechanism.

        So, instead, we provide this helper function to manage
        the two events needed to make it look like the widgets
        are inside an actual HTML <form> tag.

        This abstraction also automatically retrieves the user_ids
        from the input pill and sends them back to the `action`
        function passed in.

        The subscriber input-pill widgets lets you provide
        user_ids by creating pills for either:

            * single user
            * user group
            * stream (i.e. subscribed users for the stream)
    */
    function callback(): void {
        const pill_widget = get_pill_widget();
        const $loading_spinner = $parent_container.find(spinner_selector);
        const $add_button = $parent_container.find(button_selector);
        const $add_button_container = $add_button.closest(".add-button-container");
        void (async () => {
            loading.make_indicator($loading_spinner, {
                height: 28, // 2em at 14px / 1em
            });
            // Lock the input and the Add button until the request finishes.
            set_pill_input_disabled($add_button_container, disabled_class, true);
            $add_button.prop("disabled", true);
            const result = await get_pill_user_ids(pill_widget);
            // If we're no longer in the same view after fetching
            // subscriber data, don't update the UI. We don't need
            // to destroy the loading spinner because the tab re-renders
            // every time it opens, and also there might be a new tab
            // with a current loading spinner.
            if (get_pill_widget() !== pill_widget) {
                return;
            }
            loading.destroy_indicator($loading_spinner);
            // If action sends a request, it locks the input and the Add
            // button again. The browser does not repaint in between, so
            // the user never sees them unlocked.
            set_pill_input_disabled($add_button_container, disabled_class, false);
            $add_button.prop("disabled", pill_widget.items().length === 0);
            if (result.status === "failed") {
                return;
            }
            action({pill_user_ids: result.user_ids});
        })();
    }

    $parent_container.on("keyup", pill_selector, (e) => {
        const pill_widget = get_pill_widget();
        if (!pill_widget.is_pending() && keydown_util.is_enter_event(e)) {
            e.preventDefault();
            callback();
        }
    });

    $parent_container.on("click", button_selector, (e) => {
        const pill_widget = get_pill_widget();
        if (!pill_widget.is_pending()) {
            e.preventDefault();
            callback();
        } else {
            // We are not appending any value here, but instead this is
            // a proxy to invoke the error state for a pill widget
            // that would usually get triggered on pressing enter.
            pill_widget.appendValue(pill_widget.getCurrentText()!);
        }
    });
}
