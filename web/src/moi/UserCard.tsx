import type {ReactNode} from "react";
import {useEffect, useState} from "react";
import * as z from "zod/mini";

import {Avatar} from "./Avatar.tsx";
import {Dialog} from "./Dialog.tsx";
import {Emoji} from "./EmojiPicker.tsx";
import {api_delete, api_error_message, api_get, api_post} from "./api.ts";
import {format_full_date_time} from "./format.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {route_hash} from "./route.ts";
import * as store from "./store.ts";
import {close_user_card} from "./user_card.ts";
import {status_emoji, status_text} from "./user_status.ts";

// Types of custom profile fields in the API.
const FIELD_CHOICE = 3;
const FIELD_URL = 5;
const FIELD_USER = 6;

const field_schema = z.object({
    id: z.number(),
    name: z.string(),
    type: z.number(),
    field_data: z.string(),
    order: z.number(),
});

const profile_schema = z.object({
    user: z.object({
        timezone: z.optional(z.string()),
        date_joined: z.optional(z.string()),
        delivery_email: z.optional(z.nullable(z.string())),
        profile_data: z.optional(
            z.record(
                z.string(),
                z.object({
                    value: z.string(),
                    rendered_value: z.optional(z.string()),
                }),
            ),
        ),
    }),
});

type Profile = z.infer<typeof profile_schema>["user"];

const role_labels = {
    100: "role_owner",
    200: "role_admin",
    300: "role_moderator",
    400: "role_member",
    600: "role_guest",
} as const;

function role_label(
    role: number | undefined,
): (typeof role_labels)[keyof typeof role_labels] {
    if (role === 100 || role === 200 || role === 300 || role === 600) {
        return role_labels[role];
    }
    return role_labels[400];
}

function local_time(timezone: string): string | undefined {
    try {
        return new Date().toLocaleTimeString(undefined, {
            timeZone: timezone,
            hour: "2-digit",
            minute: "2-digit",
            timeZoneName: "short",
        });
    } catch {
        return undefined;
    }
}

function field_value(
    state: store.State,
    field: z.infer<typeof field_schema>,
    value: string,
): ReactNode {
    if (field.type === FIELD_CHOICE) {
        try {
            const choices: unknown = JSON.parse(field.field_data);
            const choice = z
                .record(z.string(), z.object({text: z.string()}))
                .parse(choices)[value];
            return choice?.text ?? value;
        } catch {
            return value;
        }
    }
    if (field.type === FIELD_USER) {
        try {
            const user_ids = z.array(z.number()).parse(JSON.parse(value));
            return user_ids
                .map((id) => state.users.get(id)?.full_name ?? "?")
                .join(", ");
        } catch {
            return value;
        }
    }
    if (field.type === FIELD_URL) {
        return (
            <a href={value} target="_blank" rel="noopener noreferrer">
                {value}
            </a>
        );
    }
    return value;
}

// The old web app's user card: who a user is, their profile fields,
// and buttons to message or mute them.
export function UserCard({user_id}: {user_id: number}) {
    const state = useAppState();
    const user = state.users.get(user_id);
    const [profile, setProfile] = useState<Profile>();
    const [fields, setFields] = useState<z.infer<typeof field_schema>[]>([]);
    const [error, setError] = useState<string>();

    useEffect(() => {
        void (async () => {
            try {
                const [user_data, field_data] = await Promise.all([
                    api_get(`users/${user_id}`, {
                        include_custom_profile_fields: true,
                    }),
                    api_get("realm/profile_fields"),
                ]);
                setProfile(profile_schema.parse(user_data).user);
                setFields(
                    z
                        .object({custom_fields: z.array(field_schema)})
                        .parse(field_data)
                        .custom_fields.toSorted((a, b) => a.order - b.order),
                );
            } catch {
                // The basic details are still shown.
            }
        })();
    }, [user_id]);

    if (user === undefined) {
        return null;
    }
    const is_me = user_id === state.user_id;
    const muted = state.muted_users.has(user_id);
    const emoji = status_emoji(state, user_id);
    const text = status_text(state, user_id);
    const email = profile?.delivery_email ?? user.email;
    const time =
        profile?.timezone === undefined
            ? undefined
            : local_time(profile.timezone);

    async function toggle_mute(): Promise<void> {
        setError(undefined);
        try {
            await (muted
                ? api_delete(`users/me/muted_users/${user_id}`)
                : api_post(`users/me/muted_users/${user_id}`));
            close_user_card();
        } catch (mute_error) {
            setError(api_error_message(mute_error) ?? t("mute_error"));
        }
    }

    return (
        <Dialog title={user.full_name} on_close={close_user_card}>
            <div className="moi-user-card">
                <Avatar
                    user_id={user_id}
                    name={user.full_name}
                    url={user.avatar_url}
                    size="md"
                    presence={store.presence_status(state, user_id)}
                />
                <div className="moi-user-card-text">
                    <span>{t(role_label(user.role))}</span>
                    {(emoji !== undefined || text !== "") && (
                        <span>
                            {emoji !== undefined && <Emoji emoji={emoji} />}{" "}
                            {text}
                        </span>
                    )}
                </div>
            </div>
            <dl className="moi-user-card-fields">
                <dt>{t("email")}</dt>
                <dd>{email}</dd>
                {time !== undefined && (
                    <>
                        <dt>{t("local_time")}</dt>
                        <dd>{time}</dd>
                    </>
                )}
                {profile?.date_joined !== undefined && (
                    <>
                        <dt>{t("date_joined")}</dt>
                        <dd>
                            {format_full_date_time(
                                new Date(profile.date_joined).getTime() / 1000,
                            )}
                        </dd>
                    </>
                )}
                {fields.map((field) => {
                    const datum = profile?.profile_data?.[field.id];
                    if (datum === undefined || datum.value === "") {
                        return null;
                    }
                    return (
                        <div key={field.id} className="moi-user-card-field">
                            <dt>{field.name}</dt>
                            <dd>{field_value(state, field, datum.value)}</dd>
                        </div>
                    );
                })}
            </dl>
            {error !== undefined && (
                <p className="moi-dialog-error" role="alert">
                    {error}
                </p>
            )}
            <div className="moi-dialog-buttons">
                {!is_me && !user.is_bot && (
                    <button
                        type="button"
                        className="moi-compose-notice-button"
                        onClick={() => {
                            void toggle_mute();
                        }}
                    >
                        {t(muted ? "unmute_user" : "mute_user")}
                    </button>
                )}
                <a
                    className="moi-compose-notice-button"
                    href={route_hash({
                        view: "search",
                        query: `sender:${user.email}`,
                    })}
                    onClick={close_user_card}
                >
                    {t("view_messages_by_user")}
                </a>
                {!is_me && (
                    <a
                        className="moi-widget-button"
                        href={route_hash({view: "dm", user_ids: [user_id]})}
                        onClick={close_user_card}
                    >
                        {t("send_message")}
                    </a>
                )}
                <button
                    type="button"
                    className="moi-compose-notice-button"
                    onClick={close_user_card}
                >
                    {t("close")}
                </button>
            </div>
        </Dialog>
    );
}
