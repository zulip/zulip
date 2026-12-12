import {useState} from "react";

import {Avatar} from "./Avatar.tsx";
import {ChatHeader} from "./ChatHeader.tsx";
import {Emoji} from "./EmojiPicker.tsx";
import {InviteDialog} from "./InviteDialog.tsx";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {can_create_multiuse_invite, can_invite_users} from "./permissions.ts";
import {route_hash} from "./route.ts";
import type {PresenceStatus} from "./store.ts";
import * as store from "./store.ts";
import {status_emoji, status_text} from "./user_status.ts";

const status_order: Record<PresenceStatus, number> = {
    active: 0,
    idle: 1,
    offline: 2,
};

const status_label = {
    active: "presence_active",
    idle: "presence_idle",
    offline: "presence_offline",
} as const;

// Everyone in the organization, sorted like the old web app's user
// list: the current user first, then active, idle and offline users.
export function People() {
    const state = useAppState();
    const [inviting, setInviting] = useState(false);
    const people = state.users
        .values()
        .filter((user) => !user.is_bot && !state.muted_users.has(user.user_id))
        .map((user) => ({
            user,
            status: store.presence_status(state, user.user_id),
        }))
        .toArray()
        .toSorted(
            (a, b) =>
                Number(b.user.user_id === state.user_id) -
                    Number(a.user.user_id === state.user_id) ||
                status_order[a.status] - status_order[b.status] ||
                a.user.full_name.localeCompare(b.user.full_name),
        );

    return (
        <section className="moi-panel">
            <ChatHeader
                title={t("people")}
                actions={
                    (can_invite_users(state) ||
                        can_create_multiuse_invite(state)) && (
                        <button
                            type="button"
                            className="moi-widget-button"
                            onClick={() => {
                                setInviting(true);
                            }}
                        >
                            {t("invite_people")}
                        </button>
                    )
                }
            />
            {inviting && (
                <InviteDialog
                    on_close={() => {
                        setInviting(false);
                    }}
                />
            )}
            <div className="moi-convs">
                {people.map(({user, status}) => {
                    const emoji = status_emoji(state, user.user_id);
                    const text = status_text(state, user.user_id);
                    return (
                        <a
                            key={user.user_id}
                            className="moi-conv"
                            href={route_hash({
                                view: "dm",
                                user_ids: [user.user_id],
                            })}
                        >
                            <Avatar
                                user_id={user.user_id}
                                name={user.full_name}
                                url={user.avatar_url}
                                size="md"
                                presence={status}
                            />
                            <span className="moi-conv-name">
                                {user.user_id === state.user_id
                                    ? t("name_you", {name: user.full_name})
                                    : user.full_name}
                            </span>
                            <span className="moi-conv-time" />
                            <span className="moi-conv-preview">
                                {emoji !== undefined && <Emoji emoji={emoji} />}{" "}
                                {text === "" ? t(status_label[status]) : text}
                            </span>
                        </a>
                    );
                })}
            </div>
        </section>
    );
}
