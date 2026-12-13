import {useState, useSyncExternalStore} from "react";

import {useAppState} from "./hooks.ts";
import type {MessageKey} from "./i18n.ts";
import {t} from "./i18n.ts";
import type {Column, Task} from "./tasks.ts";
import * as tasks from "./tasks.ts";

type Span = "two_weeks" | "month";

const WEEKDAY_LABELS: MessageKey[] = [
    "weekday_mon",
    "weekday_tue",
    "weekday_wed",
    "weekday_thu",
    "weekday_fri",
    "weekday_sat",
    "weekday_sun",
];

const phone_query = "(width < 760px)";

function subscribe_phone(listener: () => void): () => void {
    const query = window.matchMedia(phone_query);
    query.addEventListener("change", listener);
    return () => {
        query.removeEventListener("change", listener);
    };
}

function useIsPhone(): boolean {
    return useSyncExternalStore(
        subscribe_phone,
        () => window.matchMedia(phone_query).matches,
    );
}

// The days shown: from the Monday of the week, two weeks or a month on
// computers, one week on phones.
function window_days(span: Span, is_phone: boolean): number {
    if (is_phone) {
        return 7;
    }
    return span === "two_weeks" ? 14 : 28;
}

function short_day(day: string): string {
    return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

function bar_color(task: Task, columns: Column[], now: Date): string {
    if (tasks.is_overdue(task, now)) {
        return "late";
    }
    return tasks.task_stage(task, columns);
}

// The tasks on a timeline: a bar from the start to the due date, a
// diamond for a task with only a due date, and a line for today.
export function Gantt({
    columns,
    shown,
    now,
    task_href,
}: {
    columns: Column[];
    shown: Task[];
    now: Date;
    task_href: (task: Task) => string;
}) {
    const state = useAppState();
    const is_phone = useIsPhone();
    const today = tasks.vn_day(now);
    const this_monday = tasks.add_days(today, -tasks.weekday(today));
    const [first, setFirst] = useState(this_monday);
    const [span, setSpan] = useState<Span>("two_weeks");
    const [show_undated, setShowUndated] = useState(false);
    const days = window_days(span, is_phone);
    const last = tasks.add_days(first, days - 1);
    const day_list = Array.from({length: days}, (_, index) =>
        tasks.add_days(first, index),
    );

    const undated = shown.filter((task) => task.due_at === null);
    const rows = shown
        .filter((task) => task.due_at !== null)
        .map((task) => {
            const due = tasks.vn_day(new Date(task.due_at!));
            const start =
                task.start_at === null
                    ? undefined
                    : tasks.vn_day(new Date(task.start_at));
            return {
                task,
                start: start !== undefined && start < due ? start : undefined,
                due,
            };
        })
        .filter(({start, due}) => (start ?? due) <= last && due >= first)
        .toSorted(
            (a, b) =>
                (a.start ?? a.due).localeCompare(b.start ?? b.due) ||
                a.due.localeCompare(b.due) ||
                a.task.number - b.task.number,
        );

    const today_index = tasks.days_between(first, today);
    const now_parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: tasks.TIME_ZONE,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    })
        .format(now)
        .split(":")
        .map(Number);
    const today_fraction =
        ((now_parts[0] ?? 0) * 60 + (now_parts[1] ?? 0)) / (24 * 60);

    const row_style = {gridTemplateColumns: `repeat(${days}, minmax(0, 1fr))`};

    function step(direction: number): void {
        setFirst(tasks.add_days(first, direction * days));
    }

    return (
        <div className="moi-gantt-wrap">
            <div className="moi-gantt-tools">
                <button
                    type="button"
                    className="moi-gantt-step"
                    aria-label={t("gantt_previous")}
                    onClick={() => {
                        step(-1);
                    }}
                >
                    ‹
                </button>
                <span className="moi-gantt-range">
                    {short_day(first)} – {short_day(last)}/{last.slice(0, 4)}
                </span>
                <button
                    type="button"
                    className="moi-gantt-step"
                    aria-label={t("gantt_next")}
                    onClick={() => {
                        step(1);
                    }}
                >
                    ›
                </button>
                <button
                    type="button"
                    className="moi-filter"
                    onClick={() => {
                        setFirst(this_monday);
                    }}
                >
                    {t("gantt_today")}
                </button>
                {!is_phone && (
                    <div className="moi-segmented" role="group">
                        {(["two_weeks", "month"] as const).map((id) => (
                            <button
                                key={id}
                                type="button"
                                aria-pressed={span === id}
                                onClick={() => {
                                    setSpan(id);
                                }}
                            >
                                {t(
                                    id === "two_weeks"
                                        ? "gantt_two_weeks"
                                        : "gantt_month",
                                )}
                            </button>
                        ))}
                    </div>
                )}
            </div>
            <div className="moi-gantt">
                <div className="moi-gantt-names">
                    <div className="moi-gantt-name moi-gantt-head">
                        <span>{t("gantt_task")}</span>
                        <span className="moi-gantt-assignee">
                            {t("gantt_assignee")}
                        </span>
                    </div>
                    {rows.map(({task}) => (
                        <a
                            key={task.id}
                            className={`moi-gantt-name${tasks.is_done(task) ? " done" : ""}`}
                            href={task_href(task)}
                        >
                            <span className="moi-gantt-title">
                                <span className="moi-task-code">
                                    #{task.number}
                                </span>
                                {task.title}
                            </span>
                            <span className="moi-gantt-assignee">
                                {task.assignee_zulip_id === null
                                    ? t("task_unassigned")
                                    : (state.users.get(task.assignee_zulip_id)
                                          ?.full_name ?? "")}
                            </span>
                        </a>
                    ))}
                </div>
                <div className="moi-gantt-chart">
                    {day_list.map((day, index) =>
                        tasks.weekday(day) >= 5 || day === today ? (
                            <div
                                key={day}
                                className={`moi-gantt-shade${day === today ? " today" : ""}`}
                                style={{
                                    left: `calc(100% * ${index} / ${days})`,
                                    width: `calc(100% / ${days})`,
                                }}
                            />
                        ) : null,
                    )}
                    {today_index >= 0 && today_index < days && (
                        <div
                            className="moi-gantt-now"
                            style={{
                                left: `calc(100% * ${today_index + today_fraction} / ${days})`,
                            }}
                        />
                    )}
                    <div
                        className="moi-gantt-row moi-gantt-days"
                        style={row_style}
                    >
                        {day_list.map((day) => (
                            <span
                                key={day}
                                className={day === today ? "today" : undefined}
                            >
                                {t(WEEKDAY_LABELS[tasks.weekday(day)]!)}
                                <b>{day.slice(8, 10)}</b>
                            </span>
                        ))}
                    </div>
                    {rows.map(({task, start, due}) => {
                        const from = Math.max(
                            tasks.days_between(first, start ?? due),
                            0,
                        );
                        const to = Math.min(
                            tasks.days_between(first, due),
                            days - 1,
                        );
                        const color = bar_color(task, columns, now);
                        const label = `#${task.number} ${task.title}`;
                        return (
                            <div
                                key={task.id}
                                className="moi-gantt-row"
                                style={row_style}
                            >
                                {start === undefined ? (
                                    <a
                                        className={`moi-gantt-diamond ${color}`}
                                        style={{gridColumn: `${from + 1}`}}
                                        href={task_href(task)}
                                        aria-label={label}
                                        title={`${label} · ${tasks.format_due(task.due_at!, now)}`}
                                    />
                                ) : (
                                    <a
                                        className={[
                                            "moi-gantt-bar",
                                            color,
                                            start < first ? "cut-start" : "",
                                            due > last ? "cut-end" : "",
                                        ]
                                            .join(" ")
                                            .trim()}
                                        style={{
                                            gridColumn: `${from + 1} / ${to + 2}`,
                                        }}
                                        href={task_href(task)}
                                        aria-label={label}
                                        title={`${label} · ${tasks.format_due(task.due_at!, now)}`}
                                    >
                                        {color === "late"
                                            ? t("task_overdue_since", {
                                                  due: short_day(due),
                                              })
                                            : t("gantt_until", {
                                                  due: short_day(due),
                                              })}
                                    </a>
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>
            {rows.length === 0 && (
                <div className="moi-empty">{t("gantt_empty")}</div>
            )}
            {undated.length > 0 && (
                <div className="moi-gantt-undated">
                    <button
                        type="button"
                        className="moi-link-button"
                        aria-expanded={show_undated}
                        onClick={() => {
                            setShowUndated(!show_undated);
                        }}
                    >
                        {t("gantt_undated", {count: undated.length})}
                    </button>
                    {show_undated && (
                        <ul>
                            {undated.map((task) => (
                                <li key={task.id}>
                                    <a href={task_href(task)}>
                                        <span className="moi-task-code">
                                            #{task.number}
                                        </span>
                                        {task.title}
                                    </a>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
        </div>
    );
}
