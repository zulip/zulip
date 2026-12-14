// Reminders about a message, as in the old web app: POST /reminders
// makes the server send the user a direct message about it at the
// chosen time, and the "Reminders" view lists those not yet sent.

import {api_delete, api_post} from "./api.ts";

export async function create_reminder(
    message_id: number,
    scheduled_delivery_timestamp: number,
    note: string,
): Promise<void> {
    await api_post("reminders", {message_id, scheduled_delivery_timestamp, note});
}

export async function delete_reminder(reminder_id: number): Promise<void> {
    await api_delete(`reminders/${reminder_id}`);
}
