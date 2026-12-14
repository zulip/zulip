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
}: {
    title: string;
    children: ReactNode;
    on_close: () => void;
    // The children draw the heading, with their own close button.
    own_head?: boolean;
}) {
    const dialog_ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        dialog_ref.current?.showModal();
    }, []);
    return (
        <dialog
            ref={dialog_ref}
            className="moi-dialog"
            aria-label={title}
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
