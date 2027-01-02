import {parseAddressList, parseOneAddress} from "email-addresses";

import render_input_pill from "../templates/input_pill.hbs";

import {$t} from "./i18n.ts";
import type {InputPillConfig, InputPillContainer} from "./input_pill.ts";
import * as input_pill from "./input_pill.ts";

type EmailPill = {
    type: "email";
    email: string;
    parsed_email: string;
};

export type EmailPillWidget = InputPillContainer<EmailPill>;

export function create_item_from_email(
    email: string,
    current_items: EmailPill[],
): input_pill.InputPillCreationResult<EmailPill> {
    const original_email = email;
    const parsed_address = parseOneAddress(email);
    if (parsed_address?.type !== "mailbox") {
        return {
            kind: "error",
            message: $t({defaultMessage: "One or more entries are not valid email addresses."}),
        };
    }

    const parsed_email = parsed_address.address;

    const existing_emails = current_items.map((item) => item.parsed_email);
    if (existing_emails.includes(parsed_email)) {
        return {
            kind: "error",
            message: $t(
                {defaultMessage: '"{email}" has already been added.'},
                {email: email.trim()},
            ),
        };
    }

    return {
        type: "email",
        email: original_email,
        parsed_email,
    };
}

export function get_email_from_item(item: EmailPill): string {
    return item.email;
}

export function get_current_emails(
    pill_container: input_pill.InputPillContainer<EmailPill>,
): string | null {
    const current_text = pill_container.getCurrentText();
    if (current_text !== null) {
        const parsed_addresses = parseAddressList(current_text);
        if (
            parsed_addresses !== null &&
            parsed_addresses.length > 0 &&
            parsed_addresses.every((address) => address.type === "mailbox")
        ) {
            return current_text;
        }
    }
    return null;
}

export function split_text_to_form_email_pills(raw_emails: string): string[] {
    const parsed_emails = parseAddressList(raw_emails);

    // If the input string cannot be parsed into valid email addresses,
    // return the string so that the pill code can handle the invalid case.
    if (!parsed_emails) {
        return [raw_emails];
    }

    return parsed_emails
        .filter((email) => email.type === "mailbox")
        .map((email) => (email.name ? `"${email.name}" <${email.address}>` : email.address));
}

export function generate_pill_html(item: EmailPill): string {
    const parsed_address = parseOneAddress(item.email);
    const name = parsed_address?.name;
    // Remove quotes from the name if they exist
    const invited_user_name = name?.replaceAll(/"([^"]*)"/g, "$1");

    return render_input_pill({
        is_email_pill: true,
        invited_user_name,
        display_value: invited_user_name ? `<${item.parsed_email}>` : item.parsed_email,
    });
}

export function create_pills(
    $pill_container: JQuery,
    $error_element: JQuery,
    pill_config?: InputPillConfig,
): input_pill.InputPillContainer<EmailPill> {
    const pill_container = input_pill.create({
        $container: $pill_container,
        $error_element,
        pill_config,
        create_item_from_text: create_item_from_email,
        get_text_from_item: get_email_from_item,
        get_display_value_from_item: get_email_from_item,
        allow_comma_in_item_text: true,
        create_pill_on_comma: true,
        split_text_to_form_pills: split_text_to_form_email_pills,
        // This input has no typeahead, so we flag invalid paste.
        shake_on_invalid_paste: true,
        generate_pill_html,
    });
    return pill_container;
}
