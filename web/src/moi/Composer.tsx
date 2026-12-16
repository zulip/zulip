import type {Meta, Uppy} from "@uppy/core";
import type {TusBody} from "@uppy/tus";
import type {KeyboardEvent} from "react";
import {useEffect, useLayoutEffect, useRef, useState} from "react";
import {setFieldText} from "text-field-edit";
import * as z from "zod/mini";

import {CreateTaskDialog, useChannelBoard} from "./CreateTaskDialog.tsx";
import {GlobalTimePicker} from "./GlobalTimePicker.tsx";
import {Icon} from "./Icon.tsx";
import {SavedSnippets} from "./SavedSnippets.tsx";
import {SendMenu} from "./SendMenu.tsx";
import {Typeahead} from "./Typeahead.tsx";
import {ApiError, api_error_message, api_post} from "./api.ts";
import {
    call_link,
    create_call_url,
    needs_oauth,
    oauth_call_provider,
    open_oauth_window,
    show_video_call_button,
    show_voice_call_button,
} from "./calls.ts";
import * as compose_actions from "./compose_actions.ts";
import {channel_name, topic_name} from "./conversation.ts";
import {get_draft, save_draft} from "./drafts.ts";
import {show_feedback} from "./feedback.ts";
import {format_full_date_time} from "./format.ts";
import type {FormatType, TextState} from "./format_text.ts";
import {format_text, indent_list} from "./format_text.ts";
import {useAppState, user_names} from "./hooks.ts";
import {t} from "./i18n.ts";
import * as lightbox from "./lightbox.ts";
import {mentioned_user_ids} from "./mentions.ts";
import {
    can_add_subscribers,
    topic_blocked_reason,
    wildcard_mentions,
} from "./permissions.ts";
import {postprocess_content} from "./postprocess_content.ts";
import {
    add_content_controls,
    handle_content_click,
    show_global_times,
} from "./rendered_markdown.ts";
import {
    MINIMUM_SCHEDULED_MESSAGE_DELAY_SECONDS,
    delete_scheduled_message,
    earliest_timestamp,
    schedule_message,
    scheduled_messages_for,
} from "./scheduled.ts";
import {is_mac} from "./shortcuts.ts";
import * as store from "./store.ts";
import type {Completion, Suggestion} from "./typeahead.ts";
import {completion_text, get_completion, get_suggestions} from "./typeahead.ts";
import * as typing from "./typing.ts";
import type {UploadCallbacks} from "./upload.ts";
import {contains_folder, create_uploader} from "./upload.ts";
import {
    insert_block,
    insert_inline,
    is_image_type,
    upload_syntax,
    with_attachments,
} from "./upload_text.ts";
import {is_zcommand, run_zcommand} from "./zcommand.ts";

// Where the compose box sends: a topic, a channel (with a topic
// chosen in the compose box), or a direct message conversation.
export type ComposeTarget =
    | {type: "channel"; stream_id: number; topic?: string}
    | {type: "dm"; user_ids: number[]};

// The formatting buttons, in the old web app's order, each with the
// icon of the same name.
const format_buttons: {type: FormatType; label: Parameters<typeof t>[0]}[] = [
    {type: "link", label: "format_link"},
    {type: "bold", label: "format_bold"},
    {type: "italic", label: "format_italic"},
    {type: "strikethrough", label: "format_strikethrough"},
    {type: "numbered", label: "format_numbered"},
    {type: "bulleted", label: "format_bulleted"},
    {type: "quote", label: "format_quote"},
    {type: "spoiler", label: "format_spoiler"},
    {type: "code", label: "format_code"},
    {type: "latex", label: "format_latex"},
];

// The old web app's formatting shortcuts, used with Ctrl (Cmd on a Mac).
function shortcut_format_type(event: KeyboardEvent): FormatType | undefined {
    const key = event.key.toLowerCase();
    if (key === "b") {
        return "bold";
    }
    if (key === "i" && !event.shiftKey) {
        return "italic";
    }
    if (key === "l" && event.shiftKey) {
        return "link";
    }
    if (key === "c" && event.shiftKey) {
        return "code";
    }
    return undefined;
}

const render_response_schema = z.object({rendered: z.string()});

function escape_html(text: string): string {
    const element = document.createElement("span");
    element.textContent = text;
    return element.innerHTML;
}

// The preview shows the server's rendering of the message, or a
// notice like "Nothing to preview".
type Preview = {html: string} | {notice: string};

// A file attached to the message, shown above the compose box while
// it uploads and until the message is sent. `syntax` is its Markdown
// once uploaded, and `preview_url` a local copy of an image.
type Attachment = {
    id: string;
    name: string;
    percent: number;
    preview_url: string | undefined;
    syntax: string | undefined;
};

type UploadError = {id: number; message: string};
let next_upload_error_id = 0;

function upload_error(message: string): UploadError {
    next_upload_error_id += 1;
    return {id: next_upload_error_id, message};
}

export function Composer({target}: {target: ComposeTarget}) {
    const state = useAppState();
    const [content, setContent] = useState(
        () => get_draft(target)?.content ?? "",
    );
    // In a channel view, messages go to the empty topic ("general
    // chat") unless the user types another one.
    // As the old web app's expand button, a taller compose box for
    // long messages, until the message is sent.
    const [expanded, setExpanded] = useState(false);
    const [topic, setTopic] = useState(() => get_draft(target)?.topic ?? "");
    // Set after unscheduling a message to edit it, to offer scheduling
    // it again for the same time.
    const [unscheduled_timestamp, setUnscheduledTimestamp] = useState(
        () => get_draft(target)?.unscheduled_timestamp,
    );
    // The message just scheduled from this compose box, which can be
    // unscheduled with "Undo".
    const [scheduled, setScheduled] = useState<{
        id: number;
        content: string;
        timestamp: number;
        moved_to_earliest: boolean;
    }>();
    // A call to add once the user connects their account with the
    // call provider in the window opened for it.
    const [call_after_oauth, setCallAfterOAuth] = useState<{
        provider: store.OAuthCallProvider;
        is_voice_call: boolean;
    }>();
    // A Google Meet call waiting for the user to confirm that they
    // will sign in with the organization's Google Workspace.
    const [google_confirm, setGoogleConfirm] = useState<{
        is_voice_call: boolean;
    }>();
    // Users the message just sent mentioned who are not in its
    // channel, to suggest adding them; a mention may be a mistake, so
    // they are only added when the user chooses to.
    const [unsubscribed_mentions, setUnsubscribedMentions] =
        useState<number[]>();
    // Undefined while loading, or when loading failed.
    const [topics, setTopics] = useState<store.Topic[]>();
    const [error, setError] = useState<string>();
    const [sending, setSending] = useState(false);
    const textarea_ref = useRef<HTMLTextAreaElement>(null);
    const topic_input_ref = useRef<HTMLInputElement>(null);
    const [completion, setCompletion] = useState<Completion>();
    const [selected, setSelected] = useState(0);
    const [completion_topics, setCompletionTopics] = useState<string[]>([]);
    // What to select after a suggestion is chosen: the command's
    // placeholder, or nothing, with the cursor after the suggestion.
    const next_selection = useRef<[number, number] | undefined>(undefined);
    // The formatting button shows the formatting buttons, and "+" the
    // less used tools; one at a time, so that the toolbar fits.
    const [open_tools, setOpenTools] = useState<"formatting" | "more">();
    const formatting_open = open_tools === "formatting";
    const more_tools_open = open_tools === "more";
    // Set while in preview mode.
    const [preview, setPreview] = useState<Preview>();
    const preview_content_ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (preview_content_ref.current !== null) {
            show_global_times(preview_content_ref.current);
            add_content_controls(preview_content_ref.current);
        }
    }, [preview]);
    const in_preview = preview !== undefined;
    const preview_ref = useRef<HTMLDivElement>(null);
    // Counts preview requests, so that a late response to an older
    // request does not replace a newer preview.
    const preview_count = useRef(0);
    useEffect(() => {
        if (in_preview) {
            preview_ref.current?.focus();
        }
    }, [in_preview]);
    // Leaving the conversation stops the typing notification.
    useEffect(
        () => () => {
            typing.stop(state);
        },
        [],
    );
    // The view gives each conversation its own compose box, so the
    // target does not change.
    useEffect(() => {
        save_draft(target, {content, topic, unscheduled_timestamp});
    }, [content, topic, unscheduled_timestamp]);

    const call_token_ready =
        call_after_oauth !== undefined &&
        state.video_calls.has_token[call_after_oauth.provider];
    useEffect(() => {
        if (call_after_oauth !== undefined && call_token_ready) {
            setCallAfterOAuth(undefined);
            void add_call(call_after_oauth.is_voice_call);
        }
    }, [call_token_ready]);

    const [attachments, setAttachments] = useState<Attachment[]>([]);
    const [upload_errors, setUploadErrors] = useState<UploadError[]>([]);
    const uppy_ref = useRef<Uppy<Meta, TusBody>>(undefined);
    const image_input_ref = useRef<HTMLInputElement>(null);
    const file_input_ref = useRef<HTMLInputElement>(null);
    const uploads_enabled = state.max_file_upload_size_mib > 0;
    // The uploader and the drop handler call the latest render's
    // functions.
    const upload_callbacks = useRef<
        UploadCallbacks & {upload_files: (files: File[]) => void}
    >(undefined);

    const choose_topic =
        target.type === "channel" && target.topic === undefined;
    const stream_id = target.type === "channel" ? target.stream_id : undefined;
    const task_board = useChannelBoard(stream_id);
    const [creating_task, setCreatingTask] = useState(false);

    useEffect(() => {
        if (!choose_topic || stream_id === undefined) {
            return;
        }
        void (async () => {
            try {
                setTopics(await store.fetch_topics(stream_id));
            } catch {
                setTopics(undefined);
            }
        })();
    }, [choose_topic, stream_id]);

    // The textarea grows with its content, up to the CSS max-height;
    // expanded, it keeps the CSS height.
    useEffect(() => {
        const textarea = textarea_ref.current;
        if (textarea !== null) {
            textarea.style.height = "";
            if (!expanded) {
                textarea.style.height = "auto";
                textarea.style.height = `${textarea.scrollHeight}px`;
            }
            if (next_selection.current !== undefined) {
                textarea.setSelectionRange(...next_selection.current);
                next_selection.current = undefined;
            }
        }
    }, [content, expanded]);

    const max_file_upload_size_mib = state.max_file_upload_size_mib;
    useEffect(() => {
        const uppy = create_uploader(max_file_upload_size_mib, {
            on_progress(...args) {
                upload_callbacks.current?.on_progress(...args);
            },
            on_success(...args) {
                upload_callbacks.current?.on_success(...args);
            },
            on_error(...args) {
                upload_callbacks.current?.on_error(...args);
            },
        });
        uppy_ref.current = uppy;
        return () => {
            uppy.destroy();
        };
    }, [max_file_upload_size_mib]);

    // Files dropped anywhere in the window are uploaded here.
    useEffect(() => {
        function on_dragover(event: DragEvent): void {
            if (event.dataTransfer?.types.includes("Files")) {
                event.preventDefault();
            }
        }
        function on_drop(event: DragEvent): void {
            if (!event.dataTransfer?.types.includes("Files")) {
                return;
            }
            event.preventDefault();
            if (contains_folder(event.dataTransfer)) {
                setUploadErrors([upload_error(t("folder_upload_error"))]);
                return;
            }
            upload_callbacks.current?.upload_files([
                ...event.dataTransfer.files,
            ]);
        }
        document.addEventListener("dragover", on_dragover);
        document.addEventListener("drop", on_drop);
        return () => {
            document.removeEventListener("dragover", on_dragover);
            document.removeEventListener("drop", on_drop);
        };
    }, []);

    const completion_stream_id =
        completion?.kind === "topic"
            ? state.subscriptions.find(
                  (subscription) =>
                      subscription.name === completion.stream_name,
              )?.stream_id
            : undefined;
    useEffect(() => {
        if (completion_stream_id === undefined) {
            setCompletionTopics([]);
            return;
        }
        void (async () => {
            try {
                const fetched = await store.fetch_topics(completion_stream_id);
                setCompletionTopics(fetched.map((option) => option.name));
            } catch {
                setCompletionTopics([]);
            }
        })();
    }, [completion_stream_id]);

    const suggestions =
        completion === undefined
            ? []
            : get_suggestions(
                  state,
                  completion,
                  wildcard_mentions(
                      state,
                      target.type === "dm" ? undefined : target.stream_id,
                  ),
                  completion_topics,
              );

    function update_completion(textarea: HTMLTextAreaElement): void {
        const next =
            textarea.selectionStart === textarea.selectionEnd
                ? get_completion(
                      textarea.value.slice(0, textarea.selectionStart),
                  )
                : undefined;
        setCompletion(next);
        setSelected(0);
    }

    function choose(suggestion: Suggestion): void {
        const textarea = textarea_ref.current;
        if (completion === undefined || textarea === null) {
            return;
        }
        const replacement = completion_text(
            state,
            suggestion,
            completion.kind === "silent_mention",
        );
        const cursor = textarea.selectionStart;
        const end = completion.start + replacement.length;
        next_selection.current =
            suggestion.type === "slash"
                ? [end - suggestion.placeholder.length, end]
                : [end, end];
        setContent(
            content.slice(0, completion.start) +
                replacement +
                content.slice(cursor),
        );
        setCompletion(undefined);
    }

    // Text from a message action, like a quote, goes into this compose
    // box if it sends to the message's conversation.
    function insert_from_action(
        conversation: store.Conversation,
        text: string,
    ): boolean {
        const textarea = textarea_ref.current;
        if (
            textarea === null ||
            !compose_actions.can_send_to(target, conversation)
        ) {
            return false;
        }
        if (choose_topic && conversation.type === "channel") {
            setTopic(conversation.topic);
        }
        if (in_preview) {
            hide_preview();
        }
        apply_text_change(insert_block(text_state(textarea), text));
        return true;
    }
    // The listener calls the latest render's function.
    const insert_from_action_ref = useRef(insert_from_action);
    insert_from_action_ref.current = insert_from_action;
    useEffect(
        () =>
            compose_actions.on_insert((conversation, text) =>
                insert_from_action_ref.current(conversation, text),
            ),
        [],
    );
    const start_call_ref = useRef(start_call);
    start_call_ref.current = start_call;
    useEffect(
        () =>
            compose_actions.on_call_request((call_stream_id) => {
                if (
                    target.type !== "channel" ||
                    target.stream_id !== call_stream_id
                ) {
                    return false;
                }
                start_call_ref.current(false);
                return true;
            }),
        [],
    );
    useEffect(() => {
        if (!choose_topic || target.type !== "channel") {
            return undefined;
        }
        function start_new_topic(): void {
            setTopic("");
            topic_input_ref.current?.focus();
        }
        if (compose_actions.take_new_topic(target.stream_id)) {
            start_new_topic();
        }
        return compose_actions.on_new_topic_request((new_topic_stream_id) => {
            if (new_topic_stream_id !== target.stream_id) {
                return false;
            }
            start_new_topic();
            return true;
        });
    }, []);
    useEffect(() => {
        const textarea = textarea_ref.current;
        if (textarea !== null && compose_actions.take_focus(target)) {
            textarea.focus();
            textarea.setSelectionRange(
                textarea.value.length,
                textarea.value.length,
            );
        }
    }, []);

    // Applies a change to the text with undo support, as the old web
    // app does.
    function apply_text_change(change: TextState): void {
        const textarea = textarea_ref.current;
        if (textarea === null) {
            return;
        }
        textarea.focus();
        if (change.text !== textarea.value) {
            // Set first, since outside an event handler, the content
            // effect runs while setFieldText's input event is handled.
            next_selection.current = [change.start, change.end];
            setFieldText(textarea, change.text);
        }
        textarea.setSelectionRange(change.start, change.end);
    }

    function insert_inline_text(syntax: string): void {
        const textarea = textarea_ref.current;
        if (textarea !== null) {
            apply_text_change(insert_inline(text_state(textarea), syntax));
        }
    }

    function apply_format(type: FormatType): void {
        const textarea = textarea_ref.current;
        if (textarea === null) {
            return;
        }
        apply_text_change(
            format_text(
                {
                    text: textarea.value,
                    start: textarea.selectionStart,
                    end: textarea.selectionEnd,
                },
                type,
            ),
        );
    }

    async function show_preview(): Promise<void> {
        preview_count.current += 1;
        const count = preview_count.current;
        if (content.length === 0) {
            setPreview({notice: t("nothing_to_preview")});
            return;
        }
        setPreview({notice: t("loading")});
        let next: Preview;
        try {
            const {rendered} = z.parse(
                render_response_schema,
                await api_post("messages/render", {content}),
            );
            next = {html: rendered};
            // As in the old web app, the preview of a /me message
            // starts with the sender's name.
            if (content.startsWith("/me ")) {
                const name = state.users.get(state.user_id)?.full_name ?? "";
                next = {
                    html: `<p><strong>${escape_html(name)}</strong>${rendered.slice("<p>/me".length)}`,
                };
            }
        } catch {
            next = {notice: t("preview_error")};
        }
        if (count === preview_count.current) {
            setPreview(next);
        }
    }

    function hide_preview(): void {
        preview_count.current += 1;
        setPreview(undefined);
        // The textarea is shown again after this render.
        setTimeout(() => textarea_ref.current?.focus(), 0);
    }

    function toggle_preview(): void {
        if (!in_preview) {
            void show_preview();
        } else {
            hide_preview();
        }
    }

    function text_state(textarea: HTMLTextAreaElement): TextState {
        return {
            text: textarea.value,
            start: textarea.selectionStart,
            end: textarea.selectionEnd,
        };
    }

    function remove_attachment(file_id: string): void {
        setAttachments((current) =>
            current.filter((attachment) => {
                if (
                    attachment.id === file_id &&
                    attachment.preview_url !== undefined
                ) {
                    URL.revokeObjectURL(attachment.preview_url);
                }
                return attachment.id !== file_id;
            }),
        );
    }

    function upload_files(files: File[]): void {
        const uppy = uppy_ref.current;
        if (files.length === 0 || uppy === undefined) {
            return;
        }
        // A new attempt replaces errors from earlier ones.
        setUploadErrors([]);
        if (!uploads_enabled) {
            setUploadErrors([upload_error(t("uploads_disabled"))]);
            return;
        }
        if (in_preview) {
            hide_preview();
        }
        for (const file of files) {
            let file_id;
            try {
                file_id = uppy.addFile({
                    source: "moi-composer",
                    name: file.name,
                    type: file.type,
                    data: file,
                });
            } catch {
                // The uploader reports the error.
                continue;
            }
            setAttachments((current) => [
                ...current,
                {
                    id: file_id,
                    name: file.name,
                    percent: 0,
                    preview_url: is_image_type(file.type)
                        ? URL.createObjectURL(file)
                        : undefined,
                    syntax: undefined,
                },
            ]);
        }
    }

    function cancel_attachment(attachment: Attachment): void {
        if (attachment.syntax === undefined) {
            uppy_ref.current?.removeFile(attachment.id);
        }
        remove_attachment(attachment.id);
    }

    function clear_attachments(): void {
        for (const attachment of attachments) {
            if (attachment.preview_url !== undefined) {
                URL.revokeObjectURL(attachment.preview_url);
            }
        }
        setAttachments([]);
    }

    upload_callbacks.current = {
        upload_files,
        on_progress(file_id, percent) {
            setAttachments((current) =>
                current.map((attachment) =>
                    attachment.id === file_id
                        ? {...attachment, percent}
                        : attachment,
                ),
            );
        },
        on_success(file_id, _name, type, filename, url) {
            const syntax = upload_syntax(filename, url, type);
            setAttachments((current) =>
                current.map((attachment) =>
                    attachment.id === file_id
                        ? {...attachment, percent: 100, syntax}
                        : attachment,
                ),
            );
        },
        on_error(file_id, _name, message) {
            if (file_id !== undefined) {
                remove_attachment(file_id);
            }
            setUploadErrors((current) => [...current, upload_error(message)]);
        },
    };

    function on_file_input_change(input: HTMLInputElement): void {
        upload_files([...(input.files ?? [])]);
        input.value = "";
    }

    let placeholder;
    // Names the meeting for call providers that show a name.
    let call_label: string;
    if (target.type === "dm") {
        const user_ids = store.dm_user_ids(target.user_ids, state.user_id);
        placeholder = t("compose_to", {recipient: user_names(state, user_ids)});
        call_label =
            user_ids.length === 1 && user_ids[0] === state.user_id
                ? ""
                : user_names(state, user_ids);
    } else {
        const recipient = `#${channel_name(state, target.stream_id)}`;
        const send_topic = topic_name(target.topic ?? topic.trim());
        placeholder =
            target.topic === undefined
                ? t("compose_to", {recipient: `${recipient} › ${send_topic}`})
                : t("reply_in_topic");
        call_label = `${recipient} > ${send_topic}`;
    }

    async function add_call(is_voice_call: boolean): Promise<void> {
        setError(undefined);
        try {
            const url = await create_call_url(
                state.video_calls,
                is_voice_call,
                call_label,
            );
            const textarea = textarea_ref.current;
            if (textarea !== null) {
                apply_text_change(
                    insert_block(
                        text_state(textarea),
                        call_link(url, is_voice_call),
                    ),
                );
            }
        } catch (call_error) {
            if (
                call_error instanceof ApiError &&
                typeof call_error.data === "object" &&
                call_error.data !== null &&
                "code" in call_error.data &&
                call_error.data.code === "INVALID_VIDEO_CALL_PROVIDER_TOKEN"
            ) {
                // The next call asks the user to connect again.
                store.forget_call_token(oauth_call_provider(state.video_calls));
            }
            setError(api_error_message(call_error) ?? t("call_error"));
        }
    }

    function start_call(is_voice_call: boolean): void {
        const provider = oauth_call_provider(state.video_calls);
        if (provider === undefined || !needs_oauth(state.video_calls)) {
            void add_call(is_voice_call);
        } else if (
            provider === "google_meet" &&
            state.video_calls.google_meet_app_internal
        ) {
            setGoogleConfirm({is_voice_call});
        } else {
            open_oauth_window(provider);
            setCallAfterOAuth({provider, is_voice_call});
        }
    }

    const topic_blocked =
        choose_topic && stream_id !== undefined
            ? topic_blocked_reason(
                  state,
                  stream_id,
                  topic,
                  topics?.map(({name}) => name),
              )
            : undefined;
    const message_content = with_attachments(
        content,
        attachments.flatMap(({syntax}) =>
            syntax === undefined ? [] : [syntax],
        ),
    );
    const can_send =
        !sending &&
        attachments.every(({syntax}) => syntax !== undefined) &&
        message_content !== "" &&
        topic_blocked === undefined;

    async function send(): Promise<void> {
        if (!can_send) {
            return;
        }
        setSending(true);
        setError(undefined);
        try {
            if (attachments.length === 0 && is_zcommand(content)) {
                setError(await run_zcommand(content));
            } else {
                await api_post(
                    "messages",
                    target.type === "dm"
                        ? {
                              type: "direct",
                              to: target.user_ids,
                              content: message_content,
                          }
                        : {
                              type: "stream",
                              to: target.stream_id,
                              topic: target.topic ?? topic.trim(),
                              content: message_content,
                          },
                );
            }
            setContent("");
            clear_attachments();
            typing.stop(state);
            setUnscheduledTimestamp(undefined);
            setScheduled(undefined);
            if (target.type === "channel") {
                void suggest_adding_mentioned(
                    target.stream_id,
                    message_content,
                );
            }
            setExpanded(false);
            if (in_preview) {
                hide_preview();
            }
        } catch (send_error) {
            setError(api_error_message(send_error) ?? t("send_error"));
        } finally {
            setSending(false);
            textarea_ref.current?.focus();
        }
    }

    async function suggest_adding_mentioned(
        sent_stream_id: number,
        sent_content: string,
    ): Promise<void> {
        const subscription = state.subscriptions.find(
            (s) => s.stream_id === sent_stream_id,
        );
        const user_ids = mentioned_user_ids(state, sent_content);
        if (
            subscription === undefined ||
            user_ids.length === 0 ||
            !can_add_subscribers(state, subscription)
        ) {
            setUnsubscribedMentions(undefined);
            return;
        }
        try {
            const subscribers = new Set(
                await store.fetch_subscribers(sent_stream_id),
            );
            const missing = user_ids.filter((id) => !subscribers.has(id));
            setUnsubscribedMentions(missing.length > 0 ? missing : undefined);
        } catch {
            setUnsubscribedMentions(undefined);
        }
    }

    async function add_mentioned(user_ids: number[]): Promise<void> {
        const subscription = state.subscriptions.find(
            (s) =>
                target.type === "channel" && s.stream_id === target.stream_id,
        );
        if (subscription === undefined) {
            return;
        }
        setUnsubscribedMentions(undefined);
        try {
            await store.add_subscribers(subscription.name, user_ids);
            show_feedback({
                title: t("add_subscribers_title", {name: subscription.name}),
                text: t("add_subscribers_done", {count: user_ids.length}),
            });
        } catch (add_error) {
            setError(
                api_error_message(add_error) ?? t("add_subscribers_error"),
            );
        }
    }

    async function schedule(timestamp: number): Promise<void> {
        if (!can_send) {
            return;
        }
        // As in the old web app, times too soon move to the earliest
        // allowed time, with a note saying so.
        const earliest = earliest_timestamp(new Date());
        const moved_to_earliest = timestamp < earliest;
        const send_at = Math.max(timestamp, earliest);
        setSending(true);
        setError(undefined);
        try {
            const id = await schedule_message(
                target,
                topic,
                message_content,
                send_at,
            );
            setScheduled({
                id,
                content: message_content,
                timestamp: send_at,
                moved_to_earliest,
            });
            setContent("");
            clear_attachments();
            typing.stop(state);
            setUnscheduledTimestamp(undefined);
            setExpanded(false);
            if (in_preview) {
                hide_preview();
            }
        } catch (schedule_error) {
            setError(api_error_message(schedule_error) ?? t("schedule_error"));
        } finally {
            setSending(false);
            textarea_ref.current?.focus();
        }
    }

    async function undo_schedule(): Promise<void> {
        if (scheduled === undefined) {
            return;
        }
        try {
            await delete_scheduled_message(scheduled.id);
            setContent(scheduled.content);
            setUnscheduledTimestamp(scheduled.timestamp);
            setScheduled(undefined);
        } catch (undo_error) {
            setError(api_error_message(undo_error) ?? t("schedule_error"));
        }
    }

    const scheduled_count = scheduled_messages_for(state, target, topic).length;

    return (
        <>
            <form
                className={
                    expanded
                        ? "moi-composer moi-composer-expanded"
                        : "moi-composer"
                }
                onSubmit={(event) => {
                    event.preventDefault();
                    void send();
                }}
                onKeyDown={(event) => {
                    if (
                        event.altKey &&
                        !event.ctrlKey &&
                        !event.metaKey &&
                        event.code === "KeyP"
                    ) {
                        event.preventDefault();
                        toggle_preview();
                    }
                }}
            >
                {choose_topic && (
                    <label className="moi-compose-topic">
                        <span>{t("topic")}</span>
                        <input
                            ref={topic_input_ref}
                            type="text"
                            list="moi-compose-topics"
                            value={topic}
                            maxLength={state.max_topic_length}
                            placeholder={topic_name("")}
                            onChange={(event) => {
                                setTopic(event.target.value);
                            }}
                        />
                        <datalist id="moi-compose-topics">
                            {(topics ?? [])
                                .filter((option) => option.name !== "")
                                .map((option) => (
                                    <option
                                        key={option.name}
                                        value={option.name}
                                    />
                                ))}
                        </datalist>
                    </label>
                )}
                {attachments.length > 0 && (
                    <div className="moi-attachments">
                        {attachments.map((attachment) => (
                            <div
                                key={attachment.id}
                                className={
                                    attachment.preview_url === undefined
                                        ? "moi-attachment moi-attachment-file"
                                        : "moi-attachment"
                                }
                                title={attachment.name}
                            >
                                {attachment.preview_url === undefined ? (
                                    <>
                                        <Icon name="clip" size={18} />
                                        <span className="moi-attachment-name">
                                            {attachment.name}
                                        </span>
                                    </>
                                ) : (
                                    <img
                                        src={attachment.preview_url}
                                        alt={attachment.name}
                                    />
                                )}
                                {attachment.syntax === undefined && (
                                    <div
                                        className="moi-attachment-loading"
                                        role="progressbar"
                                        aria-label={t("uploading", {
                                            filename: attachment.name,
                                        })}
                                        aria-valuenow={Math.round(
                                            attachment.percent,
                                        )}
                                    >
                                        <span className="moi-spinner" />
                                    </div>
                                )}
                                <button
                                    type="button"
                                    className="moi-attachment-remove"
                                    aria-label={t("remove")}
                                    title={t("remove")}
                                    onClick={() => {
                                        cancel_attachment(attachment);
                                    }}
                                >
                                    <Icon name="x" size={12} />
                                </button>
                            </div>
                        ))}
                    </div>
                )}
                {upload_errors.map((item) => (
                    <div
                        key={item.id}
                        className="moi-upload moi-upload-error"
                        role="alert"
                    >
                        <span className="moi-upload-text">{item.message}</span>
                        <button
                            type="button"
                            className="moi-upload-dismiss"
                            aria-label={t("dismiss")}
                            title={t("dismiss")}
                            onClick={() => {
                                setUploadErrors((current) =>
                                    current.filter(({id}) => id !== item.id),
                                );
                            }}
                        >
                            <Icon name="x" size={16} />
                        </button>
                    </div>
                ))}
                {scheduled !== undefined && (
                    <div className="moi-compose-notice" role="status">
                        <span className="moi-compose-notice-text">
                            {scheduled.moved_to_earliest &&
                                `${t("minimum_delay_note", {
                                    minutes:
                                        MINIMUM_SCHEDULED_MESSAGE_DELAY_SECONDS /
                                        60,
                                })} `}
                            {t("message_scheduled", {
                                time: format_full_date_time(
                                    scheduled.timestamp,
                                ),
                            })}{" "}
                            <a href="#scheduled">{t("view_scheduled")}</a>
                        </span>
                        <button
                            type="button"
                            className="moi-compose-notice-button"
                            onClick={() => {
                                void undo_schedule();
                            }}
                        >
                            {t("undo")}
                        </button>
                    </div>
                )}
                {unsubscribed_mentions !== undefined && (
                    <div className="moi-compose-notice" role="status">
                        <span className="moi-compose-notice-text">
                            {t("mentioned_not_subscribed", {
                                names: user_names(state, unsubscribed_mentions),
                            })}
                        </span>
                        <button
                            type="button"
                            className="moi-compose-notice-button"
                            onClick={() => {
                                setUnsubscribedMentions(undefined);
                            }}
                        >
                            {t("skip")}
                        </button>
                        <button
                            type="button"
                            className="moi-compose-notice-button primary"
                            onClick={() => {
                                void add_mentioned(unsubscribed_mentions);
                            }}
                        >
                            {t("add_mentioned_to_channel")}
                        </button>
                    </div>
                )}
                {unscheduled_timestamp !== undefined && (
                    <div className="moi-compose-notice warning" role="status">
                        <span className="moi-compose-notice-text">
                            {t("message_unscheduled")}
                        </span>
                        <button
                            type="button"
                            className="moi-compose-notice-button"
                            disabled={!can_send}
                            onClick={() => {
                                void schedule(unscheduled_timestamp);
                            }}
                        >
                            {t("schedule_for", {
                                time: format_full_date_time(
                                    unscheduled_timestamp,
                                ),
                            })}
                        </button>
                    </div>
                )}
                {scheduled_count > 0 && scheduled === undefined && (
                    <div className="moi-compose-notice quiet">
                        <a href="#scheduled">
                            {t("scheduled_indicator", {count: scheduled_count})}
                        </a>
                    </div>
                )}
                {google_confirm !== undefined && (
                    <div className="moi-compose-notice" role="alertdialog">
                        <span className="moi-compose-notice-text">
                            <strong>{t("continue_with_google")}</strong>{" "}
                            {t("google_meet_internal")}
                        </span>
                        <button
                            type="button"
                            className="moi-compose-notice-button"
                            onClick={() => {
                                setGoogleConfirm(undefined);
                            }}
                        >
                            {t("cancel")}
                        </button>
                        <button
                            type="button"
                            className="moi-compose-notice-button"
                            onClick={() => {
                                setGoogleConfirm(undefined);
                                open_oauth_window("google_meet");
                                setCallAfterOAuth({
                                    provider: "google_meet",
                                    is_voice_call: google_confirm.is_voice_call,
                                });
                            }}
                        >
                            {t("continue")}
                        </button>
                    </div>
                )}
                {topic_blocked !== undefined && content.trim() !== "" && (
                    <div className="moi-compose-error" role="alert">
                        {t(topic_blocked)}
                    </div>
                )}
                {error !== undefined && (
                    <div className="moi-compose-error" role="alert">
                        {error}
                    </div>
                )}
                <div className="moi-compose-tools">
                    {uploads_enabled && (
                        <>
                            <button
                                type="button"
                                className="moi-compose-tool"
                                aria-label={t("upload_image")}
                                title={t("upload_image")}
                                disabled={in_preview}
                                onClick={() => image_input_ref.current?.click()}
                            >
                                <Icon name="image" />
                                <span>{t("upload_image_short")}</span>
                            </button>
                            <button
                                type="button"
                                className="moi-compose-tool"
                                aria-label={t("upload_file")}
                                title={t("upload_file")}
                                disabled={in_preview}
                                onClick={() => file_input_ref.current?.click()}
                            >
                                <Icon name="clip" />
                                <span>{t("upload_file_short")}</span>
                            </button>
                            <input
                                ref={image_input_ref}
                                type="file"
                                accept="image/*"
                                multiple
                                hidden
                                onChange={(event) => {
                                    on_file_input_change(event.currentTarget);
                                }}
                            />
                            <input
                                ref={file_input_ref}
                                type="file"
                                multiple
                                hidden
                                onChange={(event) => {
                                    on_file_input_change(event.currentTarget);
                                }}
                            />
                        </>
                    )}
                    <button
                        type="button"
                        className="moi-compose-tool"
                        aria-label={t("formatting")}
                        title={t("formatting")}
                        aria-expanded={formatting_open}
                        disabled={in_preview}
                        onClick={() => {
                            setOpenTools(
                                formatting_open ? undefined : "formatting",
                            );
                        }}
                    >
                        <Icon name="format" />
                    </button>
                    {formatting_open &&
                        format_buttons.map(({type, label}) => (
                            <button
                                key={type}
                                type="button"
                                className="moi-compose-tool"
                                aria-label={t(label)}
                                title={t(label)}
                                disabled={in_preview}
                                // Keeps the selection in the textarea.
                                onMouseDown={(event) => {
                                    event.preventDefault();
                                }}
                                onClick={() => {
                                    apply_format(type);
                                }}
                            >
                                <Icon name={type} />
                            </button>
                        ))}
                    <button
                        type="button"
                        className="moi-compose-tool"
                        aria-label={t("more_compose_tools")}
                        title={t("more_compose_tools")}
                        aria-expanded={more_tools_open}
                        disabled={in_preview}
                        onClick={() => {
                            setOpenTools(more_tools_open ? undefined : "more");
                        }}
                    >
                        <Icon name="plus" />
                    </button>
                    {more_tools_open && (
                        <>
                            {show_video_call_button(state.video_calls) && (
                                <button
                                    type="button"
                                    className="moi-compose-tool"
                                    aria-label={t("add_video_call")}
                                    title={t("add_video_call")}
                                    disabled={in_preview}
                                    onClick={() => {
                                        start_call(false);
                                    }}
                                >
                                    <Icon name="video" />
                                </button>
                            )}
                            {show_voice_call_button(state.video_calls) && (
                                <button
                                    type="button"
                                    className="moi-compose-tool"
                                    aria-label={t("add_voice_call")}
                                    title={t("add_voice_call")}
                                    disabled={in_preview}
                                    onClick={() => {
                                        start_call(true);
                                    }}
                                >
                                    <Icon name="phone" />
                                </button>
                            )}
                            <GlobalTimePicker
                                disabled={in_preview}
                                on_insert={insert_inline_text}
                            />
                            <SavedSnippets
                                disabled={in_preview}
                                compose_content={content}
                                on_insert={insert_inline_text}
                            />
                        </>
                    )}
                    <button
                        type="button"
                        className="moi-compose-tool"
                        aria-label={
                            in_preview
                                ? t("exit_preview_mode")
                                : t("preview_mode")
                        }
                        title={
                            in_preview
                                ? t("exit_preview_mode")
                                : t("preview_mode")
                        }
                        onClick={toggle_preview}
                    >
                        <Icon name={in_preview ? "edit" : "eye"} />
                    </button>
                    <button
                        type="button"
                        className="moi-compose-tool"
                        aria-label={t(
                            expanded ? "collapse_compose" : "expand_compose",
                        )}
                        title={t(
                            expanded ? "collapse_compose" : "expand_compose",
                        )}
                        aria-pressed={expanded}
                        onClick={() => {
                            setExpanded(!expanded);
                        }}
                    >
                        <Icon name={expanded ? "minimize" : "maximize"} />
                    </button>
                    {task_board !== undefined && (
                        <button
                            type="button"
                            className="moi-compose-tool moi-compose-assign"
                            aria-label={t("assign_task")}
                            title={t("assign_task")}
                            onClick={() => {
                                setCreatingTask(true);
                            }}
                        >
                            <Icon name="check" />
                            <span>{t("assign_task")}</span>
                        </button>
                    )}
                </div>
                <div className="moi-compose-row">
                    {suggestions.length > 0 && (
                        <Typeahead
                            id="moi-typeahead"
                            suggestions={suggestions}
                            selected={selected}
                            is_dm={target.type === "dm"}
                            onChoose={choose}
                        />
                    )}
                    {preview !== undefined && (
                        <div
                            ref={preview_ref}
                            className="moi-compose-preview"
                            tabIndex={-1}
                            aria-label={t("preview_mode")}
                            onKeyDown={(event) => {
                                if (event.key !== "Enter") {
                                    return;
                                }
                                // As in the old web app, the key that would
                                // send the message sends it; the other one
                                // goes back to editing.
                                event.preventDefault();
                                const modified = is_mac
                                    ? event.metaKey
                                    : event.ctrlKey;
                                if (state.enter_sends !== modified) {
                                    void send();
                                } else {
                                    hide_preview();
                                }
                            }}
                        >
                            {"html" in preview ? (
                                <div
                                    ref={preview_content_ref}
                                    className="rendered_markdown"
                                    data-sender={
                                        state.users.get(state.user_id)
                                            ?.full_name
                                    }
                                    onClick={(event) => {
                                        if (
                                            handle_content_click(
                                                event.nativeEvent,
                                                lightbox.open_media,
                                            )
                                        ) {
                                            event.stopPropagation();
                                        }
                                    }}
                                    dangerouslySetInnerHTML={{
                                        __html: postprocess_content(
                                            preview.html,
                                            state.media,
                                        ),
                                    }}
                                />
                            ) : (
                                <p className="moi-compose-preview-notice">
                                    {preview.notice}
                                </p>
                            )}
                        </div>
                    )}
                    <textarea
                        ref={textarea_ref}
                        className="moi-compose-input"
                        hidden={in_preview}
                        rows={1}
                        value={content}
                        maxLength={state.max_message_length}
                        placeholder={placeholder}
                        aria-label={placeholder}
                        aria-autocomplete="list"
                        aria-controls={
                            suggestions.length > 0 ? "moi-typeahead" : undefined
                        }
                        aria-activedescendant={
                            suggestions.length > 0
                                ? `moi-typeahead-${selected}`
                                : undefined
                        }
                        onChange={(event) => {
                            setContent(event.target.value);
                            update_completion(event.target);
                            typing.update(
                                state,
                                event.target.value.trim() === ""
                                    ? null
                                    : typing.compose_recipient(target, topic),
                            );
                        }}
                        onSelect={(event) => {
                            update_completion(event.currentTarget);
                        }}
                        onBlur={() => {
                            setCompletion(undefined);
                        }}
                        onPaste={(event) => {
                            const files = [...event.clipboardData.items]
                                .map((item) => item.getAsFile())
                                .filter((file) => file !== null);
                            if (files.length > 0) {
                                // Stops the browser from pasting the file's name.
                                event.preventDefault();
                                upload_files(files);
                            }
                        }}
                        onKeyDown={(event) => {
                            if (
                                suggestions.length > 0 &&
                                !event.nativeEvent.isComposing
                            ) {
                                if (
                                    event.key === "ArrowDown" ||
                                    event.key === "ArrowUp"
                                ) {
                                    event.preventDefault();
                                    const step =
                                        event.key === "ArrowDown" ? 1 : -1;
                                    setSelected(
                                        (selected + step + suggestions.length) %
                                            suggestions.length,
                                    );
                                    return;
                                }
                                if (
                                    event.key === "Enter" ||
                                    event.key === "Tab"
                                ) {
                                    event.preventDefault();
                                    choose(suggestions[selected]!);
                                    return;
                                }
                                if (event.key === "Escape") {
                                    event.preventDefault();
                                    setCompletion(undefined);
                                    return;
                                }
                            }
                            const modified = is_mac
                                ? event.metaKey
                                : event.ctrlKey;
                            const format_type = shortcut_format_type(event);
                            if (modified && format_type !== undefined) {
                                event.preventDefault();
                                apply_format(format_type);
                                return;
                            }
                            if (
                                modified &&
                                !event.shiftKey &&
                                (event.key === "[" || event.key === "]")
                            ) {
                                const textarea = event.currentTarget;
                                const change = indent_list(
                                    {
                                        text: textarea.value,
                                        start: textarea.selectionStart,
                                        end: textarea.selectionEnd,
                                    },
                                    event.key === "]",
                                );
                                if (change !== undefined) {
                                    event.preventDefault();
                                    apply_text_change(change);
                                }
                                return;
                            }
                            if (
                                event.key !== "Enter" ||
                                event.nativeEvent.isComposing
                            ) {
                                return;
                            }
                            // As in the old web app: with the "Enter sends"
                            // setting, Shift+Enter and Ctrl+Enter (Cmd+Enter)
                            // add a new line; otherwise Ctrl+Enter sends.
                            if (state.enter_sends && modified) {
                                event.preventDefault();
                                const textarea = event.currentTarget;
                                textarea.setRangeText(
                                    "\n",
                                    textarea.selectionStart,
                                    textarea.selectionEnd,
                                    "end",
                                );
                                setContent(textarea.value);
                            } else if (
                                state.enter_sends ? !event.shiftKey : modified
                            ) {
                                event.preventDefault();
                                void send();
                            }
                        }}
                    />
                    <div className="moi-send-group">
                        <button
                            className="moi-send"
                            type="submit"
                            disabled={!can_send}
                        >
                            <Icon name="send" size={17} />
                            {t("send")}
                        </button>
                        <SendMenu
                            can_schedule={can_send}
                            unscheduled_timestamp={unscheduled_timestamp}
                            on_schedule={(timestamp) => {
                                void schedule(timestamp);
                            }}
                        />
                    </div>
                </div>
            </form>
            {creating_task &&
                task_board !== undefined &&
                stream_id !== undefined && (
                    <CreateTaskDialog
                        boards={[task_board]}
                        on_close={() => {
                            setCreatingTask(false);
                        }}
                    />
                )}
        </>
    );
}
