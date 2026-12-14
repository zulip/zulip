import type {DisplaySettings} from "./store.ts";

// The server's defaults (WEB_FONT_SIZE_PX_DEFAULT and
// WEB_LINE_HEIGHT_PERCENT_DEFAULT), which the stylesheet's sizes are
// drawn for; other values scale them.
const DEFAULT_FONT_SIZE_PX = 16;
const DEFAULT_LINE_HEIGHT_PERCENT = 140;

// Applies the user's font size, line spacing and layout width
// settings, as variables the stylesheet scales message text and
// the page width by.
export function apply_display_settings(settings: DisplaySettings): void {
    const {style} = document.documentElement;
    style.setProperty("--moi-font-scale", String(settings.font_size_px / DEFAULT_FONT_SIZE_PX));
    style.setProperty(
        "--moi-line-scale",
        String(settings.line_height_percent / DEFAULT_LINE_HEIGHT_PERCENT),
    );
    style.setProperty("--moi-app-max-width", settings.fluid_layout_width ? "none" : "1400px");
}
