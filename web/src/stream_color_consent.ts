import {$} from "jquery";

import render_stream_color_consent from "../templates/stream_color_consent.hbs";

import * as dialog_widget from "./dialog_widget.ts";
import {$t, $t_html} from "./i18n.ts";
import * as modals from "./modals.ts";
import * as stream_color_events from "./stream_color_events.ts";
import * as stream_data from "./stream_data.ts";
import * as stream_settings_api from "./stream_settings_api.ts";
import type {StreamSubscription} from "./sub_store.ts";
import * as sub_store from "./sub_store.ts";
import * as ui_report from "./ui_report.ts";

let initialized = false;
let active_dialog_id: string | undefined;
let active_stream_id: number | undefined;
let active_proposed_color: string | undefined;
let is_submitting = false;
let received_color_update_while_submitting = false;

function get_pending_subscriptions(): StreamSubscription[] {
    return stream_data
        .subscribed_subs()
        .filter((sub) => sub.pending_color !== null)
        .toSorted((a, b) => a.name.localeCompare(b.name));
}

function update_dialog_colors(sub: StreamSubscription): void {
    if (active_dialog_id === undefined || sub.stream_id !== active_stream_id) {
        return;
    }

    const $dialog = $(`#${CSS.escape(active_dialog_id)}`);
    $dialog.find(".stream-default-color-consent-current-value").text(sub.color);
    $dialog
        .find(".stream-default-color-consent-current-swatch")
        .css("background-color", sub.color);
    if (sub.pending_color !== null) {
        active_proposed_color = sub.pending_color;
        $dialog.find(".stream-default-color-consent-proposed-value").text(sub.pending_color);
        $dialog
            .find(".stream-default-color-consent-proposed-swatch")
            .css("background-color", sub.pending_color);
    }
}

function close_active_dialog(): void {
    if (active_dialog_id !== undefined) {
        modals.close_if_open(active_dialog_id);
    }
}

function submit_decision(
    dialog_id: string,
    sub: StreamSubscription,
    decision: "use_default" | "keep_current",
): void {
    const $dialog = $(`#${CSS.escape(dialog_id)}`);
    const $buttons = $dialog.find(".stream-default-color-consent-choice");
    $buttons.prop("disabled", true);
    is_submitting = true;
    received_color_update_while_submitting = false;

    stream_settings_api.set_default_color_decision(sub.stream_id, decision, {
        success() {
            const current_sub = sub_store.get(sub.stream_id);
            if (current_sub !== undefined) {
                if (
                    decision === "use_default" &&
                    active_proposed_color !== undefined &&
                    !received_color_update_while_submitting
                ) {
                    stream_color_events.update_stream_color(current_sub, active_proposed_color);
                }
                current_sub.pending_color = null;
            }
            is_submitting = false;
            close_active_dialog();
        },
        error(xhr) {
            is_submitting = false;
            if (sub.pending_color === null) {
                close_active_dialog();
                return;
            }
            $buttons.prop("disabled", false);
            ui_report.error(
                $t_html({defaultMessage: "Unable to save your channel color choice."}),
                xhr,
                $dialog.find("#dialog_error"),
            );
        },
    });
}

function show_next_pending_decision(): void {
    if (!initialized || active_dialog_id !== undefined) {
        return;
    }

    const sub = get_pending_subscriptions()[0];
    if (sub === undefined || sub.pending_color === null) {
        return;
    }

    active_stream_id = sub.stream_id;
    active_proposed_color = sub.pending_color;
    is_submitting = false;
    const dialog_id = dialog_widget.launch({
        modal_title_text: $t({defaultMessage: "Channel color update"}),
        modal_content_html: render_stream_color_consent({
            stream_id: sub.stream_id,
            current_color: sub.color,
            proposed_color: sub.pending_color,
            intro: $t({
                defaultMessage:
                    "An administrator changed the default color for this channel. Choose whether to use the new color or keep your current color.",
            }),
            current_color_label: $t({defaultMessage: "Current color"}),
            proposed_color_label: $t({defaultMessage: "New default"}),
            use_default_label: $t({defaultMessage: "Use new default"}),
            keep_current_label: $t({defaultMessage: "Keep current color"}),
        }),
        hide_footer: true,
        close_on_overlay_click: false,
        id: "stream-default-color-consent-dialog",
        on_hidden() {
            if (active_dialog_id === dialog_id) {
                active_dialog_id = undefined;
                active_stream_id = undefined;
                active_proposed_color = undefined;
                is_submitting = false;
                received_color_update_while_submitting = false;
                setTimeout(show_next_pending_decision, 0);
            }
        },
        post_render(modal_unique_id) {
            const $dialog = $(`#${CSS.escape(modal_unique_id)}`);
            // A pending decision stays on screen until the user responds.
            $dialog.find(".modal__close").remove();
            $dialog.on("keydown", (event) => {
                if (event.key === "Escape") {
                    event.stopPropagation();
                }
            });
            $dialog.on("click", ".stream-default-color-consent-choice", (event) => {
                const $button = $(event.currentTarget);
                if ($button.hasClass("stream-default-color-consent-use-default")) {
                    submit_decision(modal_unique_id, sub, "use_default");
                } else if ($button.hasClass("stream-default-color-consent-keep-current")) {
                    submit_decision(modal_unique_id, sub, "keep_current");
                }
            });
        },
    });
    active_dialog_id = dialog_id;
}

export function initialize(): void {
    if (initialized) {
        return;
    }
    initialized = true;
    // Let the rest of the page finish opening any startup dialogs first.
    setTimeout(show_next_pending_decision, 1000);
}

export function update_pending_color(sub: StreamSubscription, color: string | null): void {
    sub.pending_color = color;
    if (sub.stream_id === active_stream_id) {
        if (color === null && !is_submitting) {
            close_active_dialog();
        } else {
            update_dialog_colors(sub);
        }
    } else if (color !== null) {
        show_next_pending_decision();
    }
}

export function note_subscription_color_update(sub: StreamSubscription): void {
    if (is_submitting && sub.stream_id === active_stream_id) {
        received_color_update_while_submitting = true;
    }
}

export function subscription_added(sub: StreamSubscription): void {
    if (sub.pending_color !== null) {
        show_next_pending_decision();
    }
}

export function subscription_removed(sub: StreamSubscription): void {
    if (sub.stream_id === active_stream_id) {
        close_active_dialog();
    }
}