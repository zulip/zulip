import type {ReactNode, RefObject} from "react";
import {useCallback, useEffect, useRef, useState} from "react";

import {CreateTaskDialog, useOpenBoards} from "./CreateTaskDialog.tsx";
import {DeleteMessageDialog} from "./DeleteMessageDialog.tsx";
import {Dialog} from "./Dialog.tsx";
import {Emoji, EmojiPicker} from "./EmojiPicker.tsx";
import {ForwardDialog} from "./ForwardDialog.tsx";
import {Icon} from "./Icon.tsx";
import type {IconName} from "./Icon.tsx";
import {
    CopyLinkMenuItem,
    Menu,
    MenuMore,
    copy_link,
    useDismiss,
} from "./Menu.tsx";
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
import {popular_emoji} from "./reactions.ts";
import {route_hash} from "./route.ts";
import type {Message} from "./store.ts";
import * as store from "./store.ts";
import {
    message_text,
    source_description,
    title_from_text,
} from "./task_from_message.ts";

// How long a finger stays on a message before its actions open, and
// how far it may move meanwhile, as phones' own long presses.
const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP_PX = 10;

// Calls `on_long_press` when a finger is held on the message holding
// `inside`; the click that follows is swallowed.
function useLongPress(
    inside: RefObject<HTMLElement | null>,
    on_long_press: () => void,
): void {
    const callback = useRef(on_long_press);
    callback.current = on_long_press;
    useEffect(() => {
        const row = inside.current?.closest(".moi-row");
        if (!(row instanceof HTMLElement)) {
            return undefined;
        }
        let timer: number | undefined;
        let start: {x: number; y: number} | undefined;
        let pressed = false;
        function cancel(): void {
            window.clearTimeout(timer);
            timer = undefined;
            start = undefined;
        }
        function on_down(event: PointerEvent): void {
            if (event.pointerType !== "touch") {
                return;
            }
            pressed = false;
            start = {x: event.clientX, y: event.clientY};
            timer = window.setTimeout(() => {
                timer = undefined;
                pressed = true;
                callback.current();
            }, LONG_PRESS_MS);
        }
        function on_move(event: PointerEvent): void {
            if (
                start !== undefined &&
                Math.hypot(event.clientX - start.x, event.clientY - start.y) >
                    LONG_PRESS_SLOP_PX
            ) {
                cancel();
            }
        }
        function on_click(event: MouseEvent): void {
            if (pressed) {
                pressed = false;
                event.preventDefault();
                event.stopPropagation();
            }
        }
        function on_context_menu(event: MouseEvent): void {
            // Android opens its own menu on a long press.
            if (start !== undefined || pressed) {
                event.preventDefault();
            }
        }
        row.addEventListener("pointerdown", on_down);
        row.addEventListener("pointermove", on_move);
        row.addEventListener("pointerup", cancel);
        row.addEventListener("pointercancel", cancel);
        row.addEventListener("click", on_click, {capture: true});
        row.addEventListener("contextmenu", on_context_menu);
        return () => {
            cancel();
            row.removeEventListener("pointerdown", on_down);
            row.removeEventListener("pointermove", on_move);
            row.removeEventListener("pointerup", cancel);
            row.removeEventListener("pointercancel", cancel);
            row.removeEventListener("click", on_click, {capture: true});
            row.removeEventListener("contextmenu", on_context_menu);
        };
    }, [inside]);
}

function SheetItem({
    icon,
    label,
    className = "",
    on_click,
}: {
    icon: IconName;
    label: string;
    className?: string;
    on_click: () => void;
}) {
    return (
        <button
            type="button"
            className={`moi-sheet-item ${className}`.trim()}
            onClick={on_click}
        >
            <Icon name={icon} size={20} />
            {label}
        </button>
    );
}

// The buttons shown over a message while the pointer is on it, as in
// the mockup; on touch screens, holding a finger on the message opens
// them from the bottom, as in the phone design.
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
    // The emoji picker opened from the sheet, which shows outside the
    // bar, hidden on touch screens.
    const [sheet_picker_anchor, setSheetPickerAnchor] = useState<DOMRect>();
    const sheet_picker_ref = useRef<HTMLDivElement>(null);
    const close_sheet_picker = useCallback(() => {
        setSheetPickerAnchor(undefined);
    }, []);
    useDismiss(
        sheet_picker_anchor !== undefined,
        sheet_picker_ref,
        close_sheet_picker,
    );
    const bar_ref = useRef<HTMLDivElement>(null);
    const [sheet_open, setSheetOpen] = useState(false);
    useLongPress(bar_ref, () => {
        setSheetOpen(true);
    });

    function toggle_star(): void {
        void store.update_message_flag(
            [message.id],
            "starred",
            starred ? "remove" : "add",
        );
    }

    function toggle_collapsed(): void {
        void store.update_message_flag(
            [message.id],
            "collapsed",
            collapsed ? "remove" : "add",
        );
    }

    // Closes the sheet before doing what its item does.
    const from_sheet = (action: () => void) => () => {
        setSheetOpen(false);
        action();
    };
    const sheet_items: ReactNode[] = [
        <SheetItem
            key="quote"
            icon="reply"
            label={t("quote_message")}
            on_click={from_sheet(() => {
                void quote();
            })}
        />,
    ];
    if (task_boards !== undefined && task_boards.length > 0) {
        sheet_items.push(
            <SheetItem
                key="task"
                icon="check"
                label={t("create_task_from_message")}
                className="brand"
                on_click={from_sheet(() => {
                    setCreatingTask(true);
                })}
            />,
        );
    }
    if (can_edit) {
        sheet_items.push(
            <SheetItem
                key="edit"
                icon="edit"
                label={t("edit_message")}
                on_click={from_sheet(() => {
                    on_edit(false);
                })}
            />,
        );
    }
    if (movable) {
        sheet_items.push(
            <SheetItem
                key="move"
                icon="move"
                label={t("move_messages")}
                on_click={from_sheet(() => {
                    setMoving(true);
                })}
            />,
        );
    }
    if (deletable) {
        sheet_items.push(
            <SheetItem
                key="delete"
                icon="trash"
                label={t("delete_message")}
                className="danger"
                on_click={from_sheet(() => {
                    setConfirmDelete(true);
                })}
            />,
        );
    }
    // The rest of the "⋯" menu, which the phone design leaves out.
    const more_sheet_items: ReactNode[] = [
        <SheetItem
            key="star"
            icon="star"
            label={t(starred ? "unstar_message" : "star_message")}
            on_click={from_sheet(toggle_star)}
        />,
        <SheetItem
            key="unread"
            icon="mail"
            label={t("mark_unread_from_here")}
            on_click={from_sheet(on_mark_unread)}
        />,
    ];
    if (collapsed) {
        more_sheet_items.push(
            <SheetItem
                key="expand"
                icon="eye"
                label={t("expand_message")}
                on_click={from_sheet(toggle_collapsed)}
            />,
        );
    }
    if (on_hide !== undefined) {
        more_sheet_items.push(
            <SheetItem
                key="hide"
                icon="eye-off"
                label={t("hide_muted_message")}
                on_click={from_sheet(on_hide)}
            />,
        );
    }
    more_sheet_items.push(
        <SheetItem
            key="remind"
            icon="bell"
            label={t("remind_me")}
            on_click={from_sheet(() => {
                setReminding(true);
            })}
        />,
        <SheetItem
            key="link"
            icon="link"
            label={t("copy_message_link")}
            on_click={from_sheet(() => {
                void copy_link(message_url(state, message));
            })}
        />,
        <SheetItem
            key="forward"
            icon="forward"
            label={t("forward_message")}
            on_click={from_sheet(() => {
                setForwarding(true);
            })}
        />,
    );
    if (state.enable_read_receipts) {
        more_sheet_items.push(
            <SheetItem
                key="receipts"
                icon="checks"
                label={t("view_read_receipts")}
                on_click={from_sheet(() => {
                    setShowingReceipts(true);
                })}
            />,
        );
    }
    if (!can_edit) {
        more_sheet_items.push(
            <SheetItem
                key="original"
                icon="code"
                label={t("view_original")}
                on_click={from_sheet(() => {
                    on_edit(true);
                })}
            />,
        );
    }
    if (state.moderation_request_channel_id !== -1) {
        more_sheet_items.push(
            <SheetItem
                key="report"
                icon="flag"
                label={t("report_message")}
                on_click={from_sheet(() => {
                    setReporting(true);
                })}
            />,
        );
    }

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
                ref={bar_ref}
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
                            setReminding(true);
                        }}
                    >
                        <Icon name="bell" />
                        <span className="moi-srow-name">{t("remind_me")}</span>
                    </button>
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
                    <MenuMore>
                        {collapsed && (
                            <button
                                className="moi-srow moi-menu-item"
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                    void store.update_message_flag(
                                        [message.id],
                                        "collapsed",
                                        "remove",
                                    );
                                }}
                            >
                                <Icon name="eye" />
                                <span className="moi-srow-name">
                                    {t("expand_message")}
                                </span>
                            </button>
                        )}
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
                        <CopyLinkMenuItem
                            label={t("copy_message_link")}
                            url={message_url(state, message)}
                        />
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
                                {can_edit
                                    ? t("edit_message")
                                    : t("view_original")}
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
                    </MenuMore>
                </Menu>
            </div>
            {/* Outside the bar, which hides when the pointer leaves. */}
            {sheet_picker_anchor !== undefined && (
                <div ref={sheet_picker_ref}>
                    <EmojiPicker
                        anchor={sheet_picker_anchor}
                        on_choose={(emoji) => {
                            setSheetPickerAnchor(undefined);
                            void toggle_or_report(state, message, emoji);
                        }}
                    />
                </div>
            )}
            {sheet_open && (
                <Dialog
                    title={t("message_actions")}
                    own_head
                    className="moi-sheet"
                    close_outside
                    on_close={() => {
                        setSheetOpen(false);
                    }}
                >
                    <span className="moi-sheet-handle" />
                    <div className="moi-sheet-emoji">
                        {popular_emoji()
                            .slice(0, 5)
                            .map((emoji) => (
                                <button
                                    key={emoji.emoji_code}
                                    type="button"
                                    aria-label={`:${emoji.emoji_name}:`}
                                    onClick={from_sheet(() => {
                                        void toggle_or_report(
                                            state,
                                            message,
                                            emoji,
                                        );
                                    })}
                                >
                                    <Emoji emoji={emoji} />
                                </button>
                            ))}
                        <button
                            type="button"
                            aria-label={t("add_reaction")}
                            onClick={(event) => {
                                const anchor =
                                    event.currentTarget.getBoundingClientRect();
                                setSheetOpen(false);
                                setSheetPickerAnchor(anchor);
                            }}
                        >
                            <Icon name="plus" size={20} />
                        </button>
                    </div>
                    <div className="moi-sheet-group">{sheet_items}</div>
                    <div className="moi-sheet-group">{more_sheet_items}</div>
                </Dialog>
            )}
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
