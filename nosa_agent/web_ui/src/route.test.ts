import {describe, expect, it} from "vitest";

import type {Task} from "./api";
import {due_bucket, from_input_value, to_input_value, unaccent} from "./format";
import {EMPTY_FILTERS, matches, parse_route, route_hash} from "./route";

const NOW = new Date("2026-12-09T10:00:00+07:00"); // a Wednesday

function task(overrides: Partial<Task> = {}): Task {
    return {
        id: 1,
        number: 12,
        board_id: 3,
        column_id: 7,
        position: 0,
        title: "Gửi báo giá cho Đông Á",
        description: "",
        assignee_zulip_id: 5,
        creator_zulip_id: 6,
        priority: "medium",
        start_at: null,
        due_at: null,
        status: "active",
        home_stream_id: 10,
        topic_name: "#12 Gửi báo giá cho Đông Á",
        done_at: null,
        recurrence_rule: null,
        version: 1,
        created_at: "2026-12-01T09:00:00+07:00",
        ...overrides,
    };
}

describe("search", () => {
    it("ignores Vietnamese diacritics (AT-E2-18)", () => {
        expect(unaccent("Báo giá Đông Á")).toBe("bao gia dong a");
        expect(matches(task(), {...EMPTY_FILTERS, q: "bao gia"}, 5, NOW)).toBe(true);
        expect(matches(task(), {...EMPTY_FILTERS, q: "dong  a"}, 5, NOW)).toBe(true);
        expect(matches(task(), {...EMPTY_FILTERS, q: "#12"}, 5, NOW)).toBe(true);
        expect(matches(task(), {...EMPTY_FILTERS, q: "hợp đồng"}, 5, NOW)).toBe(false);
    });

    it("filters by status", () => {
        expect(matches(task(), {...EMPTY_FILTERS, status: "7"}, 5, NOW)).toBe(true);
        expect(matches(task(), {...EMPTY_FILTERS, status: "8"}, 5, NOW)).toBe(false);
    });

    it("filters by assignee, priority and deadline", () => {
        expect(matches(task(), {...EMPTY_FILTERS, assignee: "me"}, 5, NOW)).toBe(true);
        expect(matches(task(), {...EMPTY_FILTERS, assignee: "me"}, 6, NOW)).toBe(false);
        expect(matches(task(), {...EMPTY_FILTERS, assignee: "none"}, 5, NOW)).toBe(false);
        expect(matches(task(), {...EMPTY_FILTERS, assignee: "5"}, 1, NOW)).toBe(true);
        expect(matches(task(), {...EMPTY_FILTERS, priority: "urgent"}, 5, NOW)).toBe(false);
        const overdue = task({due_at: "2026-12-08T17:00:00+07:00"});
        expect(matches(overdue, {...EMPTY_FILTERS, due: "overdue"}, 5, NOW)).toBe(true);
        expect(matches(overdue, {...EMPTY_FILTERS, due: "this_week"}, 5, NOW)).toBe(true);
        expect(matches(task(), {...EMPTY_FILTERS, due: "none"}, 5, NOW)).toBe(true);
    });
});

describe("due_bucket", () => {
    it("groups by Vietnam's calendar, with weeks ending on Sunday", () => {
        const at = (due_at: string): string => due_bucket(task({due_at}), NOW);
        expect(due_bucket(task(), NOW)).toBe("none");
        expect(at("2026-12-09T09:00:00+07:00")).toBe("overdue");
        expect(at("2026-12-09T23:30:00+07:00")).toBe("today");
        expect(at("2026-12-13T23:59:00+07:00")).toBe("this_week");
        expect(at("2026-12-14T00:00:00+07:00")).toBe("later");
        // Done tasks are never overdue.
        expect(
            due_bucket(task({due_at: "2026-12-01T09:00:00+07:00", status: "done"}), NOW),
        ).not.toBe("overdue");
    });
});

describe("routes", () => {
    it("keep filters when switching views (AT-E2-17)", () => {
        const route = parse_route("#/board/3?view=list&q=bao%20gia&priority=high&task=9");
        expect(route).toEqual({
            board_id: 3,
            view: "list",
            filters: {...EMPTY_FILTERS, q: "bao gia", priority: "high"},
            task_id: 9,
        });
        const kanban = parse_route(route_hash({...route, view: "kanban"}));
        expect(kanban.filters).toEqual(route.filters);
        expect(parse_route("")).toEqual({
            board_id: null,
            view: "kanban",
            filters: EMPTY_FILTERS,
            task_id: null,
        });
    });
});

describe("datetime inputs", () => {
    it("use Vietnam time", () => {
        expect(to_input_value("2026-12-09T03:05:00Z")).toBe("2026-12-09T10:05");
        expect(from_input_value("2026-12-09T10:05")).toBe("2026-12-09T10:05:00+07:00");
        expect(from_input_value("")).toBe(null);
    });
});

describe("with_emoji", () => {
    it("turns Zulip's emoji spans into characters", async () => {
        const {with_emoji} = await import("./format");
        expect(
            with_emoji('<p><span class="emoji emoji-2705" title="check">:check:</span> xong</p>'),
        ).toBe('<p><span class="emoji emoji-2705" title="check">✅</span> xong</p>');
        expect(with_emoji('<span class="emoji emoji-1f468-200d-1f4bb">:x:</span>')).toBe(
            '<span class="emoji emoji-1f468-200d-1f4bb">👨‍💻</span>',
        );
        // As Zulip's server renders it, with other attributes first.
        expect(
            with_emoji(
                '<span aria-label="check" class="emoji emoji-2705" role="img">:check:</span>',
            ),
        ).toBe('<span aria-label="check" class="emoji emoji-2705" role="img">✅</span>');
        expect(with_emoji("<p>không có emoji</p>")).toBe("<p>không có emoji</p>");
    });
});

describe("AI settings route", () => {
    it("round-trips", () => {
        const route = parse_route("#/settings/ai");
        expect(route.ai_settings).toBe(true);
        expect(route.board_id).toBeNull();
        expect(route_hash(route)).toBe("#/settings/ai");
        expect(parse_route("#/").ai_settings).toBeUndefined();
    });
});
