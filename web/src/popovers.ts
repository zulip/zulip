import {$} from "jquery";
import * as tippy from "tippy.js";

export function is_popover(instance: tippy.Instance): boolean {
    // Tippy instances with `interactive: true` are popovers by definition.
    return instance.props.interactive;
}

export function any_active(): boolean {
    // Checks if there are any interactive tippy instances (= popovers) present.
    const $tippy_instances = $<tippy.PopperElement>("div[data-tippy-root]");
    const num_interactive_instances = $tippy_instances.filter(
        (_i, elt) => elt._tippy !== undefined && is_popover(elt._tippy),
    ).length;
    return Boolean(num_interactive_instances);
}

export function hide_all(): void {
    // Hides all tippy instances (tooltips and popovers).
    tippy.hideAll();
}
