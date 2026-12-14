// The old web app's zcommands: slash commands typed in the compose
// box that the server handles at POST /zcommand instead of sending a
// message. The app only has a light theme, so /dark and /night change
// nothing.

import {api_post} from "./api.ts";
import {show_feedback} from "./feedback.ts";
import {t} from "./i18n.ts";

const light_commands = new Set(["/day", "/light"]);
const dark_commands = new Set(["/night", "/dark"]);

export function is_zcommand(content: string): boolean {
    const command = content.trim();
    return command === "/ping" || light_commands.has(command) || dark_commands.has(command);
}

// Runs the zcommand in `content`, returning a message to show in the
// compose box's error area, like the old web app's ping time.
export async function run_zcommand(content: string): Promise<string | undefined> {
    const command = content.trim();
    if (command === "/ping") {
        const start_time = Date.now();
        await api_post("zcommand", {command});
        return t("ping_time", {time: Date.now() - start_time});
    }
    if (light_commands.has(command)) {
        await api_post("zcommand", {command: "/light"});
        show_feedback({title: t("light_theme"), text: t("light_theme_set")});
        return undefined;
    }
    show_feedback({title: t("light_theme"), text: t("dark_theme_unavailable")});
    return undefined;
}
