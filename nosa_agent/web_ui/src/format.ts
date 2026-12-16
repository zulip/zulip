import type {Priority, Recurrence, Reminder, ReminderKind, Task} from "./api";

export const TIME_ZONE = "Asia/Ho_Chi_Minh";

export const PRIORITY_LABELS: Record<Priority, string> = {
    urgent: "Khẩn",
    high: "Cao",
    medium: "Trung bình",
    low: "Thấp",
};

export const RECURRENCE_LABELS: Record<Recurrence, string> = {
    daily: "Hằng ngày",
    weekly: "Hằng tuần",
    monthly: "Hằng tháng",
};

// Shown next to the priority's color, so that it does not rely on
// color alone (E2-T12). The usual priority needs no mark.
export const PRIORITY_ICONS: Record<Priority, string | undefined> = {
    urgent: "‼",
    high: "↑",
    medium: undefined,
    low: "↓",
};

/** Lower case without Vietnamese diacritics, so "bao gia" finds "báo giá" (AT-E2-18). */
export function unaccent(text: string): string {
    return text
        .normalize("NFD")
        .replaceAll(/\p{Diacritic}/gu, "")
        .replaceAll("đ", "d")
        .replaceAll("Đ", "D")
        .toLowerCase();
}

const date_time_format = new Intl.DateTimeFormat("vi-VN", {
    timeZone: TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
});

const short_format = new Intl.DateTimeFormat("vi-VN", {
    timeZone: TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
});

export function format_date_time(iso: string): string {
    return date_time_format.format(new Date(iso));
}

export function format_short(iso: string): string {
    return short_format.format(new Date(iso));
}

export const REMINDER_LABELS: Record<ReminderKind, string> = {
    start: "Ngày bắt đầu",
    due_soon: "Sắp đến hạn",
    overdue: "Quá hạn",
};

export function reminder_status(reminder: Reminder, now: Date = new Date()): string {
    if (reminder.sent_at !== null) {
        return `Đã nhắc ${format_short(reminder.sent_at)}`;
    }
    if (new Date(reminder.send_at) > now) {
        return `Sẽ nhắc ${format_short(reminder.send_at)}`;
    }
    return "Đang gửi";
}

/** The calendar day in Vietnam, as YYYY-MM-DD. */
function vn_day(date: Date): string {
    return date.toLocaleDateString("en-CA", {timeZone: TIME_ZONE});
}

export type DueBucket = "overdue" | "today" | "this_week" | "later" | "none";

export const DUE_BUCKET_LABELS: Record<DueBucket, string> = {
    overdue: "Quá hạn",
    today: "Hôm nay",
    this_week: "Tuần này",
    later: "Sau này",
    none: "Không có hạn",
};

/** Groups for "Việc của tôi" (E2-T10); weeks end on Sunday. */
export function due_bucket(task: Task, now: Date = new Date()): DueBucket {
    if (task.due_at === null) {
        return "none";
    }
    const due = new Date(task.due_at);
    if (task.status !== "done" && due < now) {
        return "overdue";
    }
    const today = vn_day(now);
    const due_day = vn_day(due);
    if (due_day === today) {
        return "today";
    }
    const weekday = (new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7;
    const sunday = new Date(today + "T00:00:00Z");
    sunday.setUTCDate(sunday.getUTCDate() + 6 - weekday);
    if (due_day <= sunday.toISOString().slice(0, 10)) {
        return "this_week";
    }
    return "later";
}

/** An ISO time as the value of an <input type="datetime-local">, in Vietnam time. */
export function to_input_value(iso: string | null): string {
    if (iso === null) {
        return "";
    }
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: TIME_ZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    }).formatToParts(new Date(iso));
    const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
    return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

/** The value of an <input type="datetime-local">, read as Vietnam time (UTC+7). */
export function from_input_value(value: string): string | null {
    return value === "" ? null : `${value}:00+07:00`;
}

export const FIELD_LABELS: Record<string, string> = {
    title: "tiêu đề",
    description: "mô tả",
    priority: "ưu tiên",
    start_at: "ngày bắt đầu",
    due_at: "hạn",
    recurrence_rule: "lặp lại",
    column_id: "cột",
    position: "vị trí",
    status: "trạng thái",
    done_at: "thời điểm xong",
    assignee_zulip_id: "người phụ trách",
    topic_name: "chủ đề chat",
    home_stream_id: "nhóm",
};

/**
 * Zulip's rendered HTML, with its emoji as characters.
 *
 * Zulip writes a Unicode emoji as <span class="emoji emoji-2705">:check:</span>
 * and shows it with its own sprite sheet, which this app does not load.
 */
export function with_emoji(html: string): string {
    return html.replaceAll(
        /(<span [^>]*class="emoji emoji-([\da-f]+(?:-[\da-f]+)*)"[^>]*>)[^<]*(<\/span>)/g,
        (_match, open: string, code: string, close: string) =>
            open +
            String.fromCodePoint(...code.split("-").map((hex) => Number.parseInt(hex, 16))) +
            close,
    );
}
