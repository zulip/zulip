import type {ReactNode, RefObject} from "react";
import {useEffect, useLayoutEffect, useRef, useState} from "react";

import {Icon} from "./Icon.tsx";
import type {IconName} from "./Icon.tsx";
import {show_feedback} from "./feedback.ts";
import {t} from "./i18n.ts";

// Calls `close` when the user clicks outside `ref`'s element or
// presses Esc while `open`.
export function useDismiss(
    open: boolean,
    ref: RefObject<HTMLElement | null>,
    close: () => void,
): void {
    useEffect(() => {
        if (!open) {
            return undefined;
        }
        function close_on_outside(event: MouseEvent): void {
            if (
                !(event.target instanceof Node) ||
                !ref.current?.contains(event.target)
            ) {
                close();
            }
        }
        function close_on_escape(event: KeyboardEvent): void {
            if (event.key === "Escape") {
                close();
            }
        }
        document.addEventListener("mousedown", close_on_outside);
        document.addEventListener("keydown", close_on_escape);
        return () => {
            document.removeEventListener("mousedown", close_on_outside);
            document.removeEventListener("keydown", close_on_escape);
        };
    }, [open, ref, close]);
}

// A "⋮" button that opens a menu below it, closed by clicking outside
// it, by Esc, or by choosing an item.
export function Menu({
    label,
    className,
    icon = "more",
    children,
}: {
    label: string;
    className?: string;
    icon?: IconName;
    children: ReactNode;
}) {
    const [open, setOpen] = useState(false);
    const [up, setUp] = useState(false);
    const [start, setStart] = useState(false);
    const menu_ref = useRef<HTMLDivElement>(null);
    const popover_ref = useRef<HTMLDivElement>(null);

    useDismiss(open, menu_ref, () => {
        setOpen(false);
    });

    // Opens above its button when the area that scrolls it, such as
    // the message list, would clip it below, and to the button's right
    // when that area would clip it on the left.
    useLayoutEffect(() => {
        const popover = popover_ref.current;
        const button = menu_ref.current?.firstElementChild;
        if (
            !open ||
            popover === null ||
            button === null ||
            button === undefined
        ) {
            setUp(false);
            setStart(false);
            return;
        }
        let top = 0;
        let bottom = window.innerHeight;
        let left = 0;
        let right = window.innerWidth;
        for (
            let parent = popover.parentElement;
            parent !== null;
            parent = parent.parentElement
        ) {
            const style = getComputedStyle(parent);
            if (style.overflowY !== "visible") {
                const rect = parent.getBoundingClientRect();
                top = Math.max(top, rect.top);
                bottom = Math.min(bottom, rect.bottom);
            }
            if (style.overflowX !== "visible") {
                const rect = parent.getBoundingClientRect();
                left = Math.max(left, rect.left);
                right = Math.min(right, rect.right);
            }
        }
        const button_rect = button.getBoundingClientRect();
        const height = popover.offsetHeight;
        setUp(
            button_rect.bottom + height > bottom &&
                button_rect.top - height >= top,
        );
        const width = popover.offsetWidth;
        setStart(
            button_rect.right - width < left &&
                button_rect.left + width <= right,
        );
    }, [open]);

    return (
        <div
            className={`moi-menu${className === undefined ? "" : ` ${className}`}`}
            ref={menu_ref}
        >
            <button
                className="moi-iconbtn"
                type="button"
                aria-label={label}
                title={label}
                aria-expanded={open}
                onClick={() => {
                    setOpen(!open);
                }}
            >
                <Icon name={icon} size={18} />
            </button>
            {open && (
                <div
                    className={`moi-popover${up ? " moi-popover-up" : ""}${
                        start ? " moi-popover-start" : ""
                    }`}
                    ref={popover_ref}
                    role="menu"
                    onClick={() => {
                        setOpen(false);
                    }}
                >
                    {children}
                </div>
            )}
        </div>
    );
}

// A menu's less common items, behind a "Show more" item, with a "Show
// less" item after them to hide them again.
export function MenuMore({children}: {children: ReactNode}) {
    const [shown, setShown] = useState(false);
    const more_ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (shown) {
            more_ref.current?.lastElementChild?.scrollIntoView({
                block: "nearest",
            });
        }
    }, [shown]);

    if (shown) {
        return (
            <div ref={more_ref}>
                {children}
                <button
                    className="moi-srow moi-menu-item moi-menu-less"
                    type="button"
                    role="menuitem"
                    aria-expanded
                    onClick={(event) => {
                        event.stopPropagation();
                        setShown(false);
                    }}
                >
                    <Icon name="chevron" />
                    <span className="moi-srow-name">{t("show_less")}</span>
                </button>
            </div>
        );
    }
    return (
        <button
            className="moi-srow moi-menu-item"
            type="button"
            role="menuitem"
            aria-expanded={false}
            onClick={(event) => {
                event.stopPropagation();
                setShown(true);
            }}
        >
            <Icon name="more" />
            <span className="moi-srow-name">{t("show_more")}</span>
        </button>
    );
}

// Copies a link to a message or conversation, saying whether it
// worked, as the old web app's "Copy link" items do.
export async function copy_link(url: string): Promise<void> {
    try {
        await navigator.clipboard.writeText(url);
        show_feedback({title: t("link_copied"), text: url});
    } catch {
        show_feedback({title: t("copy_link_error"), text: url});
    }
}

export function CopyLinkMenuItem({label, url}: {label: string; url: string}) {
    return (
        <button
            className="moi-srow moi-menu-item"
            type="button"
            role="menuitem"
            onClick={() => {
                void copy_link(url);
            }}
        >
            <Icon name="link" />
            <span className="moi-srow-name">{label}</span>
        </button>
    );
}
