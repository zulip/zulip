// todo: Refactor pills subsystem to use modern javascript classes?

import {$} from "jquery";
import assert from "minimalistic-assert";

import render_input_pill from "../templates/input_pill.hbs";

import {$t} from "./i18n.ts";
import * as keydown_util from "./keydown_util.ts";
import * as ui_util from "./ui_util.ts";
import * as util from "./util.ts";

// See https://zulip.readthedocs.io/en/latest/subsystems/input-pills.html

let error_id_counter = 0;

export type InputPillConfig = {
    exclude_inaccessible_users?: boolean;
    setting_name?: string;
    setting_type?: "realm" | "stream" | "group";
    user_id?: number;
};

export type InputPillCreationError = {
    kind: "error";
    message: string;
};

export type InputPillCreationResult<ItemType> = ItemType | InputPillCreationError | undefined;

export function is_creation_error<ItemType>(
    result: InputPillCreationResult<ItemType>,
): result is InputPillCreationError {
    return (
        typeof result === "object" &&
        result !== null &&
        "kind" in result &&
        result.kind === "error" &&
        "message" in result &&
        typeof result.message === "string"
    );
}

type InputPillCreateOptions<ItemType> = {
    $container: JQuery;
    $error_element?: JQuery;
    pill_config?: InputPillConfig | undefined;
    allow_comma_in_item_text?: boolean;
    create_pill_on_comma?: boolean;
    convert_to_pill_on_enter?: boolean;
    /*
     * Creates a pill from the input text.
     * Returns the created item on success, an InputPillCreationError
     * for a specific validation failure, or undefined for a generic
     * validation failure.
     */
    create_item_from_text: (
        text: string,
        existing_items: ItemType[],
        pill_config?: InputPillConfig,
    ) => InputPillCreationResult<ItemType>;
    get_text_from_item: (item: ItemType) => string;
    get_display_value_from_item: (item: ItemType) => string;
    generate_pill_html?: (item: ItemType, disabled?: boolean) => string;
    on_pill_exit?: (
        clicked_pill: HTMLElement,
        all_pills: InputPill<ItemType>[],
        remove_pill: (pill: HTMLElement) => void,
    ) => void;
    show_outline_on_invalid_input?: boolean;
    shake_on_invalid_paste?: boolean;
    split_text_to_form_pills?: (pills: string) => string[];
};

export type InputPill<ItemType> = {
    item: ItemType;
    $element: JQuery;
    disabled: boolean;
};

type InputPillStore<ItemType> = {
    onTextInputHook?: () => void;
    pills: InputPill<ItemType>[];
    pill_config: InputPillCreateOptions<ItemType>["pill_config"];
    $parent: JQuery;
    $input: JQuery;
    $error_element: JQuery | undefined;
    create_item_from_text: InputPillCreateOptions<ItemType>["create_item_from_text"];
    get_text_from_item: InputPillCreateOptions<ItemType>["get_text_from_item"];
    get_display_value_from_item: InputPillCreateOptions<ItemType>["get_display_value_from_item"];
    generate_pill_html: InputPillCreateOptions<ItemType>["generate_pill_html"];
    on_pill_exit: InputPillCreateOptions<ItemType>["on_pill_exit"];
    onPillCreate?: () => void;
    onPillRemove?: (pill: InputPill<ItemType>, trigger: RemovePillTrigger) => void;
    onPillExpand?: (pill: JQuery) => void;
    createPillonPaste?: () => void;
    allow_comma_in_item_text: boolean;
    create_pill_on_comma: boolean;
    convert_to_pill_on_enter: boolean;
    show_outline_on_invalid_input: boolean;
    shake_on_invalid_paste: boolean;
    split_text_to_form_pills: InputPillCreateOptions<ItemType>["split_text_to_form_pills"];
};

// These are the functions that are exposed to other modules.
export type InputPillContainer<ItemType> = {
    appendValue: (text: string) => void;
    appendValidatedData: (item: ItemType, disabled?: boolean, quiet?: boolean) => void;
    getByElement: (element: HTMLElement) => InputPill<ItemType> | undefined;
    getPillByPredicate: (predicate: (item: ItemType) => boolean) => InputPill<ItemType> | undefined;
    updatePill: (element: HTMLElement, new_item: ItemType) => void;
    items: () => ItemType[];
    removePill: (
        element: HTMLElement,
        trigger: RemovePillTrigger,
    ) => InputPill<ItemType> | undefined;
    onPillCreate: (callback: () => void) => void;
    onPillRemove: (
        callback: (pill: InputPill<ItemType>, trigger: RemovePillTrigger) => void,
    ) => void;
    onPillExpand: (callback: (pill: JQuery) => void) => void;
    onTextInputHook: (callback: () => void) => void;
    createPillonPaste: (callback: () => void) => void;
    clear: (quiet?: boolean) => void;
    clear_text: () => void;
    getCurrentText: () => string | null;
    is_pending: () => boolean;
    _get_pills_for_testing: () => InputPill<ItemType>[];
};

export type RemovePillTrigger = "close" | "backspace" | "clear";

export function create<ItemType extends {type: string}>(
    opts: InputPillCreateOptions<ItemType>,
): InputPillContainer<ItemType> {
    // a stateful object of this `pill_container` instance.
    // all unique instance information is stored in here.
    const allow_comma_in_item_text = opts.allow_comma_in_item_text ?? false;
    const store: InputPillStore<ItemType> = {
        pills: [],
        pill_config: opts.pill_config,
        $parent: opts.$container,
        $input: opts.$container.find(".input").expectOne(),
        $error_element: opts.$error_element,
        create_item_from_text: opts.create_item_from_text,
        get_text_from_item: opts.get_text_from_item,
        get_display_value_from_item: opts.get_display_value_from_item,
        allow_comma_in_item_text,
        create_pill_on_comma: opts.create_pill_on_comma ?? !allow_comma_in_item_text,
        convert_to_pill_on_enter: opts.convert_to_pill_on_enter ?? true,
        generate_pill_html: opts.generate_pill_html,
        on_pill_exit: opts.on_pill_exit,
        show_outline_on_invalid_input: opts.show_outline_on_invalid_input ?? false,
        shake_on_invalid_paste: opts.shake_on_invalid_paste ?? false,
        split_text_to_form_pills: opts.split_text_to_form_pills,
    };

    if (store.$error_element?.length) {
        let error_id = store.$error_element.attr("id");
        if (!error_id) {
            error_id_counter += 1;
            error_id = `pill-error-${error_id_counter}`;
            store.$error_element.attr("id", error_id);
        }

        // Link the input to the inline error element for screen readers.
        // Preserve any existing aria-describedby IDs rather than replacing them.
        const described_by = (store.$input.attr("aria-describedby") ?? "")
            .split(/\s+/)
            .filter(Boolean);

        if (!described_by.includes(error_id)) {
            described_by.push(error_id);
            store.$input.attr("aria-describedby", described_by.join(" "));
        }
    }
    // a dictionary of internal functions. Some of these are exposed as well,
    // and nothing in here should be assumed to be private (due to the passing)
    // of the `this` arg in the `Function.prototype.bind` use in the prototype.
    const funcs = {
        // return the value of the contenteditable input form.
        value(input_elem: HTMLElement) {
            return input_elem.textContent ?? "";
        },

        // clear the value of the input form.
        clear(input_elem: HTMLElement) {
            input_elem.textContent = "";
        },

        clear_text() {
            store.$input.text("");
        },

        getCurrentText() {
            return store.$input.text();
        },

        is_pending() {
            // This function returns true if we have text
            // in out widget that hasn't been turned into
            // pills.  We use it to decide things like
            // whether we're ready to send typing indicators.
            return store.$input.text().trim() !== "";
        },

        show_error(message: string) {
            if (!store.$error_element?.length) {
                return;
            }

            store.$error_element.text(message);
            store.$input.attr("aria-invalid", "true");
        },

        clear_error() {
            store.$input.removeAttr("aria-invalid");
            if (store.$error_element?.length) {
                store.$error_element.text("");
            }
        },

        create_item(text: string, shake_on_invalid_input = true) {
            const existing_items = funcs.items();
            const result = store.create_item_from_text(text, existing_items, store.pill_config);
            if (result === undefined || is_creation_error(result)) {
                if (shake_on_invalid_input) {
                    store.$input.addClass("input-validation-shake");

                    if (store.show_outline_on_invalid_input) {
                        store.$parent.addClass("invalid");
                    }
                }

                const message =
                    result === undefined ? $t({defaultMessage: "Invalid input"}) : result.message;

                funcs.show_error(message);
                return undefined;
            }
            funcs.clear_error();
            return result;
        },

        // Helper to generate pill HTML with the appropriate renderer
        generatePillHtml(item: ItemType, disabled: boolean): string {
            if (store.generate_pill_html !== undefined) {
                return store.generate_pill_html(item, disabled);
            }
            return render_input_pill({
                display_value: store.get_display_value_from_item(item),
                disabled,
            });
        },

        // This is generally called by typeahead logic, where we have all
        // the data we need (as opposed to, say, just a user-typed email).
        appendValidatedData(item: ItemType, disabled = false, quiet = false) {
            const pill_html = funcs.generatePillHtml(item, disabled);
            const payload: InputPill<ItemType> = {
                item,
                $element: $(pill_html),
                disabled,
            };

            store.pills.push(payload);
            store.$input.before(payload.$element);

            if (store.show_outline_on_invalid_input && store.$parent.hasClass("invalid")) {
                store.$parent.removeClass("invalid");
            }
            funcs.clear_error();

            // If we check is_pending just after adding a pill, the
            // text is still present until further input, so we
            // manually clear it here.
            this.clear_text();

            if (!quiet && store.onPillCreate !== undefined) {
                store.onPillCreate();
            }
        },

        // this appends a pill to the end of the container but before the
        // input block.
        appendPill(value: string, shake_on_invalid_input = true) {
            if (value.length === 0) {
                return true;
            }
            if (!store.allow_comma_in_item_text && value.includes(",")) {
                funcs.insertManyPills(value, shake_on_invalid_input);
                return false;
            }

            const payload = this.create_item(value, shake_on_invalid_input);
            // if the pill object is undefined, then it means the pill was
            // rejected so we should return out of this.
            if (payload === undefined) {
                return false;
            }

            this.appendValidatedData(payload);
            return true;
        },

        // this searches given the DOM node for a pill, removes the node
        // from the DOM, removes it from the array and returns it.
        // this would generally be used for DOM-provoked actions, such as a user
        // clicking on a pill to remove it.
        removePill(element: HTMLElement, trigger: RemovePillTrigger) {
            const idx = store.pills.findIndex((pill) => pill.$element[0] === element);

            if (idx !== -1) {
                if (store.pills[idx]!.disabled) {
                    return undefined;
                }
                store.pills[idx]!.$element.remove();
                const pill = util.the(store.pills.splice(idx, 1));
                if (store.onPillRemove !== undefined) {
                    store.onPillRemove(pill, trigger);
                }

                // This is needed to run the "change" event handler registered in
                // compose_recipient.js, which calls the `update_on_recipient_change` to update
                // the compose_fade state.
                store.$input.trigger("change");

                return pill;
            }

            /* istanbul ignore next */
            return undefined;
        },

        // This will remove the last pill in the container.
        // If quiet is a truthy value, the event handler associated with the
        // pill will not be evaluated. This is useful when using clear to reset
        // the pills.
        removeLastPill(trigger: RemovePillTrigger, quiet?: boolean) {
            const pill = store.pills.pop();

            if (pill && !pill.disabled) {
                pill.$element.remove();
                if (!quiet && store.onPillRemove !== undefined) {
                    store.onPillRemove(pill, trigger);
                }
            }
        },

        removeAllPills(trigger: RemovePillTrigger, quiet?: boolean) {
            while (store.pills.length > 0) {
                this.removeLastPill(trigger, quiet);
            }
            funcs.clear_error();
            this.clear(util.the(store.$input));
        },

        insertManyPills(pills: string | string[], shake_on_invalid_input = true) {
            if (typeof pills === "string") {
                if (store.allow_comma_in_item_text && store.split_text_to_form_pills) {
                    pills = store.split_text_to_form_pills(pills);
                } else {
                    pills = pills.split(/,/g).map((pill) => pill.trim());
                }
            }

            // this is an array to push all the errored values to, so it's drafts
            // of pills for the user to fix.
            const drafts = pills.filter(
                (pill) =>
                    // if this returns `false`, it errored and we should push it to
                    // the draft pills.
                    !funcs.appendPill(pill, shake_on_invalid_input),
            );

            store.$input.text(drafts.join(", "));
            // when using the `text` insertion feature with jQuery the caret is
            // placed at the beginning of the input field, so this moves it to
            // the end.
            ui_util.place_caret_at_end(util.the(store.$input));

            // this sends a flag if the operation wasn't completely successful,
            // which in this case is defined as some of the pills not autofilling
            // correctly.
            return drafts.length === 0;
        },

        getByElement(element: HTMLElement) {
            return store.pills.find((pill) => pill.$element[0] === element);
        },

        // This searches for a pill using a predicate function and returns it,
        // or undefined if no pill matches.
        getPillByPredicate(
            predicate: (item: ItemType) => boolean,
        ): InputPill<ItemType> | undefined {
            return store.pills.find((pill) => predicate(pill.item));
        },

        // Updates a pill's item data and refreshes its HTML representation in-place.
        // This is useful for real-time updates like user deactivated status.
        updatePill(element: HTMLElement, new_item: ItemType): void {
            const pill = this.getByElement(element);
            if (!pill) {
                return;
            }

            // Update the item data
            pill.item = new_item;

            // Regenerate the pill HTML with updated data
            const pill_html = funcs.generatePillHtml(new_item, pill.disabled);

            // Replace the pill element in the DOM
            const $new_element = $(pill_html);
            pill.$element.replaceWith($new_element);
            pill.$element = $new_element;
        },

        _get_pills_for_testing() {
            return store.pills;
        },

        items() {
            return store.pills.map((pill) => pill.item);
        },

        createPillonPaste() {
            if (store.createPillonPaste !== undefined) {
                store.createPillonPaste();
                return undefined;
            }
            return true;
        },
    };

    {
        store.$parent.on("keydown", ".input", function (this: HTMLElement, e) {
            // `convert_to_pill_on_enter = false` allows some pill containers,
            // which don't convert all of their text input to pills, to have
            // their own custom handlers of enter events.
            if (keydown_util.is_enter_event(e) && store.convert_to_pill_on_enter) {
                // regardless of the value of the input, the ENTER keyword
                // should be ignored in favor of keeping content to one line
                // always.
                e.preventDefault();

                // if there is input, grab the input, make a pill from it,
                // and append the pill, then clear the input.
                const value = funcs.value(this).trim();
                if (value.length > 0) {
                    // If there are multiple values separated by commas, we should use insertManyPills
                    // to handle them properly when pressing the Enter key.
                    if (store.allow_comma_in_item_text && value.includes(",")) {
                        funcs.insertManyPills(value);
                        return;
                    }
                    // append the pill and by proxy create the pill object.
                    const ret = funcs.appendPill(value);

                    // if the pill to append was rejected, no need to clear the
                    // input; it may have just been a typo or something close but
                    // incorrect.
                    if (ret) {
                        // clear the input.
                        funcs.clear(this);
                    }
                    e.stopPropagation();
                }

                return;
            }
            const selection = window.getSelection();
            // If no text is selected, and the cursor is just to the
            // right of the last pill (with or without text in the
            // input), then backspace highlights or deletes the last pill.
            if (
                e.key === "Backspace" &&
                (funcs.value(this).length === 0 ||
                    (selection?.anchorOffset === 0 && selection?.toString()?.length === 0))
            ) {
                e.preventDefault();
                const pill = store.pills.at(-1);
                // We focus the pill first, as a signal that the pill
                // is about to be deleted. The deletion will then happen through
                // `removePill` from the event handler on the pill.
                if (pill) {
                    assert(!pill.$element.is(":focus"));
                    pill.$element.trigger("focus");
                }
            }

            // if one is on the ".input" element and back/left arrows, then it
            // should switch to focus the last pill in the list.
            // the rest of the events then will be taken care of in the function
            // below that handles events on the ".pill" class.
            if (e.key === "ArrowLeft" && selection?.anchorOffset === 0) {
                store.$parent.find(".pill").last().trigger("focus");
            }

            // Commas can be part of an item, such as an email display name or search term,
            // or separators that create a pill, depending on the widget configuration.
            if (e.key === ",") {
                const trimmed_text = store.$input.text().trim();
                // A comma in incomplete item text should not trigger invalid feedback.
                const shake_on_invalid_input = !store.allow_comma_in_item_text;
                if (
                    trimmed_text.length > 0 &&
                    store.create_pill_on_comma &&
                    (!store.allow_comma_in_item_text ||
                        ui_util.is_caret_at_end(util.the(store.$input), selection)) &&
                    funcs.appendPill(trimmed_text, shake_on_invalid_input)
                ) {
                    funcs.clear(util.the(store.$input));
                    e.preventDefault();
                    return;
                }

                if (!store.allow_comma_in_item_text) {
                    e.preventDefault();
                    return;
                }
            }
        });

        // Register our `onTextInputHook` to be called on "input" events so that
        // the hook receives the updated text content of the input unlike the "keydown"
        // event which does not have the updated text content.
        store.$parent.on("input", ".input", () => {
            if (
                store.show_outline_on_invalid_input &&
                funcs.value(store.$input[0]!).length === 0 &&
                store.$parent.hasClass("invalid")
            ) {
                store.$parent.removeClass("invalid");
            }

            funcs.clear_error();

            store.onTextInputHook?.();
        });

        // handle events while hovering on ".pill" elements.
        // the three primary events are next, previous, and delete.
        store.$parent.on("keydown", ".pill", (e) => {
            const $pill = store.$parent.find(".pill:focus");

            switch (e.key) {
                case "ArrowLeft":
                    $pill.prev().trigger("focus");
                    break;
                case "ArrowRight":
                    $pill.next().trigger("focus");
                    break;
                case "Backspace": {
                    if (funcs.removePill(util.the($pill), "backspace") !== undefined) {
                        store.$input.trigger("focus");
                    } else {
                        // Disabled pills can't be removed. Move focus to the
                        // previous pill rather than the input, so that holding
                        // Backspace still removes the pills before this one.
                        // If this is the first pill, focus stays on it.
                        $pill.prev().trigger("focus");
                    }
                    // the "Backspace" key in Firefox will go back a page if you do
                    // not prevent it.
                    e.preventDefault();
                    break;
                }
            }
        });

        // when the shake animation is applied to the ".input" on invalid input,
        // we want to remove the class when finished automatically.
        store.$parent.on("animationend", ".input", function () {
            $(this).removeClass("input-validation-shake");
        });

        // replace formatted input with plaintext to allow for sane copy-paste
        // actions.
        store.$parent.on("paste", ".input", (e) => {
            e.preventDefault();

            // get text representation of clipboard
            assert(e.originalEvent instanceof ClipboardEvent);
            const text = e.originalEvent.clipboardData?.getData("text/plain").replaceAll("\n", ",");

            // insert text manually
            // eslint-disable-next-line @typescript-eslint/no-deprecated
            document.execCommand("insertText", false, text);

            // Pasted text that isn't a valid pill is usually finished by the
            // user with typeahead, so by default we don't flag it as invalid.
            if (funcs.createPillonPaste()) {
                funcs.insertManyPills(store.$input.text().trim(), store.shake_on_invalid_paste);
            }
        });

        // when the "×" is clicked on a pill, it should delete that pill and then
        // select the input field.
        store.$parent.on("click", ".exit", function (this: HTMLElement, e) {
            if (store.on_pill_exit) {
                store.on_pill_exit(this, store.pills, (pill: HTMLElement): void => {
                    funcs.removePill(pill, "close");
                });
                // This is needed to run the "change" event handler registered in
                // compose_recipient.js, which calls the `update_on_recipient_change` to update
                // the compose_fade state.
                store.$input.trigger("change");
            } else {
                e.stopPropagation();
                const pill = util.the($(this).closest(".pill"));
                funcs.removePill(pill, "close");
            }
            // Since removing a pill moves the $input, typeahead needs to refresh
            // to appear at the correct position.
            store.$input.trigger(new $.Event("typeahead.refreshPosition"));
            store.$input.trigger("focus");
        });

        store.$parent.on("click", ".expand", function (this: HTMLElement, e) {
            assert(store.onPillExpand !== undefined);
            e.stopPropagation();
            store.onPillExpand($(this).closest(".pill"));
            const pill = util.the($(this).closest(".pill"));
            funcs.removePill(pill, "close");
            store.$input.trigger("focus");
        });

        store.$parent.on("click", function (e) {
            if ($(e.target).is(".pill-container")) {
                $(this).find(".input").trigger("focus");
            }
        });

        store.$parent.on("copy", ".pill", function (this: HTMLElement, e) {
            const {item} = funcs.getByElement(this)!;
            assert(e.originalEvent instanceof ClipboardEvent);
            e.originalEvent.clipboardData?.setData("text/plain", store.get_text_from_item(item));
            e.preventDefault();
        });
    }

    // the external, user-accessible prototype.
    const prototype: InputPillContainer<ItemType> = {
        appendValue: funcs.appendPill.bind(funcs),
        appendValidatedData: funcs.appendValidatedData.bind(funcs),

        getByElement: funcs.getByElement.bind(funcs),
        getPillByPredicate: funcs.getPillByPredicate.bind(funcs),
        updatePill: funcs.updatePill.bind(funcs),
        getCurrentText: funcs.getCurrentText.bind(funcs),
        items: funcs.items.bind(funcs),
        removePill: funcs.removePill.bind(funcs),

        onPillCreate(callback) {
            store.onPillCreate = callback;
        },

        onPillRemove(callback) {
            store.onPillRemove = callback;
        },

        onPillExpand(callback) {
            store.onPillExpand = callback;
        },

        onTextInputHook(callback) {
            store.onTextInputHook = callback;
        },

        createPillonPaste(callback) {
            store.createPillonPaste = callback;
        },

        clear(quiet?: boolean) {
            funcs.removeAllPills.bind(funcs)("clear", quiet);
        },
        clear_text: funcs.clear_text.bind(funcs),
        is_pending: funcs.is_pending.bind(funcs),
        _get_pills_for_testing: funcs._get_pills_for_testing.bind(funcs),
    };

    return prototype;
}
