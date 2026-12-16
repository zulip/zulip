import {Fragment, useRef, useState} from "react";

import {Icon} from "./Icon.tsx";
import {useDismiss} from "./Menu.tsx";
import {api_patch} from "./api.ts";
import {format_full_date_time, format_time} from "./format.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {useIsPhone} from "./phone.ts";
import type {SendLaterDay} from "./scheduled.ts";
import {earliest_timestamp, send_later_options} from "./scheduled.ts";
import {is_mac} from "./shortcuts.ts";

const day_labels = {
    today: "send_later_today",
    tomorrow: "send_later_tomorrow",
    monday: "send_later_monday",
} as const satisfies Record<SendLaterDay, string>;

// The value of a datetime-local input for `timestamp`, in local time.
function local_input_value(timestamp: number): string {
    const date = new Date(timestamp * 1000);
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 16);
}

// The arrow next to the send button, with the old web app's send
// menu: whether Enter sends, scheduling the message, and a link to the
// scheduled messages.
export function SendMenu({
    can_schedule,
    unscheduled_timestamp,
    on_schedule,
}: {
    can_schedule: boolean;
    // When editing a scheduled message, the time it was scheduled for.
    unscheduled_timestamp: number | undefined;
    on_schedule: (timestamp: number) => void;
}) {
    const state = useAppState();
    // Phone keyboards have no modifier keys to send with.
    const is_phone = useIsPhone();
    const [panel, setPanel] = useState<
        "closed" | "main" | "schedule" | "custom"
    >("closed");
    const [custom_value, setCustomValue] = useState("");
    const menu_ref = useRef<HTMLDivElement>(null);
    useDismiss(panel !== "closed", menu_ref, () => {
        setPanel("closed");
    });

    const modifier = is_mac ? "⌘" : "Ctrl";
    function schedule(timestamp: number): void {
        setPanel("closed");
        on_schedule(timestamp);
    }

    function enter_sends_choice(enter_sends: boolean) {
        const send_key = enter_sends ? "Enter" : `${modifier}+Enter`;
        const new_line_key = enter_sends ? `${modifier}+Enter` : "Enter";
        return (
            <button
                type="button"
                role="menuitemradio"
                aria-checked={state.enter_sends === enter_sends}
                className="moi-srow moi-menu-item moi-send-choice"
                onClick={() => {
                    void api_patch("settings", {enter_sends});
                    setPanel("closed");
                }}
            >
                <span className="moi-send-radio" />
                <span className="moi-send-choice-text">
                    <span>{t("enter_to_send", {key: send_key})}</span>
                    <small>{t("enter_new_line", {key: new_line_key})}</small>
                </span>
            </button>
        );
    }

    function schedule_custom_time(): void {
        const timestamp = new Date(custom_value).getTime() / 1000;
        if (!Number.isNaN(timestamp)) {
            schedule(timestamp);
        }
    }

    let options;
    if (panel === "schedule") {
        options = send_later_options(new Date());
    }

    return (
        <div className="moi-menu moi-send-menu" ref={menu_ref}>
            <button
                type="button"
                className="moi-send moi-send-more"
                aria-label={t("send_options")}
                title={t("send_options")}
                aria-expanded={panel !== "closed"}
                onClick={() => {
                    setPanel(panel === "closed" ? "main" : "closed");
                }}
            >
                <Icon name="chevron" size={17} />
            </button>
            {panel === "main" && (
                <div className="moi-popover" role="menu">
                    {!is_phone && (
                        <>
                            {enter_sends_choice(true)}
                            {enter_sends_choice(false)}
                            <hr className="moi-popover-separator" />
                        </>
                    )}
                    <button
                        type="button"
                        role="menuitem"
                        className="moi-srow moi-menu-item"
                        disabled={!can_schedule}
                        onClick={() => {
                            setPanel("schedule");
                        }}
                    >
                        <Icon name="clock" />
                        <span className="moi-srow-name">
                            {t("schedule_message")}
                        </span>
                    </button>
                    {unscheduled_timestamp !== undefined && (
                        <button
                            type="button"
                            role="menuitem"
                            className="moi-srow moi-menu-item"
                            disabled={!can_schedule}
                            onClick={() => {
                                schedule(unscheduled_timestamp);
                            }}
                        >
                            <Icon name="clock" />
                            <span className="moi-srow-name">
                                {t("schedule_for", {
                                    time: format_full_date_time(
                                        unscheduled_timestamp,
                                    ),
                                })}
                            </span>
                        </button>
                    )}
                    <a
                        role="menuitem"
                        className="moi-srow moi-menu-item"
                        href="#scheduled"
                        onClick={() => {
                            setPanel("closed");
                        }}
                    >
                        <Icon name="calendar" />
                        <span className="moi-srow-name">
                            {t("view_scheduled")}
                        </span>
                    </a>
                </div>
            )}
            {(panel === "schedule" || panel === "custom") && (
                <div className="moi-popover" role="menu">
                    <div className="moi-popover-head">
                        <button
                            type="button"
                            className="moi-iconbtn"
                            aria-label={t("back")}
                            title={t("back")}
                            onClick={() => {
                                setPanel(
                                    panel === "custom" ? "schedule" : "main",
                                );
                            }}
                        >
                            <Icon name="back" size={18} />
                        </button>
                        {t("schedule_message")}
                    </div>
                    {options?.map((option, index) => (
                        <Fragment key={option.timestamp}>
                            {options[index - 1]?.day !== option.day && (
                                <hr className="moi-popover-separator" />
                            )}
                            <button
                                type="button"
                                role="menuitem"
                                className="moi-srow moi-menu-item"
                                onClick={() => {
                                    schedule(option.timestamp);
                                }}
                            >
                                <span className="moi-srow-name">
                                    {t(day_labels[option.day], {
                                        time: format_time(option.timestamp),
                                    })}
                                </span>
                            </button>
                        </Fragment>
                    ))}
                    {panel === "schedule" && (
                        <>
                            <hr className="moi-popover-separator" />
                            <button
                                type="button"
                                role="menuitem"
                                className="moi-srow moi-menu-item"
                                onClick={() => {
                                    // As in the old web app, an hour from now.
                                    setCustomValue(
                                        local_input_value(
                                            Date.now() / 1000 + 60 * 60,
                                        ),
                                    );
                                    setPanel("custom");
                                }}
                            >
                                <span className="moi-srow-name">
                                    {t("custom_time")}
                                </span>
                            </button>
                        </>
                    )}
                    {panel === "custom" && (
                        // Not a form, since the menu is inside the
                        // compose box's form.
                        <div className="moi-send-custom" role="group">
                            <input
                                type="datetime-local"
                                className="moi-send-custom-input"
                                aria-label={t("custom_time")}
                                value={custom_value}
                                min={local_input_value(
                                    earliest_timestamp(new Date()),
                                )}
                                onChange={(event) => {
                                    setCustomValue(event.target.value);
                                }}
                                onKeyDown={(event) => {
                                    if (event.key === "Enter") {
                                        event.preventDefault();
                                        schedule_custom_time();
                                    }
                                }}
                            />
                            <button
                                type="button"
                                className="moi-send"
                                onClick={schedule_custom_time}
                            >
                                {t("schedule")}
                            </button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
