import type {ReactNode} from "react";
import {useLayoutEffect, useRef} from "react";

import {Icon} from "./Icon.tsx";
import {t} from "./i18n.ts";

// A modal dialog, closed by its buttons, its "×" or Esc.
export function Dialog({
    title,
    children,
    on_close,
    own_head = false,
    className = "",
    close_outside = false,
}: {
    title: string;
    children: ReactNode;
    on_close: () => void;
    // The children draw the heading, with their own close button.
    own_head?: boolean;
    className?: string;
    // Whether a click outside the dialog closes it, as for a sheet.
    close_outside?: boolean;
}) {
    const dialog_ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        dialog_ref.current?.showModal();
    }, []);
    return (
        <dialog
            ref={dialog_ref}
            className={`moi-dialog ${className}`.trim()}
            aria-label={title}
            onClick={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                if (
                    close_outside &&
                    event.target === event.currentTarget &&
                    (event.clientY < box.top ||
                        event.clientY > box.bottom ||
                        event.clientX < box.left ||
                        event.clientX > box.right)
                ) {
                    on_close();
                }
            }}
            onCancel={(event) => {
                event.preventDefault();
                on_close();
            }}
        >
            {!own_head && (
                <div className="moi-dialog-head">
                    <h2 className="moi-dialog-title">{title}</h2>
                    <button
                        type="button"
                        className="moi-iconbtn"
                        aria-label={t("close")}
                        title={t("close")}
                        onClick={on_close}
                    >
                        <Icon name="x" size={18} />
                    </button>
                </div>
            )}
            {children}
        </dialog>
    );
}
