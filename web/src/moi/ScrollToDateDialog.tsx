import {useState} from "react";

import {Dialog} from "./Dialog.tsx";
import {t} from "./i18n.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

// "2026-12-03" for the local day of the time.
function date_input_value(time: Date): string {
    const month = String(time.getMonth() + 1).padStart(2, "0");
    const day = String(time.getDate()).padStart(2, "0");
    return `${time.getFullYear()}-${month}-${day}`;
}

// Chooses a day to show the messages from, as the old web app's "Scroll
// to date" popover does; `on_choose` gets the start of that local day
// as an ISO time for the messages API's `anchor_date`.
export function ScrollToDateDialog({
    timestamp,
    on_choose,
    on_close,
}: {
    timestamp: number;
    on_choose: (date: string) => void;
    on_close: () => void;
}) {
    const [value, setValue] = useState(
        date_input_value(new Date(timestamp * 1000)),
    );
    const now = Date.now();
    const suggestions = [
        {label: "today" as const, time: new Date(now)},
        {label: "yesterday" as const, time: new Date(now - DAY_MS)},
        {label: "last_week" as const, time: new Date(now - 7 * DAY_MS)},
    ];

    function choose(day: string): void {
        const [year, month, date] = day.split("-").map(Number);
        on_choose(new Date(year!, month! - 1, date).toISOString());
    }

    return (
        <Dialog title={t("scroll_to_date")} on_close={on_close}>
            <form
                className="moi-dialog-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    choose(value);
                }}
            >
                <div className="moi-date-suggestions">
                    {suggestions.map(({label, time}) => (
                        <button
                            key={label}
                            type="button"
                            className="moi-filter"
                            onClick={() => {
                                choose(date_input_value(time));
                            }}
                        >
                            {t(label)}
                        </button>
                    ))}
                </div>
                <label className="moi-dialog-field">
                    {t("custom_date")}
                    <input
                        type="date"
                        value={value}
                        max={date_input_value(new Date(now))}
                        required
                        onChange={(event) => {
                            setValue(event.target.value);
                        }}
                    />
                </label>
                <div className="moi-dialog-buttons">
                    <button
                        type="button"
                        className="moi-compose-notice-button"
                        onClick={on_close}
                    >
                        {t("cancel")}
                    </button>
                    <button type="submit" className="moi-widget-button">
                        {t("go_to_date")}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}
