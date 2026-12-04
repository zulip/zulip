import {$} from "jquery";
import assert from "minimalistic-assert";
import * as tippy from "tippy.js";

import render_message_edit_notice_tooltip from "../templates/message_edit_notice_tooltip.hbs";
import render_message_media_preview_tooltip from "../templates/message_media_preview_tooltip.hbs";
import render_message_row_date_tooltip from "../templates/message_row_date_tooltip.hbs";
import render_narrow_tooltip from "../templates/narrow_tooltip.hbs";
import render_narrow_tooltip_list_of_topics from "../templates/narrow_tooltip_list_of_topics.hbs";
import render_quick_emoji_reactions_tooltip from "../templates/quick_emoji_reactions_tooltip.hbs";

import * as compose_validate from "./compose_validate.ts";
import * as emoji from "./emoji.ts";
import * as emoji_picker from "./emoji_picker.ts";
import {show_emoji_tooltip} from "./emoji_tooltip.ts";
import * as flatpickr from "./flatpickr.ts";
import {$t} from "./i18n.ts";
import * as message_lists from "./message_lists.ts";
import * as message_store from "./message_store.ts";
import {page_params} from "./page_params.ts";
import * as popover_menus from "./popover_menus.ts";
import * as reactions from "./reactions.ts";
import * as rows from "./rows.ts";
import {
    message_edit_history_visibility_policy_values,
    web_channel_default_view_values,
} from "./settings_config.ts";
import * as spectators from "./spectators.ts";
import {realm} from "./state_data.ts";
import * as timerender from "./timerender.ts";
import {
    INTERACTIVE_HOVER_DELAY,
    LONG_HOVER_DELAY,
    topic_visibility_policy_tooltip_props,
} from "./tippyjs.ts";
import {parse_html} from "./ui_util.ts";
import {user_settings} from "./user_settings.ts";
import * as util from "./util.ts";

type Config = {
    attributes: boolean;
    childList: boolean;
    subtree: boolean;
};

// We need to store all message list instances together to destroy them in case of re-rendering.
const message_list_tippy_instances = new Set<tippy.Instance>();

// This keeps track of all the instances created and destroyed.
const store_message_list_instances_plugin = {
    fn() {
        return {
            onCreate(instance: tippy.Instance) {
                message_list_tippy_instances.add(instance);
            },
            onDestroy(instance: tippy.Instance) {
                // To make sure the `message_list_tippy_instances` contains only instances
                // that are present in the DOM, we need to delete instances that are destroyed
                message_list_tippy_instances.delete(instance);
            },
        };
    },
};

function message_list_tooltip(target: string, props: Partial<tippy.Props> = {}): void {
    const {onShow, ...other_props} = props;
    tippy.delegate("body", {
        target,
        appendTo: () => document.body,
        plugins: [store_message_list_instances_plugin],
        onShow(instance) {
            if (message_lists.current === undefined) {
                // Since tooltips is called with a delay, it is possible that the
                // message feed is not visible when the tooltip is shown.
                return false;
            }

            // Flip tooltip when the reference is partially clipped
            // by a scroll container (compose preview) or the sticky
            // recipient header (message feed).
            if (instance.props.placement === "top") {
                const ref_rect = instance.reference.getBoundingClientRect();
                let clipping_top: number | undefined;

                const preview_area = instance.reference.closest(".preview_message_area");
                if (preview_area) {
                    clipping_top = preview_area.getBoundingClientRect().top;
                } else {
                    const sticky_header = document.querySelector(".sticky_header");
                    if (sticky_header) {
                        clipping_top = sticky_header.getBoundingClientRect().bottom;
                    }
                }

                if (clipping_top !== undefined && ref_rect.top < clipping_top) {
                    instance.setProps({placement: "bottom"});
                }
            }

            if (onShow !== undefined && onShow(instance) === false) {
                // Only return false if `onShow` returns false. We don't want to hide
                // tooltip if `onShow` returns `undefined`.
                return false;
            }

            return undefined;
        },
        ...other_props,
    });
}

// Defining observer outside ensures that at max only one observer is active at all times.
let observer;
function hide_tooltip_if_reference_removed(
    target_node: HTMLElement,
    config: Config,
    instance: tippy.Instance,
    nodes_to_check_for_removal: tippy.ReferenceElement[],
): void {
    // Use MutationObserver to check for removal of nodes on which tooltips
    // are still active.
    if (!target_node) {
        // The tooltip reference was removed from DOM before we reached here.
        // In that case, we simply hide the tooltip.
        // We have to be smart about hiding the instance, so we hide it as soon
        // as it is displayed.
        setTimeout(() => {
            popover_menus.hide_current_popover_if_visible(instance);
        }, 0);
        return;
    }
    const callback = function (mutationsList: MutationRecord[]): void {
        for (const mutation of mutationsList) {
            for (const node of nodes_to_check_for_removal) {
                // Hide instance if reference's class changes.
                if (mutation.type === "attributes" && mutation.attributeName === "class") {
                    popover_menus.hide_current_popover_if_visible(instance);
                }
                // Hide instance if reference is in the removed node list.
                if (Array.prototype.includes.call(mutation.removedNodes, node)) {
                    popover_menus.hide_current_popover_if_visible(instance);
                }
            }
        }
    };
    observer = new MutationObserver(callback);
    observer.observe(target_node, config);
}

// To prevent the appearance of tooltips whose reference is hidden or removed from the
// DOM during re-rendering, we need to destroy all the message list present instances,
// and then initialize triggers of the tooltips again after re-rendering.
export function destroy_all_message_list_tooltips(): void {
    for (const instance of message_list_tippy_instances) {
        if (instance.reference === document.body) {
            continue;
        }
        instance.destroy();
    }
    message_list_tippy_instances.clear();
}

function get_time_string(timestamp: number): string {
    const last_modified_time = new Date(timestamp * 1000);
    let date = timerender.render_date(last_modified_time).textContent;
    // If the date is today or yesterday, we don't want to show the date as capitalized.
    // Thus, we need to check if the date string contains a digit or not using regex,
    // since any other date except today/yesterday will contain a digit.
    if (date && !/\d/.test(date)) {
        date = date.toLowerCase();
    }
    return $t(
        {defaultMessage: "{date} at {time}"},
        {
            date,
            time: timerender.stringify_time(last_modified_time),
        },
    );
}

const QUICK_EMOJI_REACTION_COUNT = 5;
const QUICK_EMOJI_HOVER_DELAY: [number, number] = [LONG_HOVER_DELAY[0], 150];

export function build_quick_emoji_reactions_content(message_id: number): DocumentFragment {
    const message = message_store.get(message_id);
    const emojis = emoji_picker
        .get_frequently_used_emojis()
        .slice(0, QUICK_EMOJI_REACTION_COUNT)
        .map((emoji_dict) => {
            const local_id = reactions.get_local_reaction_id(
                emoji.get_emoji_details_by_name(emoji_dict.name),
            );
            return {
                ...emoji_dict,
                aria_label: $t(
                    {defaultMessage: "React with {emoji_name}"},
                    {emoji_name: `:${emoji_dict.name}:`},
                ),
                has_reacted:
                    message !== undefined &&
                    reactions.current_user_has_reacted_to_emoji(message, local_id),
            };
        });
    return parse_html(render_quick_emoji_reactions_tooltip({message_id, emojis}));
}

function quick_emoji_reaction_tooltip_props(
    placement: tippy.Placement,
    observe_reaction_removal: boolean,
): Partial<tippy.Props> {
    return {
        delay: QUICK_EMOJI_HOVER_DELAY,
        interactive: true,
        placement,
        onCreate(instance) {
            $(instance.popper).addClass("quick-emoji-reactions-tooltip-root");
        },
        onShow(instance) {
            if (!document.body.contains(instance.reference)) {
                return false;
            }
            const $elem = $(instance.reference);
            if ($elem.hasClass("active-emoji-picker-reference")) {
                return false;
            }
            assert(instance.reference instanceof HTMLElement);
            const message_id = rows.get_message_id(instance.reference);
            instance.setContent(build_quick_emoji_reactions_content(message_id));
            $elem.addClass("active-quick-emoji-tooltip-reference");

            if (observe_reaction_removal) {
                const config = {attributes: false, childList: true, subtree: true};
                const target = $elem.parents(".message-list.focused-message-list").get(0);
                assert(target !== undefined);
                const nodes_to_check_for_removal = [
                    $elem.parents(".recipient_row").get(0)!,
                    $elem.parents(".message_reactions").get(0)!,
                    $elem.get(0)!,
                ];
                hide_tooltip_if_reference_removed(
                    target,
                    config,
                    instance,
                    nodes_to_check_for_removal,
                );
            }
            return undefined;
        },
        onHide(instance) {
            $(instance.reference).removeClass("active-quick-emoji-tooltip-reference");
        },
        onHidden(instance) {
            instance.destroy();
        },
    };
}

export function register_quick_emoji_reaction_handlers(): void {
    $("body").on("click", ".quick-emoji-reaction-item", function (this: HTMLElement, e) {
        e.preventDefault();
        e.stopPropagation();

        if (page_params.is_spectator) {
            spectators.login_to_access();
            return;
        }

        const emoji_name = $(this).attr("data-emoji-name");
        const $bar = $(this).closest(".quick-emoji-reactions-bar");
        const message_id = Number($bar.attr("data-message-id"));
        const $tippy_root = $(this).closest<tippy.PopperElement>(
            ".quick-emoji-reactions-tooltip-root",
        );
        $tippy_root.get(0)?._tippy?.hide();

        if (emoji_name === undefined || Number.isNaN(message_id)) {
            return;
        }
        const message = message_store.get(message_id);
        if (message !== undefined) {
            reactions.toggle_emoji_reaction(message, emoji_name);
        }
    });

    $("body").on("click", ".quick-emoji-more-button", function (this: HTMLElement, e) {
        e.preventDefault();
        e.stopPropagation();

        if (page_params.is_spectator) {
            spectators.login_to_access();
            return;
        }

        const $bar = $(this).closest(".quick-emoji-reactions-bar");
        const message_id = Number($bar.attr("data-message-id"));
        const $tippy_root = $(this).closest<tippy.PopperElement>(
            ".quick-emoji-reactions-tooltip-root",
        );
        const instance = $tippy_root.get(0)?._tippy;
        if (instance === undefined || Number.isNaN(message_id)) {
            return;
        }
        const $container = $(instance.reference).find(".emoji-message-control-button-container");
        instance.hide();
        emoji_picker.start_picker_for_message_reaction(util.the($container), message_id);
    });
}

export function initialize(): void {
    register_quick_emoji_reaction_handlers();
    message_list_tooltip(".tippy-narrow-tooltip", {
        delay: LONG_HOVER_DELAY,
        onShow(instance) {
            assert(message_lists.current !== undefined);
            const current_filter = message_lists.current.data.filter;
            // Don't show "Go to conversation" narrow tooltip in the recipient
            // row if we're currently narrowed to that conversation.
            if (
                current_filter.is_conversation_view() &&
                (instance.reference.matches(".narrows_by_topic") ||
                    instance.reference.matches(
                        ".message_header_private_message .narrows_by_recipient",
                    ))
            ) {
                return false;
            }
            // Don't show "Go to channel" narrow tooltip in the recipient
            // row if we're currently narrowed to that channel and the
            // user's web_channel_default_view isn't the list of topics.
            // In channel views, only the report message modal's preview
            // has a recipient row with a channel link.
            if (
                current_filter.is_channel_view() &&
                instance.reference.matches(".narrows_by_recipient") &&
                user_settings.web_channel_default_view !==
                    web_channel_default_view_values.list_of_topics.code
            ) {
                return false;
            }
            return undefined;
        },
        onCreate(instance) {
            // We sniff the href, rather than looking at the user's settings
            // so that the tooltip always matches the link.
            if (
                instance.reference.hasAttribute("href") &&
                instance.reference.getAttribute("href")!.startsWith("#topics/")
            ) {
                instance.setContent(
                    parse_html(
                        render_narrow_tooltip_list_of_topics({content: instance.props.content}),
                    ),
                );
                return;
            }
            instance.setContent(
                parse_html(render_narrow_tooltip({content: instance.props.content})),
            );
        },
    });

    // Enlarged emoji preview in message content. Reactions are excluded
    // (they live in `.message_reaction`, not `.message_content`) since
    // their tooltip shows who reacted.
    message_list_tooltip(".message_content .emoji", {
        delay: LONG_HOVER_DELAY,
        onTrigger(instance) {
            // Remove the native `title` on hover-start so it can't flash
            // alongside Tippy, but only when the tooltip will actually show:
            // message_list_tooltip skips showing with no current message list
            // (e.g. an overlay opened from Inbox), where stripping the title
            // would leave the emoji with no tooltip at all.
            if (message_lists.current !== undefined) {
                instance.reference.removeAttribute("title");
            }
        },
        onShow: show_emoji_tooltip,
        onHidden(instance) {
            instance.destroy();
        },
    });

    // message reaction tooltip showing who reacted.
    message_list_tooltip(".message_reaction", {
        delay: INTERACTIVE_HOVER_DELAY,
        placement: "bottom",
        onShow(instance) {
            if (!document.body.contains(instance.reference)) {
                // It is possible for reaction to be removed before `onShow` is triggered,
                // so, we check if the element exists before proceeding.
                return false;
            }
            const $elem = $(instance.reference);
            const local_id = $elem.attr("data-reaction-id");
            assert(local_id !== undefined);
            assert(instance.reference instanceof HTMLElement);
            const message_id = rows.get_message_id(instance.reference);
            const title = reactions.get_reaction_title_data(message_id, local_id);
            instance.setContent(title);

            const config = {attributes: false, childList: true, subtree: true};
            const target = $elem.parents(".message-list.focused-message-list").get(0);
            assert(target !== undefined);
            const nodes_to_check_for_removal = [
                $elem.parents(".recipient_row").get(0)!,
                $elem.parents(".message_reactions").get(0)!,
                $elem.get(0)!,
            ];
            hide_tooltip_if_reference_removed(target, config, instance, nodes_to_check_for_removal);
            return undefined;
        },
        onHidden(instance) {
            instance.destroy();
        },
    });

    message_list_tooltip(
        ".message_reactions .reaction_button",
        quick_emoji_reaction_tooltip_props("bottom", true),
    );

    message_list_tooltip(
        ".message_controls .reaction_button",
        quick_emoji_reaction_tooltip_props("top", false),
    );

    message_list_tooltip(".message_control_button:not(.reaction_button)", {
        delay: LONG_HOVER_DELAY,
        onShow(instance) {
            // Handle dynamic "starred messages" and "edit" widgets.
            const $elem = $(instance.reference);
            const tippy_content = $elem.attr("data-tippy-content");
            if (tippy_content !== undefined) {
                instance.setContent(tippy_content);
            } else {
                const template_id = $elem.attr("data-tooltip-template-id");
                if (template_id === undefined) {
                    return false;
                }
                const $template = $(`#${CSS.escape(template_id)}`);
                instance.setContent(parse_html($template.html()));
            }
            return undefined;
        },
        onHidden(instance) {
            instance.destroy();
        },
    });

    message_list_tooltip(".slow-send-spinner", {
        onShow(instance) {
            const $elem = $(instance.reference);

            // We need to check for removal of local class from message_row since
            // .slow-send-spinner is not removed (hidden) from DOM when message is sent.
            const target = $elem.parents(".message_row").get(0);
            assert(target !== undefined);
            const config = {attributes: true, childList: false, subtree: false};
            const nodes_to_check_for_removal = [$elem.get(0)!];
            hide_tooltip_if_reference_removed(target, config, instance, nodes_to_check_for_removal);
        },
        onHidden(instance) {
            instance.destroy();
        },
    });

    message_list_tooltip(".message-list .message-time", {
        onShow(instance) {
            const $time_elem = $(instance.reference);
            const $row = $time_elem.closest(".message_row");
            assert(message_lists.current !== undefined);
            const message = message_lists.current.get(rows.id($row))!;
            // Don't show time tooltip for locally echoed message.
            if (message.locally_echoed) {
                return false;
            }
            const time = new Date(message.timestamp * 1000);
            instance.setContent(timerender.get_full_datetime_clarification(time));
            return undefined;
        },
        onHidden(instance) {
            instance.destroy();
        },
    });

    message_list_tooltip(".disabled-message-edit-save", {
        onShow(instance) {
            const $elem = $(instance.reference);
            const $row = $elem.closest(".message_row");
            assert($row !== undefined);
            instance.setContent(compose_validate.get_disabled_save_tooltip($row));
            return undefined;
        },
        onHidden(instance) {
            instance.destroy();
        },
    });

    message_list_tooltip(".date_row_text", {
        onShow(instance) {
            if (flatpickr.is_open()) {
                return false;
            }
            const $elem = $(instance.reference);
            const formal_time_str = $elem.attr("data-tippy-content");
            if (formal_time_str === undefined) {
                return false;
            }
            instance.setContent(parse_html(render_message_row_date_tooltip({formal_time_str})));
            return undefined;
        },
        onHidden(instance) {
            instance.destroy();
        },
    });

    message_list_tooltip(
        ".rendered_markdown .copy_codeblock, .rendered_markdown .code_external_link",
        {
            onHidden(instance) {
                instance.destroy();
            },
        },
    );

    message_list_tooltip(
        "#message_feed_container .change_visibility_policy > .recipient-bar-control-icon",
        {
            ...topic_visibility_policy_tooltip_props,
        },
    );

    message_list_tooltip("#message_feed_container .recipient-bar-control-icon", {
        delay: LONG_HOVER_DELAY,
        onShow(instance) {
            const $reference = $(instance.reference);
            if ($reference.hasClass("loading-resolve-topic-state")) {
                // Don't show tooltip when the loading indicator is being
                // displayed while resolving/unresolving a topic.
                return false;
            }
            return undefined;
        },
        onHidden(instance) {
            instance.destroy();
        },
    });

    message_list_tooltip(".rendered_markdown time", {
        content: timerender.get_markdown_time_tooltip,
        onHidden(instance) {
            instance.destroy();
        },
    });

    // Disable tooltip in compose box and message edit preview. Scrolling over a
    // large image caused the tooltip to go out of its container and made it look
    // like it was floating in the app. Since the tooltip was not that useful for
    // this case, we chose to remove it instead.
    message_list_tooltip(".media-image-element:not(.preview_content *)", {
        // Add a short delay so the user can mouseover several inline images without
        // tooltips showing and hiding rapidly
        delay: [300, 20],
        onShow(instance) {
            // Some message images do not include a title, such as YouTube
            // video previews, so we fall back to displaying the href value
            const title =
                $(instance.reference).parent().attr("aria-label") ??
                $(instance.reference).parent().attr("href");
            instance.setContent(parse_html(render_message_media_preview_tooltip({title})));
        },
        onHidden(instance) {
            instance.destroy();
        },
    });

    message_list_tooltip(".media-audio-download", {
        delay: LONG_HOVER_DELAY,
        onShow(instance) {
            const title = $(instance.reference).attr("aria-label");
            assert(title !== undefined);
            instance.setContent(title);
        },
        onHidden(instance) {
            instance.destroy();
        },
    });

    message_list_tooltip(".view_user_card_tooltip", {
        delay: LONG_HOVER_DELAY,
        onShow(instance) {
            const is_bot = $(instance.reference).attr("data-is-bot") === "true";
            if (is_bot) {
                instance.setContent(parse_html($("#view-bot-card-tooltip-template").html()));
            } else {
                instance.setContent(parse_html($("#view-user-card-tooltip-template").html()));
            }
        },
        onHidden(instance) {
            instance.destroy();
        },
    });

    message_list_tooltip(".message_edit_notice, .edit-notifications", {
        trigger: "mouseenter",
        delay: LONG_HOVER_DELAY,
        popperOptions: {
            modifiers: [
                {
                    name: "flip",
                    options: {
                        fallbackPlacements: "bottom",
                    },
                },
            ],
        },
        onShow(instance) {
            const $elem = $(instance.reference);
            const message_id = Number($elem.closest(".message_row").attr("data-message-id"));

            assert(message_lists.current !== undefined);
            const message_container = message_lists.current.view.message_containers.get(message_id);
            assert(message_container !== undefined);
            // If there is no indicator that the message has been modified (saving,
            // edited, moved), then we don't show the message edit notice tooltip.
            if (!message_container.modified) {
                return false;
            }
            let edited_time_string = "";
            let moved_time_string = "";
            if (message_container.edited && message_container.last_edit_timestamp !== undefined) {
                // Poll widget edits are not server-processed text edits, so
                // there may be no timestamp when only widget edits are present.
                edited_time_string = get_time_string(message_container.last_edit_timestamp);
            }
            if (message_container.moved) {
                // We know the message has been moved, so we have a timestamp from
                // the server.
                assert(message_container.last_moved_timestamp !== undefined);
                moved_time_string = get_time_string(message_container.last_moved_timestamp);
            }
            // We only show the edit history if there are server-tracked text edits or moves.
            // Widget-only edits (which have no standard server edit history) will have
            // `last_edit_timestamp` as undefined and `moved` as false.
            const edit_history_access =
                (message_container.last_edit_timestamp !== undefined || message_container.moved) &&
                realm.realm_message_edit_history_visibility_policy ===
                    message_edit_history_visibility_policy_values.always.code;
            const message_moved_and_move_history_access =
                realm.realm_message_edit_history_visibility_policy ===
                    message_edit_history_visibility_policy_values.moves_only.code &&
                message_container.moved;
            instance.setContent(
                parse_html(
                    render_message_edit_notice_tooltip({
                        moved: message_container.moved,
                        edited: message_container.edited,
                        widget_edited: message_container.widget_edited,
                        edited_time_string,
                        moved_time_string,
                        edit_history_access,
                        message_moved_and_move_history_access,
                    }),
                ),
            );
            return undefined;
        },
        onHidden(instance) {
            instance.destroy();
        },
    });

    message_list_tooltip(".message_expander, .message_condenser", {
        delay: LONG_HOVER_DELAY,
        onShow(instance) {
            const is_disabled = $(instance.reference).attr("data-enable-tooltip") === "false";
            if (is_disabled) {
                return false;
            }
            return undefined;
        },
        onHidden(instance) {
            instance.destroy();
        },
    });
}
