import {formatISO} from "date-fns";
import {useRef, useState} from "react";

import {Icon} from "./Icon.tsx";
import {useDismiss} from "./Menu.tsx";
import {t} from "./i18n.ts";

// The value of a datetime-local input for `date`, in local time.
function local_input_value(date: Date): string {
    const local = new Date(date);
    local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
    return local.toISOString().slice(0, 16);
}

// The compose box's "Add global time" button: a time that everyone
// sees in their own time zone, inserted as <time:…> Markdown.
export function GlobalTimePicker({
    disabled,
    on_insert,
}: {
    disabled: boolean;
    on_insert: (syntax: string) => void;
}) {
    const [open, setOpen] = useState(false);
    const [value, setValue] = useState("");
    const menu_ref = useRef<HTMLDivElement>(null);
    useDismiss(open, menu_ref, () => {
        setOpen(false);
    });

    function insert(): void {
        const date = new Date(value);
        if (!Number.isNaN(date.getTime())) {
            setOpen(false);
            on_insert(`<time:${formatISO(date)}>`);
        }
    }

    return (
        <div className="moi-menu moi-compose-menu" ref={menu_ref}>
            <button
                type="button"
                className="moi-compose-tool"
                aria-label={t("add_global_time")}
                title={t("add_global_time")}
                aria-expanded={open}
                disabled={disabled}
                onClick={() => {
                    if (!open) {
                        // As in the old web app, the current hour.
                        const now = new Date();
                        now.setMinutes(0, 0, 0);
                        setValue(local_input_value(now));
                    }
                    setOpen(!open);
                }}
            >
                <Icon name="clock" />
            </button>
            {open && (
                // Not a form, since it is inside the compose box's form.
                <div className="moi-popover moi-send-custom" role="group">
                    <input
                        type="datetime-local"
                        className="moi-send-custom-input"
                        aria-label={t("add_global_time")}
                        value={value}
                        onChange={(event) => {
                            setValue(event.target.value);
                        }}
                        onKeyDown={(event) => {
                            if (event.key === "Enter") {
                                event.preventDefault();
                                insert();
                            }
                        }}
                    />
                    <button type="button" className="moi-send" onClick={insert}>
                        {t("confirm")}
                    </button>
                </div>
            )}
        </div>
    );
}
