import {useCallback, useRef, useState} from "react";

import {CreateTaskDialog, useOpenBoards} from "./CreateTaskDialog.tsx";
import {DeleteMessageDialog} from "./DeleteMessageDialog.tsx";
import {EmojiPicker} from "./EmojiPicker.tsx";
import {ForwardDialog} from "./ForwardDialog.tsx";
import {Icon} from "./Icon.tsx";
import {CopyLinkMenuItem, Menu, useDismiss} from "./Menu.tsx";
import type {PropagateMode} from "./MoveMessageDialog.tsx";
import {MoveMessageDialog} from "./MoveMessageDialog.tsx";
import {toggle_or_report} from "./Reactions.tsx";
import {ReadReceiptsDialog} from "./ReadReceiptsDialog.tsx";
import {RemindDialog} from "./RemindDialog.tsx";
import {ReportMessageDialog} from "./ReportMessageDialog.tsx";
import {insert_into_compose} from "./compose_actions.ts";
import {conversation_route} from "./conversation.ts";
import {show_feedback} from "./feedback.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {
    can_delete,
    can_edit_content,
    can_move_to_channel,
    can_move_to_topic,
} from "./permissions.ts";
import {fetch_raw_content, message_url, quote_markdown} from "./quote.ts";
import {route_hash} from "./route.ts";
import type {Message} from "./store.ts";
import * as store from "./store.ts";
import {
    message_text,
    source_description,
    title_from_text,
} from "./task_from_message.ts";

// The buttons shown over a message while the pointer is on it, as in
// the mockup.
export function MessageActions({
    message,
    move_mode,
    on_edit,
    on_mark_unread,
    on_hide,
}: {
    message: Message;
    // Which messages the move dialog offers to move at first.
    move_mode: PropagateMode;
    // Opens the message's Markdown, read only when the user can't edit it.
    on_edit: (read_only: boolean) => void;
    on_mark_unread: () => void;
    // Hides a revealed message from a muted user again.
    on_hide?: (() => void) | undefined;
}) {
    const state = useAppState();
    const [confirm_delete, setConfirmDelete] = useState(false);
    const can_edit = can_edit_content(state, message);
    const deletable = can_delete(state, message);
    const starred = state.starred.has(message.id);
    const collapsed = message.flags?.includes("collapsed") ?? false;
    const movable =
        can_move_to_topic(state, message) ||
        can_move_to_channel(state, message);
    const [moving, setMoving] = useState(false);
    const [showing_receipts, setShowingReceipts] = useState(false);
    const [reporting, setReporting] = useState(false);
    const [forwarding, setForwarding] = useState(false);
    const [reminding, setReminding] = useState(false);
    const [creating_task, setCreatingTask] = useState(false);
    const open_boards = useOpenBoards();
    // A channel's message goes on that channel's board; a direct
    // message, on any board the user picks.
    const task_boards = open_boards?.filter(
        (board) =>
            message.stream_id === undefined ||
            board.stream_id === message.stream_id,
    );
    // The reaction button's position while the emoji picker is open.
    const [picker_anchor, setPickerAnchor] = useState<DOMRect>();
    const picking = picker_anchor !== undefined;
    const picker_ref = useRef<HTMLDivElement>(null);
    const close_picker = useCallback(() => {
        setPickerAnchor(undefined);
    }, []);
    useDismiss(picking, picker_ref, close_picker);

    async function quote(): Promise<void> {
        let raw_content;
        try {
            raw_content = await fetch_raw_content(message.id);
        } catch {
            show_feedback({title: t("quote_error"), text: ""});
            return;
        }
        const conversation = store.message_conversation(message, state.user_id);
        if (
            !insert_into_compose(
                conversation,
                quote_markdown(state, message, raw_content),
            )
        ) {
            window.location.hash = route_hash(conversation_route(conversation));
        }
    }

    return (
        <>
            <div
                className="moi-quick"
                role="toolbar"
                aria-label={t("message_actions")}
                onClick={(event) => {
                    // The bar stays shown while it has the focus, so it
                    // gives it up once a menu item is chosen, rather than
                    // covering the message.
                    if (
                        event.target instanceof Element &&
                        event.target.closest(".moi-menu-item") !== null &&
                        document.activeElement instanceof HTMLElement
                    ) {
                        document.activeElement.blur();
                    }
                }}
            >
                <div className="moi-menu" ref={picker_ref}>
                    <button
                        type="button"
                        className="moi-iconbtn"
                        aria-label={t("add_reaction")}
                        title={t("add_reaction")}
                        aria-expanded={picking}
                        onClick={(event) => {
                            setPickerAnchor(
                                picking
                                    ? undefined
                                    : event.currentTarget.getBoundingClientRect(),
                            );
                        }}
                    >
                        <Icon name="smile" size={17} />
                    </button>
                    {picker_anchor !== undefined && (
                        <EmojiPicker
                            anchor={picker_anchor}
                            on_choose={(emoji) => {
                                setPickerAnchor(undefined);
                                void toggle_or_report(state, message, emoji);
                            }}
                        />
                    )}
                </div>
                <button
                    type="button"
                    className="moi-iconbtn"
                    aria-label={t("quote_message")}
                    title={t("quote_message")}
                    onClick={() => {
                        void quote();
                    }}
                >
                    <Icon name="reply" size={17} />
                </button>
                {task_boards !== undefined && task_boards.length > 0 && (
                    <button
                        type="button"
                        className="moi-iconbtn"
                        aria-label={t("create_task_from_message")}
                        title={t("create_task_from_message")}
                        onClick={() => {
                            setCreatingTask(true);
                        }}
                    >
                        <Icon name="check" size={17} />
                    </button>
                )}
                {can_edit && (
                    <button
                        type="button"
                        className="moi-iconbtn"
                        aria-label={t("edit_message")}
                        title={t("edit_message")}
                        onClick={() => {
                            on_edit(false);
                        }}
                    >
                        <Icon name="edit" size={17} />
                    </button>
                )}
                <button
                    type="button"
                    className={
                        starred ? "moi-iconbtn moi-star-on" : "moi-iconbtn"
                    }
                    aria-label={t(starred ? "unstar_message" : "star_message")}
                    title={t(starred ? "unstar_message" : "star_message")}
                    aria-pressed={starred}
                    onClick={() => {
                        void store.update_message_flag(
                            [message.id],
                            "starred",
                            starred ? "remove" : "add",
                        );
                    }}
                >
                    <Icon name="star" size={17} />
                </button>
                <Menu label={t("more_actions")}>
                    <button
                        className="moi-srow moi-menu-item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            void store.update_message_flag(
                                [message.id],
                                "starred",
                                starred ? "remove" : "add",
                            );
                        }}
                    >
                        <Icon name="star" />
                        <span className="moi-srow-name">
                            {t(starred ? "unstar_message" : "star_message")}
                        </span>
                    </button>
                    <button
                        className="moi-srow moi-menu-item"
                        type="button"
                        role="menuitem"
                        onClick={on_mark_unread}
                    >
                        <Icon name="mail" />
                        <span className="moi-srow-name">
                            {t("mark_unread_from_here")}
                        </span>
                    </button>
                    <button
                        className="moi-srow moi-menu-item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            void store.update_message_flag(
                                [message.id],
                                "collapsed",
                                collapsed ? "remove" : "add",
                            );
                        }}
                    >
                        <Icon name={collapsed ? "eye" : "chevron"} />
                        <span className="moi-srow-name">
                            {t(
                                collapsed
                                    ? "expand_message"
                                    : "collapse_message",
                            )}
                        </span>
                    </button>
                    {on_hide !== undefined && (
                        <button
                            className="moi-srow moi-menu-item"
                            type="button"
                            role="menuitem"
                            onClick={on_hide}
                        >
                            <Icon name="eye-off" />
                            <span className="moi-srow-name">
                                {t("hide_muted_message")}
                            </span>
                        </button>
                    )}
                    <button
                        className="moi-srow moi-menu-item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            setReminding(true);
                        }}
                    >
                        <Icon name="bell" />
                        <span className="moi-srow-name">{t("remind_me")}</span>
                    </button>
                    <CopyLinkMenuItem
                        label={t("copy_message_link")}
                        url={message_url(state, message)}
                    />
                    <button
                        className="moi-srow moi-menu-item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            setForwarding(true);
                        }}
                    >
                        <Icon name="forward" />
                        <span className="moi-srow-name">
                            {t("forward_message")}
                        </span>
                    </button>
                    {state.enable_read_receipts && (
                        <button
                            className="moi-srow moi-menu-item"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                setShowingReceipts(true);
                            }}
                        >
                            <Icon name="checks" />
                            <span className="moi-srow-name">
                                {t("view_read_receipts")}
                            </span>
                        </button>
                    )}
                    <hr className="moi-popover-separator" />
                    <button
                        className="moi-srow moi-menu-item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            on_edit(!can_edit);
                        }}
                    >
                        <Icon name={can_edit ? "edit" : "code"} />
                        <span className="moi-srow-name">
                            {can_edit ? t("edit_message") : t("view_original")}
                        </span>
                    </button>
                    {movable && (
                        <button
                            className="moi-srow moi-menu-item"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                setMoving(true);
                            }}
                        >
                            <Icon name="move" />
                            <span className="moi-srow-name">
                                {t("move_messages")}
                            </span>
                        </button>
                    )}
                    {deletable && (
                        <button
                            className="moi-srow moi-menu-item"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                setConfirmDelete(true);
                            }}
                        >
                            <Icon name="trash" />
                            <span className="moi-srow-name">
                                {t("delete_message")}
                            </span>
                        </button>
                    )}
                    {state.moderation_request_channel_id !== -1 && (
                        <button
                            className="moi-srow moi-menu-item"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                setReporting(true);
                            }}
                        >
                            <Icon name="flag" />
                            <span className="moi-srow-name">
                                {t("report_message")}
                            </span>
                        </button>
                    )}
                </Menu>
            </div>
            {/* Outside the bar, which hides when the pointer leaves. */}
            {creating_task && task_boards !== undefined && (
                <CreateTaskDialog
                    boards={task_boards}
                    initial_title={title_from_text(
                        message_text(message.content),
                    )}
                    description={source_description(
                        message.sender_full_name,
                        message_url(state, message),
                    )}
                    on_close={() => {
                        setCreatingTask(false);
                    }}
                />
            )}
            {forwarding && (
                <ForwardDialog
                    message={message}
                    on_close={() => {
                        setForwarding(false);
                    }}
                />
            )}
            {reminding && (
                <RemindDialog
                    message_id={message.id}
                    on_close={() => {
                        setReminding(false);
                    }}
                />
            )}
            {reporting && (
                <ReportMessageDialog
                    message_id={message.id}
                    on_close={() => {
                        setReporting(false);
                    }}
                />
            )}
            {showing_receipts && (
                <ReadReceiptsDialog
                    message={message}
                    on_close={() => {
                        setShowingReceipts(false);
                    }}
                />
            )}
            {moving && (
                <MoveMessageDialog
                    message={message}
                    default_mode={move_mode}
                    on_close={() => {
                        setMoving(false);
                    }}
                />
            )}
            {confirm_delete && (
                <DeleteMessageDialog
                    message_id={message.id}
                    on_close={() => {
                        setConfirmDelete(false);
                    }}
                />
            )}
        </>
    );
}
