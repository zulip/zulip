import {useState} from "react";

import {CreateTaskDialog, useOpenBoards} from "./CreateTaskDialog.tsx";
import {api_error_message, api_post} from "./api.ts";
import {confirmation_replies} from "./assistant.ts";
import {show_feedback} from "./feedback.ts";
import {t} from "./i18n.ts";
import type {Message} from "./store.ts";

// The bot's commands, from nosa_agent/src/nosa_agent/commands.py.
const MY_TASKS_COMMAND = "việc của tôi";
const HELP_COMMAND = "trợ giúp";

// Buttons above the compose box of the chat with Trợ lý, as in the
// phone design: they send the bot exactly the words they show, the
// same as typing them, and answer its confirmation questions. The bot
// assigns tasks only in channels, so "giao việc…" opens the new task
// dialog instead, as the "+" menu's "Giao việc mới" does.
export function AssistantShortcuts({
    assistant_id,
    latest,
}: {
    assistant_id: number;
    latest: Message | undefined;
}) {
    const [sending, setSending] = useState(false);
    const [creating_task, setCreatingTask] = useState(false);
    const boards = useOpenBoards();
    const replies = confirmation_replies(latest, assistant_id);

    async function send(content: string): Promise<void> {
        setSending(true);
        try {
            await api_post("messages", {
                type: "direct",
                to: [assistant_id],
                content,
            });
        } catch (error) {
            show_feedback({
                title: t("send_error"),
                text: api_error_message(error) ?? "",
            });
        } finally {
            setSending(false);
        }
    }

    function command_button(command: string) {
        return (
            <button
                key={command}
                type="button"
                className="moi-filter"
                disabled={sending}
                onClick={() => {
                    void send(command);
                }}
            >
                {command}
            </button>
        );
    }

    if (replies.length > 0) {
        return (
            <div className="moi-assistant-shortcuts" role="group">
                {replies.map((reply, index) => (
                    <button
                        key={reply}
                        type="button"
                        className={
                            index === 0 ? "moi-filter primary" : "moi-filter"
                        }
                        disabled={sending}
                        onClick={() => {
                            void send(reply);
                        }}
                    >
                        {reply}
                    </button>
                ))}
            </div>
        );
    }
    return (
        <div className="moi-assistant-shortcuts" role="group">
            {command_button(MY_TASKS_COMMAND)}
            {boards !== undefined && boards.length > 0 && (
                <button
                    type="button"
                    className="moi-filter"
                    onClick={() => {
                        setCreatingTask(true);
                    }}
                >
                    {t("assign_task_short")}
                </button>
            )}
            {command_button(HELP_COMMAND)}
            {creating_task && boards !== undefined && (
                <CreateTaskDialog
                    boards={boards}
                    on_close={() => {
                        setCreatingTask(false);
                    }}
                />
            )}
        </div>
    );
}
