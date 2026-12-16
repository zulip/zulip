import {AISettingsSection} from "./AISettings.tsx";
import {ChatHeader} from "./ChatHeader.tsx";
import type {IconName} from "./Icon.tsx";
import {Icon} from "./Icon.tsx";
import {StatusSettingsSection} from "./StatusSettings.tsx";
import type {MessageKey} from "./i18n.ts";
import {t} from "./i18n.ts";
import {useIsPhone} from "./phone.ts";
import type {SettingsSection} from "./route.ts";
import {route_hash} from "./route.ts";

const SECTIONS: {id: SettingsSection; icon: IconName; label: MessageKey}[] = [
    {id: "trang-thai", icon: "kanban", label: "statuses"},
    {id: "ai", icon: "settings", label: "ai_settings"},
];

// The settings written in this app, with their sections listed beside
// them as in the old web app's settings. Phones show the list and a
// section one at a time.
export function SettingsView({
    section,
}: {
    section: SettingsSection | undefined;
}) {
    const is_phone = useIsPhone();
    const shown = section ?? (is_phone ? undefined : SECTIONS[0]!.id);
    const current = SECTIONS.find((item) => item.id === shown);
    return (
        <section className="moi-panel moi-settings">
            {(!is_phone || current === undefined) && (
                <nav
                    className="moi-settings-nav"
                    aria-label={t("settings_sections")}
                >
                    <ChatHeader title={t("settings_more")} />
                    <div className="moi-settings-nav-list">
                        {SECTIONS.map((item) => (
                            <a
                                key={item.id}
                                className={`moi-srow${item.id === shown ? " active" : ""}`}
                                href={route_hash({
                                    view: "settings",
                                    section: item.id,
                                })}
                                aria-current={
                                    item.id === shown ? "page" : undefined
                                }
                            >
                                <Icon name={item.icon} />
                                <span className="moi-srow-name">
                                    {t(item.label)}
                                </span>
                            </a>
                        ))}
                    </div>
                </nav>
            )}
            {current !== undefined && (
                <div className="moi-settings-main">
                    <ChatHeader title={t(current.label)} />
                    <div className="moi-settings-body">
                        <div className="moi-settings-content">
                            {current.id === "trang-thai" && (
                                <StatusSettingsSection />
                            )}
                            {current.id === "ai" && <AISettingsSection />}
                        </div>
                    </div>
                </div>
            )}
        </section>
    );
}
