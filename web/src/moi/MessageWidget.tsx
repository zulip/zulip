import {useLayoutEffect, useMemo, useRef, useState} from "react";

import type {PollData} from "../poll_data.ts";

import {Icon} from "./Icon.tsx";
import {highlight_alert_words} from "./alert_words.ts";
import {clicked_task_number, mark_task_cards} from "./bot_messages.ts";
import {show_feedback} from "./feedback.ts";
import {display_names, useAppState, useStoreVersion} from "./hooks.ts";
import {t} from "./i18n.ts";
import * as lightbox from "./lightbox.ts";
import {postprocess_content} from "./postprocess_content.ts";
import {
    add_content_controls,
    handle_content_click,
    show_global_times,
    update_elements,
} from "./rendered_markdown.ts";
import {route_hash} from "./route.ts";
import type {Message} from "./store.ts";
import * as tasks from "./tasks.ts";
import type {TodoList} from "./widgets.ts";
import {message_widget, send_widget_event} from "./widgets.ts";

// The title of a poll or to-do list, which its sender can edit.
function WidgetTitle({
    title,
    can_edit,
    start_editing,
    edit_label,
    placeholder,
    on_save,
}: {
    title: string;
    can_edit: boolean;
    start_editing: boolean;
    edit_label: string;
    placeholder: string;
    on_save: (title: string) => void;
}) {
    const [editing, setEditing] = useState(start_editing);
    // Only an edit the user starts takes the focus.
    const [focus, setFocus] = useState(false);
    const [value, setValue] = useState(title);
    // A title just saved, shown until the server confirms it.
    const [saved, setSaved] = useState<string>();
    const [shown_title, setShownTitle] = useState(title);
    if (shown_title !== title) {
        setShownTitle(title);
        setSaved(undefined);
    }

    function save(): void {
        const new_title = value.trim();
        setEditing(false);
        if (new_title !== "" && new_title !== (saved ?? title)) {
            setSaved(new_title);
            on_save(new_title);
        }
    }

    if (!editing) {
        return (
            <div className="moi-widget-head">
                <h4 className="moi-widget-title">{saved ?? title}</h4>
                {can_edit && (
                    <button
                        type="button"
                        className="moi-iconbtn"
                        aria-label={edit_label}
                        title={edit_label}
                        onClick={() => {
                            setValue(saved ?? title);
                            setEditing(true);
                            setFocus(true);
                        }}
                    >
                        <Icon name="edit" size={16} />
                    </button>
                )}
            </div>
        );
    }
    return (
        <form
            className="moi-widget-head"
            onSubmit={(event) => {
                event.preventDefault();
                save();
            }}
        >
            <input
                className="moi-widget-input"
                value={value}
                placeholder={placeholder}
                aria-label={placeholder}
                autoFocus={focus}
                onChange={(event) => {
                    setValue(event.target.value);
                }}
                onKeyDown={(event) => {
                    if (event.key === "Escape") {
                        setEditing(false);
                    }
                }}
            />
            <button
                type="button"
                className="moi-iconbtn"
                aria-label={t("cancel_edit")}
                title={t("cancel_edit")}
                onClick={() => {
                    setEditing(false);
                }}
            >
                <Icon name="x" size={16} />
            </button>
            {value.trim() !== "" && (
                <button
                    type="submit"
                    className="moi-iconbtn"
                    aria-label={t("save")}
                    title={t("save")}
                >
                    <Icon name="check" size={16} />
                </button>
            )}
        </form>
    );
}

function Poll({message, poll}: {message: Message; poll: PollData}) {
    const state = useAppState();
    const [option, setOption] = useState("");
    const is_my_poll = message.sender_id === state.user_id;
    const {question, options} = poll.get_widget_data();
    const option_present = poll.is_option_present(options, option.trim());

    function add_option(): void {
        const new_option = option.trim();
        if (new_option === "" || option_present) {
            return;
        }
        setOption("");
        void send_widget_event(message.id, poll.new_option_event(new_option));
    }

    return (
        <div className="moi-widget">
            <WidgetTitle
                title={question}
                can_edit={is_my_poll}
                // The sender of a poll without a question is asked for one.
                start_editing={is_my_poll && question === ""}
                edit_label={t("edit_question")}
                placeholder={t("add_question")}
                on_save={(new_question) => {
                    const event = poll.question_event(new_question);
                    if (event !== undefined) {
                        void send_widget_event(message.id, event);
                    }
                }}
            />
            {!is_my_poll && question.trim() === "" && (
                <div className="moi-widget-note">{t("poll_waiting")}</div>
            )}
            <ul className="moi-widget-list">
                {options.map((item) => (
                    <li key={item.key} className="moi-poll-option">
                        <button
                            type="button"
                            className={`moi-poll-vote${item.current_user_vote ? " voted" : ""}`}
                            aria-pressed={item.current_user_vote}
                            aria-label={item.option}
                            onClick={() => {
                                void send_widget_event(
                                    message.id,
                                    poll.vote_event(item.key),
                                );
                            }}
                        >
                            {item.count}
                        </button>
                        <span className="moi-poll-text">
                            {item.option}
                            {item.names !== "" && (
                                <span className="moi-poll-names">
                                    {" "}
                                    ({item.names})
                                </span>
                            )}
                        </span>
                    </li>
                ))}
            </ul>
            <form
                className="moi-widget-add"
                onSubmit={(event) => {
                    event.preventDefault();
                    add_option();
                }}
            >
                <input
                    className="moi-widget-input"
                    value={option}
                    placeholder={t("new_option")}
                    aria-label={t("new_option")}
                    onChange={(event) => {
                        setOption(event.target.value);
                    }}
                    onKeyDown={(event) => {
                        if (event.key === "Escape") {
                            setOption("");
                        }
                    }}
                />
                <button
                    type="submit"
                    className="moi-widget-button"
                    disabled={option.trim() === "" || option_present}
                    {...(option_present && {title: t("option_present")})}
                >
                    {t("add_option")}
                </button>
            </form>
        </div>
    );
}

function Todo({message, todo}: {message: Message; todo: TodoList}) {
    const state = useAppState();
    const [task, setTask] = useState("");
    const [desc, setDesc] = useState("");
    // Tasks just checked or unchecked, shown so until the server
    // confirms it.
    const [pending, setPending] = useState(new Map<string, boolean>());
    // Tasks sent since the list last changed; like the old web app,
    // each gets a new idx before the server confirms the last one.
    const [added, setAdded] = useState(0);
    const [shown_todo, setShownTodo] = useState(todo);
    if (shown_todo !== todo) {
        setShownTodo(todo);
        setPending(new Map());
        setAdded(0);
    }
    const is_my_task_list = message.sender_id === state.user_id;
    const new_task = task.trim();
    const duplicate = todo.tasks.some((item) => item.task === new_task);

    function add_task(): void {
        if (new_task === "" || duplicate) {
            return;
        }
        setTask("");
        setDesc("");
        setAdded(added + 1);
        void send_widget_event(message.id, {
            type: "new_task",
            key: todo.next_idx + added,
            task: new_task,
            desc: desc.trim(),
            completed: false,
        });
    }

    let add_title;
    if (new_task === "") {
        add_title = t("task_name_required");
    } else if (duplicate) {
        add_title = t("task_duplicate");
    }

    return (
        <div className="moi-widget">
            <WidgetTitle
                title={todo.title ?? t("task_list")}
                can_edit={is_my_task_list}
                start_editing={false}
                edit_label={t("edit_task_list_title")}
                placeholder={t("add_task_list_title")}
                on_save={(title) => {
                    void send_widget_event(message.id, {
                        type: "new_task_list_title",
                        title,
                    });
                }}
            />
            <ul className="moi-widget-list">
                {todo.tasks.map((item) => {
                    const completed = pending.get(item.key) ?? item.completed;
                    return (
                        <li key={item.key}>
                            <label
                                className={`moi-todo-task${completed ? " done" : ""}`}
                            >
                                <input
                                    type="checkbox"
                                    className="moi-todo-check"
                                    checked={completed}
                                    onChange={() => {
                                        setPending(
                                            new Map(pending).set(
                                                item.key,
                                                !completed,
                                            ),
                                        );
                                        void send_widget_event(message.id, {
                                            type: "strike",
                                            key: item.key,
                                        });
                                    }}
                                />
                                <span>
                                    <strong>{item.task}</strong>
                                    {item.desc !== "" && `: ${item.desc}`}
                                </span>
                            </label>
                        </li>
                    );
                })}
            </ul>
            <form
                className="moi-widget-add"
                onSubmit={(event) => {
                    event.preventDefault();
                    add_task();
                }}
            >
                <input
                    className="moi-widget-input"
                    value={task}
                    placeholder={t("new_task")}
                    aria-label={t("new_task")}
                    onChange={(event) => {
                        setTask(event.target.value);
                    }}
                />
                <input
                    className="moi-widget-input"
                    value={desc}
                    placeholder={t("task_description")}
                    aria-label={t("task_description")}
                    onChange={(event) => {
                        setDesc(event.target.value);
                    }}
                />
                <button
                    type="submit"
                    className="moi-widget-button"
                    disabled={add_title !== undefined}
                    {...(add_title !== undefined && {title: add_title})}
                >
                    {t("add_task")}
                </button>
            </form>
        </div>
    );
}

// The message's content, or its poll or to-do list.
export function MessageContent({message}: {message: Message}) {
    const state = useAppState();
    const widget = useMemo(
        () =>
            message_widget(message, state.user_id, (user_ids) =>
                display_names(state, user_ids),
            ),
        [message, state],
    );
    const content_ref = useRef<HTMLDivElement>(null);
    const raw_html = message.match_content ?? message.content;
    const alerted = message.flags?.includes("has_alert_word") === true;
    const html = useMemo(() => {
        const postprocessed = postprocess_content(raw_html, state.media);
        return alerted
            ? highlight_alert_words(postprocessed, state.alert_words)
            : postprocessed;
    }, [raw_html, state.media, alerted, state.alert_words]);
    const from_bot = state.users.get(message.sender_id)?.is_bot === true;
    useLayoutEffect(() => {
        if (content_ref.current !== null) {
            show_global_times(content_ref.current);
            add_content_controls(content_ref.current);
            if (from_bot) {
                mark_task_cards(content_ref.current);
            }
        }
    }, [html, widget, from_bot]);

    async function open_task(stream_id: number, number: number): Promise<void> {
        try {
            const task = await tasks.find_channel_task(stream_id, number);
            if (task !== undefined) {
                window.location.hash = route_hash({
                    view: "tasks",
                    stream_id,
                    task_id: task.id,
                });
                return;
            }
        } catch {
            // Shown below, as for a task that no longer exists.
        }
        show_feedback({
            title: t("task_details"),
            text: t("task_error_not_found"),
        });
    }
    // Names can change after the message is shown.
    const version = useStoreVersion();
    useLayoutEffect(() => {
        if (content_ref.current !== null) {
            update_elements(content_ref.current, state, message.flags ?? []);
        }
    }, [html, widget, version]);
    if (widget?.type === "poll") {
        return <Poll message={message} poll={widget.poll} />;
    }
    if (widget?.type === "todo") {
        return <Todo message={message} todo={widget.todo} />;
    }
    return (
        <div
            ref={content_ref}
            className="rendered_markdown"
            data-sender={message.sender_full_name}
            onClick={(event) => {
                const task_number = clicked_task_number(event.nativeEvent);
                if (
                    task_number !== undefined &&
                    message.stream_id !== undefined
                ) {
                    event.stopPropagation();
                    void open_task(message.stream_id, task_number);
                    return;
                }
                if (
                    handle_content_click(event.nativeEvent, lightbox.open_media)
                ) {
                    event.stopPropagation();
                }
            }}
            onKeyDown={(event) => {
                const task_number = clicked_task_number(event.nativeEvent);
                if (
                    event.key === "Enter" &&
                    task_number !== undefined &&
                    message.stream_id !== undefined
                ) {
                    void open_task(message.stream_id, task_number);
                }
            }}
            dangerouslySetInnerHTML={{__html: html}}
        />
    );
}
