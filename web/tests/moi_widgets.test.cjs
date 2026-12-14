"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const {message_widget} = zrequire("moi/widgets");

const me = 1;
const alice = 2;
const bob = 3;

function names(user_ids) {
    return user_ids.map((user_id) => `user${user_id}`).join(", ");
}

// The message sent by `sender_id` with `events` as its submessages,
// as a widget.
function widget(sender_id, events) {
    const submessages = events.map(([sender_id, data], index) => ({
        id: index + 1,
        message_id: 100,
        sender_id,
        msg_type: "widget",
        content: typeof data === "string" ? data : JSON.stringify(data),
    }));
    // Submessages apply in id order, whatever order they arrive in.
    submessages.reverse();
    return message_widget({id: 100, sender_id, submessages}, me, names);
}

run_test("not a widget", () => {
    assert.equal(widget(alice, []), undefined);
    // Only the sender can make the message a widget.
    assert.equal(
        widget(alice, [[bob, {widget_type: "poll", extra_data: {question: "Q"}}]]),
        undefined,
    );
    assert.equal(widget(alice, [[alice, "not json"]]), undefined);
    assert.equal(widget(alice, [[alice, {widget_type: "tictactoe"}]]), undefined);
});

run_test("poll", () => {
    const poll_widget = widget(alice, [
        [alice, {widget_type: "poll", extra_data: {question: "Lunch?", options: ["Pho", "Pho"]}}],
        [bob, {type: "new_option", idx: 1, option: "Bun cha"}],
        [bob, {type: "question", question: "Hijacked"}],
        [me, {type: "vote", key: "canned,0", vote: 1}],
        [bob, {type: "vote", key: "canned,0", vote: 1}],
        [bob, {type: "vote", key: "canned,0", vote: -1}],
        [bob, {type: "vote", key: "3,1", vote: 1}],
    ]);
    assert.equal(poll_widget.type, "poll");
    const {question, options} = poll_widget.poll.get_widget_data();
    // Only the sender can change the question.
    assert.equal(question, "Lunch?");
    // Duplicate options are skipped.
    assert.deepEqual(
        options.map(({option, count, names, current_user_vote}) => [
            option,
            count,
            names,
            current_user_vote,
        ]),
        [
            ["Pho", 1, "user1", true],
            ["Bun cha", 1, "user3", false],
        ],
    );
    // Voting again takes the vote back.
    assert.deepEqual(poll_widget.poll.vote_event("canned,0"), {
        type: "vote",
        key: "canned,0",
        vote: -1,
    });
    assert.equal(poll_widget.poll.question_event("Dinner?"), undefined);
});

run_test("todo", () => {
    const todo_widget = widget(me, [
        [me, {widget_type: "todo", extra_data: {tasks: [{task: "Quote", desc: "by Friday"}]}}],
        [alice, {type: "new_task", key: 2, task: "Call", desc: "", completed: false}],
        [alice, {type: "new_task", key: 3, task: "Quote", desc: "again", completed: false}],
        [me, {type: "new_task", key: 4, task: "Visit", desc: "", completed: false}],
        [alice, {type: "new_task", key: 5000, task: "Too far", desc: "", completed: false}],
        [alice, {type: "strike", key: "2,2"}],
        [alice, {type: "strike", key: "0,canned"}],
        [me, {type: "strike", key: "0,canned"}],
        [alice, {type: "new_task_list_title", title: "Hijacked"}],
    ]);
    assert.equal(todo_widget.type, "todo");
    const {todo} = todo_widget;
    assert.equal(todo.title, null);
    assert.deepEqual(todo.tasks, [
        {key: "0,canned", task: "Quote", desc: "by Friday", completed: false},
        {key: "2,2", task: "Call", desc: "", completed: true},
        {key: "4,1", task: "Visit", desc: "", completed: false},
    ]);
    // Like the old web app, the next idx skips one past the last.
    assert.equal(todo.next_idx, 6);

    const renamed = widget(me, [
        [me, {widget_type: "todo", extra_data: {task_list_title: "Week"}}],
        [me, {type: "new_task_list_title", title: "Next week"}],
    ]);
    assert.equal(renamed.todo.title, "Next week");
    assert.equal(renamed.todo.next_idx, 2);
});
