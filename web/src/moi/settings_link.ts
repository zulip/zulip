import {encodeHashComponent} from "../internal_url.ts";

// The settings pages, which the old web app still shows at /cai-dat/.
export type SettingsSection = "profile" | "preferences" | "notifications";

export const SETTINGS_URL = "/cai-dat/";

export function settings_url(section: SettingsSection): string {
    return `${SETTINGS_URL}#settings/${section}`;
}

export function organization_settings_url(): string {
    return `${SETTINGS_URL}#organization/organization-profile`;
}

export function users_url(): string {
    return `${SETTINGS_URL}#organization/users`;
}

export function channels_url(): string {
    return `${SETTINGS_URL}#channels/subscribed`;
}

export function channel_url(stream_id: number, name: string): string {
    return `${SETTINGS_URL}#channels/${stream_id}/${encodeHashComponent(name)}/general`;
}

export function user_groups_url(): string {
    return `${SETTINGS_URL}#groups/your`;
}
