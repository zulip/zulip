import {get_language, t} from "./i18n.ts";

function locale(): string {
    return get_language() === "en" ? "en-US" : "vi-VN";
}

export function format_time(timestamp: number): string {
    return new Date(timestamp * 1000).toLocaleTimeString(locale(), {
        hour: "2-digit",
        minute: "2-digit",
    });
}

export function format_date_time(timestamp: number): string {
    const date = new Date(timestamp * 1000);
    if (date.toDateString() === new Date().toDateString()) {
        return format_time(timestamp);
    }
    return date.toLocaleDateString(locale(), {day: "numeric", month: "short"});
}

// A time with its date, like the old web app's scheduled message times.
export function format_full_date_time(timestamp: number): string {
    return new Date(timestamp * 1000).toLocaleString(locale(), {
        weekday: "short",
        day: "numeric",
        month: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}

// The exact time a message was sent, shown on hovering its time, as
// the old web app's timestamp tooltip.
export function format_exact_time(timestamp: number): string {
    const date = new Date(timestamp * 1000);
    const day = date.toLocaleDateString(locale(), {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
    });
    const time = date.toLocaleTimeString(locale(), {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
    });
    return `${day}, ${time}`;
}

// The label of the day separator above a message.
export function format_day(timestamp: number): string {
    const date = new Date(timestamp * 1000);
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    if (date.toDateString() === new Date().toDateString()) {
        return t("today");
    }
    if (date.toDateString() === yesterday.toDateString()) {
        return t("yesterday");
    }
    return date.toLocaleDateString(locale(), {weekday: "long", day: "numeric", month: "numeric"});
}

export function day_key(timestamp: number): string {
    return new Date(timestamp * 1000).toDateString();
}

// A global time from the <time:> Markdown syntax, like the old web
// app's "Wed, Jul 27, 2016, 13:30".
export function format_global_time(date: Date): string {
    return date.toLocaleString(locale(), {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}

// The user's time zone at `date`, like "UTC+07:00".
export function utc_offset(date: Date): string {
    const minutes = -date.getTimezoneOffset();
    if (minutes === 0) {
        return "UTC";
    }
    const sign = minutes > 0 ? "+" : "-";
    const hours = String(Math.floor(Math.abs(minutes) / 60)).padStart(2, "0");
    return `UTC${sign}${hours}:${String(Math.abs(minutes) % 60).padStart(2, "0")}`;
}
