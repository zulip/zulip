import type {DebouncedFunc} from "lodash";
import _ from "lodash";
import * as z from "zod/mini";

import * as blueslip from "./blueslip.ts";
import * as channel from "./channel.ts";
import type {Message} from "./message_store.ts";
import * as message_store from "./message_store.ts";
import {get_retry_backoff_seconds} from "./retry_backoff.ts";
import * as starred_messages from "./starred_messages.ts";

export function send_flag_update_for_messages(msg_ids: number[], flag: string, op: string): void {
    void channel.post({
        url: "/json/messages/flags",
        data: {
            messages: JSON.stringify(msg_ids),
            flag,
            op,
        },
    });
}
export let _unread_batch_size = 1000;

export function rewire__unread_batch_size(value: typeof _unread_batch_size): void {
    _unread_batch_size = value;
}

// A request that never finishes would keep us from sending any more
// read flag changes. This has to be longer than the minute it takes
// the server to give up on a request. Otherwise, the server could
// apply a request that timed out here after the next one we send.
const READ_FLAG_REQUEST_TIMEOUT_MS = 90 * 1000;

// Read flag changes from send_read and send_unread that the server
// hasn't confirmed yet. We keep only the latest change for each
// message, and send one request at a time, so that the server applies
// each message's changes in the order the user made them.
const unconfirmed_read_flag_changes = new Map<Message, "add" | "remove">();
let read_flag_request_in_flight = false;
let read_flag_request_failures = 0;
let read_flag_retry_timeout: ReturnType<typeof setTimeout> | undefined;
let read_flag_rate_limited = false;
let on_unread_rejected: (messages: Message[]) => void;

let send_read_flag_changes: DebouncedFunc<() => void>;

function send_read_flag_request(): void {
    if (read_flag_request_in_flight || read_flag_retry_timeout !== undefined) {
        // We'll send these changes when the request in flight
        // finishes, or when we retry the one that failed.
        return;
    }

    // Wait for server IDs before sending flags
    const changes = [...unconfirmed_read_flag_changes].filter(
        ([message]) => !message.locally_echoed,
    );
    if (changes.length === 0) {
        if (unconfirmed_read_flag_changes.size > 0) {
            setTimeout(send_read_flag_changes, 100);
        }
        return;
    }

    const [, op] = changes[0]!;
    const messages = changes
        .filter(([, message_op]) => message_op === op)
        .slice(0, _unread_batch_size)
        .map(([message]) => message);

    read_flag_request_in_flight = true;
    void channel.post({
        url: "/json/messages/flags",
        data: {messages: JSON.stringify(messages.map((message) => message.id)), op, flag: "read"},
        timeout: READ_FLAG_REQUEST_TIMEOUT_MS,
        success() {
            read_flag_request_in_flight = false;
            finish_read_flag_changes(messages, op);
        },
        error(xhr) {
            read_flag_request_in_flight = false;
            if (channel.xhr_error_is_transient(xhr) || xhr.status === 429) {
                // We're probably offline, or the server is restarting
                // or rate-limiting us, so we keep retrying, rather
                // than losing changes the user already sees.
                const delay_secs = get_retry_backoff_seconds(xhr, read_flag_request_failures);
                read_flag_request_failures += 1;
                read_flag_rate_limited = xhr.status === 429;
                read_flag_retry_timeout = setTimeout(() => {
                    read_flag_rate_limited = false;
                    send_read_flag_changes_unless_rate_limited();
                }, delay_secs * 1000);
                return;
            }

            // Retrying won't fix other errors, like a bad request.
            finish_read_flag_changes(messages, op);
            if (op === "remove") {
                // Leave alone messages the user has changed again since.
                on_unread_rejected(
                    messages.filter((message) => !unconfirmed_read_flag_changes.has(message)),
                );
            }
            blueslip.error(`Failed to mark messages as ${op === "add" ? "read" : "unread"}`, {
                status: xhr.status,
                body: xhr.responseText,
            });
        },
        complete(xhr) {
            // channel doesn't call our error handler for a 401, which
            // we get if the user is logged out or changing their
            // password. We'll send these changes again with the next
            // change.
            if (xhr.status === 401) {
                read_flag_request_in_flight = false;
            }
        },
    });
}

function finish_read_flag_changes(messages: Message[], op: "add" | "remove"): void {
    read_flag_request_failures = 0;
    for (const message of messages) {
        // If the user has changed this message again since, we still
        // have to send that newer change.
        if (unconfirmed_read_flag_changes.get(message) === op) {
            unconfirmed_read_flag_changes.delete(message);
        }
    }
    if (unconfirmed_read_flag_changes.size > 0) {
        send_read_flag_changes();
    }
}

send_read_flag_changes = _.throttle(send_read_flag_request, 1000);

function send_read_flag_changes_unless_rate_limited(): void {
    // We don't wait out the backoff from earlier failures, since the
    // server may be back by now. But a rate limit tells us how long to
    // wait.
    if (!read_flag_rate_limited) {
        clearTimeout(read_flag_retry_timeout);
        read_flag_retry_timeout = undefined;
        send_read_flag_changes();
    }
}

function queue_read_flag_changes(messages: Message[], op: "add" | "remove"): void {
    for (const message of messages) {
        unconfirmed_read_flag_changes.set(message, op);
    }
    send_read_flag_changes_unless_rate_limited();
}

export function send_read(messages: Message[]): void {
    queue_read_flag_changes(messages, "add");
}

export function send_unread(messages: Message[]): void {
    queue_read_flag_changes(messages, "remove");
}

// Whether the user has changed this message's read flag in a way
// that the server will apply after the change reported by an event
// with this op.
export function has_newer_read_flag_change(message_id: number, op: "add" | "remove"): boolean {
    const message = message_store.get(message_id);
    if (message === undefined) {
        return false;
    }
    // An event that contradicts the user's latest change is almost
    // always from before it, since otherwise a change from elsewhere,
    // like another client, would have to have reached the server while
    // we waited for our request.
    const latest_op = unconfirmed_read_flag_changes.get(message);
    return latest_op !== undefined && latest_op !== op;
}

export function initialize({
    on_unread_rejected: callback,
}: {
    on_unread_rejected: typeof on_unread_rejected;
}): void {
    on_unread_rejected = callback;

    window.addEventListener("online", () => {
        // Send changes made while offline now, rather than when the
        // backoff from those failed requests runs out.
        read_flag_request_failures = 0;
        send_read_flag_changes_unless_rate_limited();
    });
}

export function mark_as_read(message_ids: number[]): void {
    send_flag_update_for_messages(message_ids, "read", "add");
}

export function save_collapsed(message: Message): void {
    send_flag_update_for_messages([message.id], "collapsed", "add");
}

export function save_uncollapsed(message: Message): void {
    send_flag_update_for_messages([message.id], "collapsed", "remove");
}

export function unstar_all_messages(): void {
    const starred_msg_ids = starred_messages.get_starred_msg_ids();
    send_flag_update_for_messages(starred_msg_ids, "starred", "remove");
}

// While we're parsing message objects, our code only looks at the
// IDs. TODO: Use a shared zod schema for parsing messages if/when
// message_fetch.ts parses message objects using zod.
const message_response_schema = z.object({
    messages: z.array(
        z.object({
            id: z.number(),
        }),
    ),
});

export function unstar_all_messages_in_topic(stream_id: number, topic: string): void {
    const data = {
        anchor: "newest",
        // In the unlikely event the user has >1000 starred messages
        // in a topic, this won't find them all. This is probably an
        // acceptable bug; one can do it multiple times, and we avoid
        // creating an API endpoint just for this very minor feature.
        num_before: 1000,
        num_after: 0,
        narrow: JSON.stringify([
            {operator: "channel", operand: stream_id},
            {operator: "topic", operand: topic},
            {operator: "is", operand: "starred"},
        ]),
        allow_empty_topic_name: true,
    };

    void channel.get({
        url: "/json/messages",
        data,
        success(raw_data) {
            const data = message_response_schema.parse(raw_data);
            const messages = data.messages;
            const starred_message_ids = messages.map((message) => message.id);
            send_flag_update_for_messages(starred_message_ids, "starred", "remove");
        },
    });
}
