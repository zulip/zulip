import {useState} from "react";

import {Dialog} from "./Dialog.tsx";
import {api_error_message, api_post} from "./api.ts";
import {useAppState} from "./hooks.ts";
import {is_message_key, t} from "./i18n.ts";

const MAX_DESCRIPTION_LENGTH = 1000;

// The server's names follow the language of the request, which isn't
// the user's for API requests, so known types use our own.
function report_type_name(type: {key: string; name: string}): string {
    const key = `report_type_${type.key}`;
    return is_message_key(key) ? t(key) : type.name;
}

// Reports a message to the organization's moderation requests
// channel, as the old web app's message report modal does.
export function ReportMessageDialog({
    message_id,
    on_close,
}: {
    message_id: number;
    on_close: () => void;
}) {
    const state = useAppState();
    const [report_type, setReportType] = useState("spam");
    const [description, setDescription] = useState("");
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string>();

    async function report(): Promise<void> {
        if (report_type === "other" && description.trim() === "") {
            setError(t("report_description_required"));
            return;
        }
        setSending(true);
        setError(undefined);
        try {
            await api_post(`messages/${message_id}/report`, {
                report_type,
                description: description.trim(),
            });
            on_close();
        } catch (report_error) {
            setError(api_error_message(report_error) ?? t("report_error"));
            setSending(false);
        }
    }

    return (
        <Dialog title={t("report_message_title")} on_close={on_close}>
            <form
                className="moi-dialog-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    void report();
                }}
            >
                <p className="moi-dialog-text">{t("report_message_text")}</p>
                <label className="moi-dialog-field">
                    {t("report_type")}
                    <select
                        value={report_type}
                        onChange={(event) => {
                            setReportType(event.target.value);
                        }}
                    >
                        {state.report_message_types.map((type) => (
                            <option key={type.key} value={type.key}>
                                {report_type_name(type)}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="moi-dialog-field">
                    {t("report_description")}
                    <textarea
                        rows={4}
                        value={description}
                        maxLength={MAX_DESCRIPTION_LENGTH}
                        onChange={(event) => {
                            setDescription(event.target.value);
                        }}
                    />
                </label>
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
                        type="submit"
                        className="moi-widget-button"
                        disabled={sending}
                    >
                        {t("report_submit")}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}
