import {useState} from "react";

import {Dialog} from "./Dialog.tsx";
import {api_delete, api_error_message} from "./api.ts";
import {t} from "./i18n.ts";

// Asks before deleting a message, as the old web app does.
export function DeleteMessageDialog({
    message_id,
    on_close,
}: {
    message_id: number;
    on_close: () => void;
}) {
    const [deleting, setDeleting] = useState(false);
    const [error, setError] = useState<string>();

    async function delete_message(): Promise<void> {
        setDeleting(true);
        setError(undefined);
        try {
            await api_delete(`messages/${message_id}`);
            on_close();
        } catch (delete_error) {
            setError(
                api_error_message(delete_error) ?? t("delete_message_error"),
            );
            setDeleting(false);
        }
    }

    return (
        <Dialog title={t("delete_message_title")} on_close={on_close}>
            <p className="moi-dialog-text">{t("delete_message_text")}</p>
            {error !== undefined && (
                <p className="moi-dialog-error" role="alert">
                    {error}
                </p>
            )}
            <div className="moi-dialog-buttons">
                <button
                    type="button"
                    className="moi-compose-notice-button"
                    onClick={on_close}
                >
                    {t("cancel")}
                </button>
                <button
                    type="button"
                    className="moi-compose-notice-button danger"
                    disabled={deleting}
                    onClick={() => {
                        void delete_message();
                    }}
                >
                    {t("delete")}
                </button>
            </div>
        </Dialog>
    );
}
