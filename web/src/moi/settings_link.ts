// The settings pages, which the old web app still shows. Once the
// React app moves to /, they move to /cai-dat.
export type SettingsSection = "profile" | "preferences" | "notifications";

export function settings_url(section: SettingsSection): string {
    return `/#settings/${section}`;
}
