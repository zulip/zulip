import {ChatHeader} from "./ChatHeader.tsx";
import {Icon} from "./Icon.tsx";
import {format_full_date_time} from "./format.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {delete_reminder} from "./reminders.ts";

// The old web app's "Reminders" view: the reminders in the order they
// will be sent.
export function Reminders() {
    const state = useAppState();
    const reminders = state.reminders
        .values()
        .toArray()
        .toSorted(
            (a, b) =>
                a.scheduled_delivery_timestamp - b.scheduled_delivery_timestamp,
        );

    return (
        <section className="moi-panel">
            <ChatHeader title={t("reminders")} />
            <div className="moi-stream moi-scheduled-list">
                {reminders.length === 0 && (
                    <div className="moi-empty">{t("reminders_empty")}</div>
                )}
                {reminders.map((reminder) => (
                    <div key={reminder.reminder_id} className="moi-scheduled">
                        <div className="moi-scheduled-head">
                            <span className="moi-scheduled-time">
                                {t("scheduled_for", {
                                    time: format_full_date_time(
                                        reminder.scheduled_delivery_timestamp,
                                    ),
                                })}
                            </span>
                            <button
                                type="button"
                                className="moi-iconbtn moi-scheduled-delete"
                                aria-label={t("delete")}
                                title={t("delete")}
                                onClick={() => {
                                    void delete_reminder(reminder.reminder_id);
                                }}
                            >
                                <Icon name="trash" size={18} />
                            </button>
                        </div>
                        {reminder.failed && (
                            <div className="moi-scheduled-failed">
                                {t("reminder_failed")}
                            </div>
                        )}
                        <div
                            className="moi-bubble rendered_markdown"
                            dangerouslySetInnerHTML={{
                                __html: reminder.rendered_content,
                            }}
                        />
                    </div>
                ))}
            </div>
        </section>
    );
}
