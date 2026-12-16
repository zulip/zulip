// Hash routes, so that the web API serves one static page for every view:
//   #/                      Việc của tôi
//   #/board/<id>?view=…     a board as kanban or list, with filters
//   #/settings/ai           the organization's AI settings
//   #/settings/statuses     the organization's task statuses
// Any route may add task=<id> to open that task's detail panel.

import type {Priority, Task} from "./api";
import {due_bucket, unaccent} from "./format";

export type View = "kanban" | "list";

export type Filters = {
    // "me", "none", a user id, or "" for everyone.
    assignee: string;
    // A column's id, or "" for every status.
    status: string;
    priority: Priority | "";
    due: "" | "overdue" | "this_week" | "none";
    q: string;
};

export const EMPTY_FILTERS: Filters = {assignee: "", status: "", priority: "", due: "", q: ""};

export type Route = {
    board_id: number | null;
    view: View;
    filters: Filters;
    task_id: number | null;
    ai_settings?: true;
    status_settings?: true;
};

export function parse_route(hash: string): Route {
    const [path = "", query = ""] = hash.replace(/^#/, "").split("?");
    const params = new URLSearchParams(query);
    const board = /^\/board\/(\d+)$/.exec(path);
    const task = params.get("task");
    if (path === "/settings/statuses") {
        return {
            board_id: null,
            view: "kanban",
            filters: EMPTY_FILTERS,
            task_id: null,
            status_settings: true,
        };
    }
    if (path === "/settings/ai") {
        return {
            board_id: null,
            view: "kanban",
            filters: EMPTY_FILTERS,
            task_id: null,
            ai_settings: true,
        };
    }
    return {
        board_id: board ? Number(board[1]) : null,
        view: params.get("view") === "list" ? "list" : "kanban",
        filters: {
            assignee: params.get("assignee") ?? "",
            status: params.get("status") ?? "",
            priority: (params.get("priority") ?? "") as Filters["priority"],
            due: (params.get("due") ?? "") as Filters["due"],
            q: params.get("q") ?? "",
        },
        task_id: task !== null && /^\d+$/.test(task) ? Number(task) : null,
    };
}

export function route_hash(route: Route): string {
    if (route.ai_settings) {
        return "#/settings/ai";
    }
    if (route.status_settings) {
        return "#/settings/statuses";
    }
    const params = new URLSearchParams();
    if (route.board_id !== null && route.view === "list") {
        params.set("view", "list");
    }
    for (const [key, value] of Object.entries(route.filters)) {
        if (value !== "") {
            params.set(key, value);
        }
    }
    if (route.task_id !== null) {
        params.set("task", String(route.task_id));
    }
    const path = route.board_id === null ? "/" : `/board/${route.board_id}`;
    const query = params.toString();
    return `#${path}${query ? "?" + query : ""}`;
}

export function filters_active(filters: Filters): boolean {
    return Object.values(filters).some((value) => value !== "");
}

export function matches(task: Task, filters: Filters, my_id: number, now = new Date()): boolean {
    if (filters.assignee === "me" && task.assignee_zulip_id !== my_id) {
        return false;
    }
    if (filters.assignee === "none" && task.assignee_zulip_id !== null) {
        return false;
    }
    if (/^\d+$/.test(filters.assignee) && task.assignee_zulip_id !== Number(filters.assignee)) {
        return false;
    }
    if (filters.status !== "" && task.column_id !== Number(filters.status)) {
        return false;
    }
    if (filters.priority !== "" && task.priority !== filters.priority) {
        return false;
    }
    if (filters.due !== "") {
        const bucket = due_bucket(task, now);
        if (filters.due === "overdue" && bucket !== "overdue") {
            return false;
        }
        if (filters.due === "this_week" && !["overdue", "today", "this_week"].includes(bucket)) {
            return false;
        }
        if (filters.due === "none" && bucket !== "none") {
            return false;
        }
    }
    if (filters.q.trim() !== "") {
        const haystack = unaccent(`#${task.number} ${task.title} ${task.description}`);
        if (
            !unaccent(filters.q.trim())
                .split(/\s+/)
                .every((word) => haystack.includes(word))
        ) {
            return false;
        }
    }
    return true;
}
