import {$} from "jquery";
import * as tippy from "tippy.js";

export function any_active(): boolean {
    // Checks if there are any interactive tippy instances (= popovers) present.
    const $tippy_instances = $<tippy.PopperElement>("div[data-tippy-root]");
    // Tippy instances with `interactive: true` are popovers by definition,
    // except hover quick-emoji tooltips which should not block hotkeys or hover.
    const num_interactive_instances = $tippy_instances.filter(
        (_i, elt) =>
            elt._tippy?.props.interactive === true &&
            !$(elt).hasClass("quick-emoji-reactions-tooltip-root"),
    ).length;
    return Boolean(num_interactive_instances);
}

export function hide_all(): void {
    // Hides all tippy instances (tooltips and popovers).
    tippy.hideAll();
}
