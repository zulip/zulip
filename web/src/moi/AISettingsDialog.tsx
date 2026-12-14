import {useEffect, useState} from "react";

import {Dialog} from "./Dialog.tsx";
import type {IconName} from "./Icon.tsx";
import {Icon} from "./Icon.tsx";
import type {MessageKey} from "./i18n.ts";
import {t} from "./i18n.ts";
import {task_error_message} from "./task_labels.ts";
import type {
    AIMode,
    AIProvider,
    AISettings,
    AISettingsChanges,
} from "./tasks.ts";
import * as tasks from "./tasks.ts";

const MODES: {
    id: AIMode;
    icon: IconName;
    label: MessageKey;
    hint: MessageKey;
}[] = [
    {
        id: "off",
        icon: "eye-off",
        label: "ai_mode_off",
        hint: "ai_mode_off_hint",
    },
    {
        id: "local",
        icon: "lock",
        label: "ai_mode_local",
        hint: "ai_mode_local_hint",
    },
    {
        id: "cloud",
        icon: "external",
        label: "ai_mode_cloud",
        hint: "ai_mode_cloud_hint",
    },
];

const PROVIDERS: {id: AIProvider; label: MessageKey; base_url: string}[] = [
    {
        id: "openai",
        label: "ai_provider_openai",
        base_url: "https://api.openai.com/v1",
    },
    {
        id: "anthropic",
        label: "ai_provider_anthropic",
        base_url: "https://api.anthropic.com",
    },
];

const DEFAULT_BASE_URLS = new Set(
    PROVIDERS.map((provider) => provider.base_url),
);

function default_base_url(provider: AIProvider): string {
    return PROVIDERS.find((option) => option.id === provider)?.base_url ?? "";
}

export type AIForm = {
    mode: AIMode;
    provider: AIProvider;
    base_url: string;
    model: string;
    // What the admin typed; empty keeps the saved key.
    api_key: string;
    remove_api_key: boolean;
    cloud_consent: boolean;
};

function form_of(settings: AISettings): AIForm {
    return {
        mode: settings.mode,
        provider: settings.provider,
        base_url: settings.base_url ?? "",
        model: settings.model,
        api_key: "",
        remove_api_key: false,
        cloud_consent: settings.cloud_consent,
    };
}

function changes_of(form: AIForm): AISettingsChanges {
    let api_key: string | null = null;
    if (form.api_key.trim() !== "") {
        api_key = form.api_key.trim();
    } else if (form.remove_api_key) {
        api_key = "";
    }
    return {
        mode: form.mode,
        provider: form.provider,
        base_url: form.base_url.trim(),
        model: form.model.trim(),
        api_key,
        cloud_consent: form.cloud_consent,
    };
}

// What the server would refuse, as the Việc app checks it before saving.
export function ai_form_problem(
    form: AIForm,
    has_saved_key: boolean,
): MessageKey | undefined {
    if (form.mode === "off") {
        return undefined;
    }
    if (!/^https?:\/\//.test(form.base_url.trim())) {
        return "ai_problem_base_url";
    }
    if (form.model.trim() === "") {
        return "ai_problem_model";
    }
    if (form.mode === "cloud") {
        if (!form.cloud_consent) {
            return "ai_problem_consent";
        }
        if (
            form.api_key.trim() === "" &&
            (!has_saved_key || form.remove_api_key)
        ) {
            return "ai_problem_api_key";
        }
    }
    return undefined;
}

// The organization's AI settings from the Việc app. Owners and
// administrators change them; everyone else sees whether AI is on.
export function AISettingsDialog({on_close}: {on_close: () => void}) {
    const [settings, setSettings] = useState<AISettings>();
    const [form, setForm] = useState<AIForm>();
    const [load_error, setLoadError] = useState<string>();
    const [status, setStatus] = useState<{ok: boolean; text: string}>();
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        void (async () => {
            try {
                const loaded = await tasks.get_ai_settings();
                setSettings(loaded);
                setForm(form_of(loaded));
            } catch (error) {
                setLoadError(
                    tasks.error_code(error) === "AI_SETTINGS_UNREADABLE"
                        ? t("ai_settings_unreadable")
                        : t("load_error"),
                );
            }
        })();
    }, []);

    const close_button = (
        <button
            type="button"
            className="moi-compose-notice-button"
            onClick={on_close}
        >
            {t("close")}
        </button>
    );

    if (settings === undefined || form === undefined) {
        return (
            <Dialog title={t("ai_settings")} on_close={on_close}>
                <div className="moi-dialog-form">
                    <p
                        className={
                            load_error === undefined
                                ? "moi-dialog-text"
                                : "moi-dialog-error"
                        }
                    >
                        {load_error ?? t("loading")}
                    </p>
                    <div className="moi-dialog-buttons">{close_button}</div>
                </div>
            </Dialog>
        );
    }

    if (!settings.can_edit) {
        const mode = MODES.find((option) => option.id === settings.mode);
        return (
            <Dialog title={t("ai_settings")} on_close={on_close}>
                <div className="moi-dialog-form">
                    <p className="moi-dialog-text">
                        {settings.mode === "off"
                            ? t("ai_status_off")
                            : t("ai_status_on", {
                                  mode:
                                      mode === undefined
                                          ? settings.mode
                                          : t(mode.label),
                                  model: settings.model,
                              })}
                    </p>
                    <p className="moi-dialog-text">{t("ai_admins_only")}</p>
                    <div className="moi-dialog-buttons">{close_button}</div>
                </div>
            </Dialog>
        );
    }

    const has_saved_key = settings.api_key_hint !== null;
    const problem = ai_form_problem(form, has_saved_key);
    const needs_key_storage =
        form.api_key.trim() !== "" && !settings.can_save_api_key;

    function update(changes: Partial<AIForm>): void {
        setForm({...form!, ...changes});
        setStatus(undefined);
    }

    async function save(): Promise<void> {
        setBusy(true);
        try {
            const saved = await tasks.put_ai_settings(changes_of(form!));
            setSettings(saved);
            setForm(form_of(saved));
            setStatus({ok: true, text: t("ai_saved")});
        } catch (error) {
            setStatus({
                ok: false,
                text: task_error_message(error, "task_save_failed"),
            });
        } finally {
            setBusy(false);
        }
    }

    async function test(): Promise<void> {
        setBusy(true);
        setStatus({ok: true, text: t("ai_testing")});
        try {
            const result = await tasks.test_ai_settings(changes_of(form!));
            setStatus(
                result.ok
                    ? {ok: true, text: t("ai_test_ok", {answer: result.msg})}
                    : {
                          ok: false,
                          text: t("ai_test_failed", {error: result.msg}),
                      },
            );
        } catch (error) {
            setStatus({
                ok: false,
                text: task_error_message(error, "ai_test_error"),
            });
        } finally {
            setBusy(false);
        }
    }

    return (
        <Dialog title={t("ai_settings")} on_close={on_close}>
            <form
                className="moi-dialog-form"
                onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                }}
            >
                <p className="moi-dialog-text">{t("ai_settings_intro")}</p>
                <div className="moi-dialog-field">
                    {t("ai_mode")}
                    <div className="moi-choices" role="radiogroup">
                        {MODES.map((option) => (
                            <button
                                key={option.id}
                                type="button"
                                role="radio"
                                className="moi-choice"
                                aria-checked={form.mode === option.id}
                                onClick={() => {
                                    // A cloud provider's address is known; a local one is not.
                                    update({
                                        mode: option.id,
                                        base_url:
                                            option.id === "cloud" &&
                                            form.base_url.trim() === ""
                                                ? default_base_url(
                                                      form.provider,
                                                  )
                                                : form.base_url,
                                    });
                                }}
                            >
                                <Icon name={option.icon} size={18} />
                                <b>{t(option.label)}</b>
                                <small>{t(option.hint)}</small>
                            </button>
                        ))}
                    </div>
                </div>
                {form.mode !== "off" && (
                    <>
                        <label className="moi-dialog-field">
                            {t("ai_provider")}
                            <select
                                value={form.provider}
                                onChange={(event) => {
                                    const provider =
                                        tasks.AI_PROVIDERS.find(
                                            (id) => id === event.target.value,
                                        ) ?? form.provider;
                                    const base_url = form.base_url.trim();
                                    update({
                                        provider,
                                        // Keep a URL the admin typed; replace another provider's default.
                                        base_url:
                                            base_url === "" ||
                                            DEFAULT_BASE_URLS.has(base_url)
                                                ? default_base_url(provider)
                                                : form.base_url,
                                    });
                                }}
                            >
                                {PROVIDERS.map((option) => (
                                    <option key={option.id} value={option.id}>
                                        {t(option.label)}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="moi-dialog-field">
                            Base URL
                            <input
                                type="url"
                                value={form.base_url}
                                spellCheck={false}
                                placeholder={
                                    form.mode === "local"
                                        ? "http://localhost:11434/v1"
                                        : default_base_url(form.provider)
                                }
                                onChange={(event) => {
                                    update({base_url: event.target.value});
                                }}
                            />
                        </label>
                        <label className="moi-dialog-field">
                            Model
                            <input
                                type="text"
                                value={form.model}
                                spellCheck={false}
                                placeholder={t("ai_model_placeholder")}
                                onChange={(event) => {
                                    update({model: event.target.value});
                                }}
                            />
                        </label>
                        <label className="moi-dialog-field">
                            {form.mode === "local"
                                ? t("ai_api_key_optional")
                                : "API key"}
                            <input
                                type="password"
                                value={form.api_key}
                                autoComplete="off"
                                placeholder={
                                    has_saved_key && !form.remove_api_key
                                        ? t("ai_api_key_saved", {
                                              hint: settings.api_key_hint ?? "",
                                          })
                                        : ""
                                }
                                onChange={(event) => {
                                    update({api_key: event.target.value});
                                }}
                            />
                        </label>
                        {has_saved_key && (
                            <label className="moi-dialog-check">
                                <input
                                    type="checkbox"
                                    checked={form.remove_api_key}
                                    onChange={(event) => {
                                        update({
                                            remove_api_key:
                                                event.target.checked,
                                        });
                                    }}
                                />
                                {t("ai_remove_api_key")}
                            </label>
                        )}
                        {needs_key_storage && (
                            <p className="moi-dialog-error">
                                {t("ai_no_secret_key")}
                            </p>
                        )}
                        {form.mode === "cloud" && (
                            <label className="moi-dialog-check">
                                <input
                                    type="checkbox"
                                    checked={form.cloud_consent}
                                    onChange={(event) => {
                                        update({
                                            cloud_consent: event.target.checked,
                                        });
                                    }}
                                />
                                {t("ai_cloud_consent")}
                            </label>
                        )}
                    </>
                )}
                {problem !== undefined && (
                    <p className="moi-dialog-error">{t(problem)}</p>
                )}
                <p
                    className={
                        status?.ok === false
                            ? "moi-dialog-error"
                            : "moi-dialog-text"
                    }
                    role="status"
                >
                    {status?.text}
                </p>
                <div className="moi-dialog-buttons">
                    {close_button}
                    <button
                        type="button"
                        className="moi-compose-notice-button"
                        disabled={
                            busy || problem !== undefined || form.mode === "off"
                        }
                        onClick={() => {
                            void test();
                        }}
                    >
                        {t("ai_test")}
                    </button>
                    <button
                        type="submit"
                        className="moi-widget-button"
                        disabled={
                            busy || problem !== undefined || needs_key_storage
                        }
                    >
                        {t("save")}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}
