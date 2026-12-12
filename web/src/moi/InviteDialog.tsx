import {useState} from "react";

import {Dialog} from "./Dialog.tsx";
import {api_error_message} from "./api.ts";
import {show_feedback} from "./feedback.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import type {InviteOptions, InviteRole} from "./invite.ts";
import {
    DEFAULT_EXPIRY_MINUTES,
    EXPIRY_CHOICES,
    create_invite_link,
    invitable_roles,
    invite_by_email,
} from "./invite.ts";
import {can_create_multiuse_invite, can_invite_users} from "./permissions.ts";

const role_labels = {
    100: "role_owner",
    200: "role_admin",
    300: "role_moderator",
    400: "role_member",
    600: "role_guest",
} as const satisfies Record<InviteRole, string>;

// The old web app's "Invite users to organization" dialog: by email,
// or with a link, offering only what the user's permissions allow.
export function InviteDialog({on_close}: {on_close: () => void}) {
    const state = useAppState();
    const can_email = can_invite_users(state);
    const can_link = can_create_multiuse_invite(state);
    const roles = invitable_roles(state);
    const [mode, setMode] = useState<"email" | "link">(
        can_email ? "email" : "link",
    );
    const [emails, setEmails] = useState("");
    const [role, setRole] = useState<InviteRole>(400);
    const [expiry, setExpiry] = useState(String(DEFAULT_EXPIRY_MINUTES));
    const [default_channels, setDefaultChannels] = useState(true);
    const [stream_ids, setStreamIds] = useState<number[]>([]);
    const [link, setLink] = useState<string>();
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string>();

    async function submit(): Promise<void> {
        setSending(true);
        setError(undefined);
        const options: InviteOptions = {
            invite_as: role,
            invite_expires_in_minutes:
                expiry === "null" ? "null" : Number(expiry),
            stream_ids: default_channels ? [] : stream_ids,
            include_realm_default_subscriptions: default_channels,
        };
        try {
            if (mode === "email") {
                await invite_by_email(emails, options);
                show_feedback({
                    title: t("invite_people"),
                    text: t("invite_sent"),
                });
                on_close();
            } else {
                setLink(await create_invite_link(options));
            }
        } catch (invite_error) {
            setError(api_error_message(invite_error) ?? t("invite_error"));
        }
        setSending(false);
    }

    return (
        <Dialog title={t("invite_people")} on_close={on_close}>
            <form
                className="moi-dialog-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    void submit();
                }}
            >
                {can_email && can_link && (
                    <div className="moi-topic-filters" role="group">
                        {(["email", "link"] as const).map((choice) => (
                            <button
                                key={choice}
                                type="button"
                                className="moi-filter"
                                aria-pressed={mode === choice}
                                onClick={() => {
                                    setMode(choice);
                                    setLink(undefined);
                                }}
                            >
                                {t(
                                    choice === "email"
                                        ? "invite_by_email"
                                        : "invite_by_link",
                                )}
                            </button>
                        ))}
                    </div>
                )}
                {mode === "email" && (
                    <label className="moi-dialog-field">
                        {t("invite_emails")}
                        <textarea
                            rows={3}
                            required
                            value={emails}
                            placeholder="ten@uway.asia, ten2@uway.asia"
                            onChange={(event) => {
                                setEmails(event.target.value);
                            }}
                        />
                    </label>
                )}
                <label className="moi-dialog-field">
                    {t("invite_as")}
                    <select
                        value={role}
                        onChange={(event) => {
                            const chosen = roles.find(
                                (value) => String(value) === event.target.value,
                            );
                            if (chosen !== undefined) {
                                setRole(chosen);
                            }
                        }}
                    >
                        {roles.map((value) => (
                            <option key={value} value={value}>
                                {t(role_labels[value])}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="moi-dialog-field">
                    {t("invite_expires")}
                    <select
                        value={expiry}
                        onChange={(event) => {
                            setExpiry(event.target.value);
                        }}
                    >
                        {EXPIRY_CHOICES.map((choice) => (
                            <option
                                key={choice.id}
                                value={String(choice.minutes)}
                            >
                                {t(choice.id)}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="moi-dialog-check">
                    <input
                        type="checkbox"
                        checked={default_channels}
                        onChange={(event) => {
                            setDefaultChannels(event.target.checked);
                        }}
                    />
                    {t("invite_default_channels")}
                </label>
                {!default_channels && (
                    <div className="moi-dialog-field">
                        {t("invite_channels")}
                        <div className="moi-invite-channels">
                            {state.subscriptions
                                .filter(
                                    (subscription) => !subscription.is_archived,
                                )
                                .map((subscription) => (
                                    <label
                                        key={subscription.stream_id}
                                        className="moi-dialog-check"
                                    >
                                        <input
                                            type="checkbox"
                                            checked={stream_ids.includes(
                                                subscription.stream_id,
                                            )}
                                            onChange={(event) => {
                                                setStreamIds((current) =>
                                                    event.target.checked
                                                        ? [
                                                              ...current,
                                                              subscription.stream_id,
                                                          ]
                                                        : current.filter(
                                                              (id) =>
                                                                  id !==
                                                                  subscription.stream_id,
                                                          ),
                                                );
                                            }}
                                        />
                                        # {subscription.name}
                                    </label>
                                ))}
                        </div>
                    </div>
                )}
                {link !== undefined && (
                    <div className="moi-dialog-field">
                        {t("invite_link")}
                        <input
                            readOnly
                            value={link}
                            onFocus={(event) => {
                                event.target.select();
                            }}
                        />
                    </div>
                )}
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
                        {t("close")}
                    </button>
                    <button
                        type="submit"
                        className="moi-widget-button"
                        disabled={sending}
                    >
                        {t(
                            mode === "email"
                                ? "invite_send"
                                : "invite_create_link",
                        )}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}
