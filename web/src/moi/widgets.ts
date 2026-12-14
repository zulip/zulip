// Polls and to-do lists in messages, as in the old web app: the
// message's first submessage, sent by its sender, makes it a widget,
// and the later ones are everyone's votes, options and tasks, applied
// in order. Changes are sent to everyone with POST /submessage.

import * as z from "zod/mini";

import {
    PollData,
    new_option_schema,
    poll_widget_extra_data_schema,
    question_schema,
    vote_schema,
} from "../poll_data.ts";

import {api_post} from "./api.ts";
import type {Message} from "./store.ts";

// The old web app's todo_data.ts depends on its people module, so the
// to-do list rules are repeated here.
const todo_extra_data_schema = z.object({
    task_list_title: z.optional(z.string()),
    tasks: z.optional(z.array(z.object({task: z.string(), desc: z.string()}))),
});

const widget_schema = z.discriminatedUnion("widget_type", [
    z.object({widget_type: z.literal("poll"), extra_data: poll_widget_extra_data_schema}),
    z.object({widget_type: z.literal("todo"), extra_data: z.nullable(todo_extra_data_schema)}),
]);

const event_schema = z.object({type: z.string()});

// Any single user adds a finite number of tasks or options.
const MAX_IDX = 1000;

const new_task_schema = z.object({
    type: z.literal("new_task"),
    key: z.int().check(z.nonnegative(), z.lte(MAX_IDX)),
    task: z.string(),
    desc: z.string(),
    completed: z.boolean(),
});

export type TodoTask = {key: string; task: string; desc: string; completed: boolean};

export type TodoList = {
    // Null when the sender set none.
    title: string | null;
    tasks: TodoTask[];
    // The idx of the current user's next task.
    readonly next_idx: number;
};

export type Widget = {type: "poll"; poll: PollData} | {type: "todo"; todo: TodoList};

type WidgetEvent = {sender_id: number; data: unknown};

function widget_events(message: Message): WidgetEvent[] {
    const events = [];
    const submessages = message.submessages.toSorted((a, b) => a.id - b.id);
    for (const submessage of submessages) {
        if (submessage.msg_type !== "widget") {
            continue;
        }
        try {
            const data: unknown = JSON.parse(submessage.content);
            events.push({sender_id: submessage.sender_id, data});
        } catch {
            // Like the old web app, a message with bad data shows as text.
            return [];
        }
    }
    return events;
}

function build_poll(
    message: Message,
    my_user_id: number,
    extra_data: z.infer<typeof poll_widget_extra_data_schema>,
    events: WidgetEvent[],
    comma_separated_names: (user_ids: number[]) => string,
): PollData {
    const poll = new PollData({
        message_sender_id: message.sender_id,
        current_user_id: my_user_id,
        is_my_poll: message.sender_id === my_user_id,
        question: extra_data.question ?? "",
        options: extra_data.options ?? [],
        comma_separated_names,
        // Bad events are skipped, as in the old web app.
        report_error_function() {
            /* skip */
        },
    });
    for (const {sender_id, data} of events) {
        const new_option = new_option_schema.safeParse(data);
        if (new_option.success) {
            poll.handle_new_option_event(sender_id, new_option.data);
            continue;
        }
        const question = question_schema.safeParse(data);
        if (question.success) {
            poll.handle_question_event(sender_id, question.data);
            continue;
        }
        const vote = vote_schema.safeParse(data);
        if (vote.success) {
            poll.handle_vote_event(sender_id, vote.data);
        }
    }
    return poll;
}

function build_todo(
    message: Message,
    my_user_id: number,
    extra_data: z.infer<typeof todo_extra_data_schema> | null,
    events: WidgetEvent[],
): TodoList {
    let title = extra_data?.task_list_title ?? "";
    const tasks = new Map<string, TodoTask>();
    let my_idx = 1;

    function add_task(sender: number | "canned", idx: number, task: string, desc: string): void {
        // Duplicate task names are skipped.
        if (!tasks.values().some((item) => item.task === task)) {
            const key = `${idx},${sender}`;
            tasks.set(key, {key, task, desc, completed: false});
        }
        // The user may have added a task from another device.
        if (sender === my_user_id && my_idx <= idx) {
            my_idx = idx + 1;
        }
    }

    const canned_tasks = extra_data?.tasks ?? [];
    for (const [idx, {task, desc}] of canned_tasks.entries()) {
        add_task("canned", idx, task, desc);
    }
    for (const {sender_id, data} of events) {
        const type = event_schema.safeParse(data).data?.type;
        switch (type) {
            case "new_task": {
                const parsed = new_task_schema.safeParse(data);
                if (parsed.success) {
                    add_task(sender_id, parsed.data.key, parsed.data.task, parsed.data.desc);
                }

                break;
            }
            case "new_task_list_title": {
                const parsed = z.object({title: z.string()}).safeParse(data);
                // Only the sender can change the title.
                if (parsed.success && sender_id === message.sender_id) {
                    title = parsed.data.title;
                }

                break;
            }
            case "strike": {
                const parsed = z.object({key: z.string()}).safeParse(data);
                const item = parsed.success ? tasks.get(parsed.data.key) : undefined;
                if (item !== undefined) {
                    item.completed = !item.completed;
                }

                break;
            }
            // No default
        }
    }
    return {
        title: title === "" ? null : title,
        tasks: tasks.values().toArray(),
        // As in the old web app, the next idx skips one.
        next_idx: my_idx + 1,
    };
}

// The message's poll or to-do list, if it is one.
export function message_widget(
    message: Message,
    my_user_id: number,
    comma_separated_names: (user_ids: number[]) => string,
): Widget | undefined {
    const [first, ...events] = widget_events(message);
    // Only the sender can make the message a widget.
    if (first === undefined || first.sender_id !== message.sender_id) {
        return undefined;
    }
    const parsed = widget_schema.safeParse(first.data);
    if (!parsed.success) {
        return undefined;
    }
    if (parsed.data.widget_type === "poll") {
        return {
            type: "poll",
            poll: build_poll(
                message,
                my_user_id,
                parsed.data.extra_data,
                events,
                comma_separated_names,
            ),
        };
    }
    return {type: "todo", todo: build_todo(message, my_user_id, parsed.data.extra_data, events)};
}

export async function send_widget_event(message_id: number, data: object): Promise<void> {
    await api_post("submessage", {
        message_id,
        msg_type: "widget",
        content: JSON.stringify(data),
    });
}
