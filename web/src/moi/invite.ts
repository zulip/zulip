// Inviting people, as in the old web app: by email with POST /invites,
// or with a link anyone can use from POST /invites/multiuse.

import * as z from "zod/mini";

import {api_post} from "./api.ts";
import {is_admin, is_owner} from "./permissions.ts";
import type {State} from "./store.ts";

export type InviteRole = 100 | 200 | 300 | 400 | 600;

// The roles the user may invite as: only owners can invite owners,
// and only administrators can invite administrators and moderators.
export function invitable_roles(state: State): InviteRole[] {
    if (is_owner(state)) {
        return [100, 200, 300, 400, 600];
    }
    if (is_admin(state)) {
        return [200, 300, 400, 600];
    }
    return [400, 600];
}

const DAY_MINUTES = 24 * 60;

// How long an invitation lasts, in minutes; null for never.
export const EXPIRY_CHOICES = [
    {id: "invite_expires_day", minutes: DAY_MINUTES},
    {id: "invite_expires_three_days", minutes: 3 * DAY_MINUTES},
    {id: "invite_expires_ten_days", minutes: 10 * DAY_MINUTES},
    {id: "invite_expires_thirty_days", minutes: 30 * DAY_MINUTES},
    {id: "invite_expires_never", minutes: null},
] as const;

export const DEFAULT_EXPIRY_MINUTES = 10 * DAY_MINUTES;

export type InviteOptions = {
    invite_as: InviteRole;
    // "null" for an invitation that never expires.
    invite_expires_in_minutes: number | "null";
    // Channels to subscribe to; ignored if `include_realm_default_subscriptions`.
    stream_ids: number[];
    include_realm_default_subscriptions: boolean;
};

export async function invite_by_email(emails: string, options: InviteOptions): Promise<void> {
    await api_post("invites", {...options, invitee_emails: emails});
}

export async function create_invite_link(options: InviteOptions): Promise<string> {
    const data = await api_post("invites/multiuse", options);
    return z.object({invite_link: z.string()}).parse(data).invite_link;
}
