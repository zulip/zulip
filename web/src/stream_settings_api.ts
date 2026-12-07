import {$} from "jquery";
import assert from "minimalistic-assert";

import * as channel from "./channel.ts";
import * as settings_ui from "./settings_ui.ts";
import type {StreamProperties, StreamSubscription} from "./sub_store.ts";
import * as sub_store from "./sub_store.ts";

type WritableStreamProperties = Omit<StreamProperties, "color"> & {color: string | null};

export type SubData = {
    [Property in keyof WritableStreamProperties]: {
        stream_id: number;
        property: Property;
        value: WritableStreamProperties[Property];
    };
}[keyof WritableStreamProperties][];

export function bulk_set_stream_property(sub_data: SubData, $status_element?: JQuery): void {
    const url = "/json/users/me/subscriptions/properties";
    const data = {subscription_data: JSON.stringify(sub_data)};
    if (!$status_element) {
        return void channel.post({
            url,
            data,
            timeout: 10 * 1000,
        });
    }

    settings_ui.do_settings_change(channel.post, url, data, $status_element);
    return undefined;
}

export function set_stream_property(
    sub: StreamSubscription,
    data: {
        [Property in keyof WritableStreamProperties]: {
            property: Property;
            value: WritableStreamProperties[Property];
        };
    }[keyof WritableStreamProperties],
    $status_element?: JQuery,
): void {
    const sub_data = {stream_id: sub.stream_id, ...data};
    bulk_set_stream_property([sub_data], $status_element);
}

export function set_color(stream_id: number, color: string | null): void {
    const sub = sub_store.get(stream_id);
    assert(sub !== undefined);
    set_stream_property(sub, {property: "color", value: color});
}

export function set_default_color(stream_id: number, color: string | null): void {
    settings_ui.do_settings_change(
        channel.patch,
        `/json/streams/${stream_id}`,
        {default_color: JSON.stringify(color)},
        $("#stream_settings .stream_change_property_info"),
    );
}
