import {useState} from "react";

import {Avatar, initials} from "./Avatar.tsx";
import {Icon} from "./Icon.tsx";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import type {PickedItem} from "./people_picker.ts";
import {group_member_ids, item_key, suggestions} from "./people_picker.ts";
import type {State} from "./store.ts";
import * as store from "./store.ts";

function ItemLabel({state, item}: {state: State; item: PickedItem}) {
    switch (item.type) {
        case "user": {
            const user = state.users.get(item.user_id);
            const name = user?.full_name ?? "";
            return (
                <>
                    <Avatar
                        user_id={item.user_id}
                        name={name}
                        url={user?.avatar_url ?? null}
                        size="xs"
                    />
                    {item.user_id === state.user_id
                        ? t("name_you", {name})
                        : name}
                </>
            );
        }
        case "group": {
            const name =
                state.user_groups.find(({id}) => id === item.group_id)?.name ??
                "";
            return (
                <>
                    <span className="moi-av xs moi-av-group">
                        {initials(name)}
                    </span>
                    {t("picker_group", {
                        name,
                        count: group_member_ids(state, item.group_id).length,
                    })}
                </>
            );
        }
        case "channel": {
            const name =
                state.subscriptions.find(
                    ({stream_id}) => stream_id === item.stream_id,
                )?.name ?? "";
            return (
                <>
                    <span className="moi-av xs moi-av-group">
                        {initials(name)}
                    </span>
                    {item.user_ids.length > 0
                        ? t("picker_channel", {
                              name,
                              count: item.user_ids.length,
                          })
                        : `#${name}`}
                </>
            );
        }
    }
}

// Pills for the chosen people, user groups and channels, and a text
// box that suggests more. `fixed_user_id` has a pill that can't be
// removed; `existing` are users shown as already added.
export function PeoplePicker({
    picked,
    on_change,
    with_channels,
    fixed_user_id,
    existing,
    placeholder,
}: {
    picked: PickedItem[];
    on_change: (picked: PickedItem[]) => void;
    with_channels: boolean;
    fixed_user_id?: number;
    existing?: Set<number>;
    placeholder: string;
}) {
    const state = useAppState();
    const [query, setQuery] = useState("");
    const [highlighted, setHighlighted] = useState(0);
    const [focused, setFocused] = useState(false);
    const options = suggestions(
        state,
        query.trim(),
        fixed_user_id === undefined
            ? picked
            : [...picked, {type: "user", user_id: fixed_user_id}],
        with_channels,
    );
    const is_existing = (item: PickedItem): boolean =>
        item.type === "user" && existing?.has(item.user_id) === true;

    async function pick(item: PickedItem): Promise<void> {
        if (is_existing(item)) {
            return;
        }
        setQuery("");
        setHighlighted(0);
        if (item.type !== "channel") {
            on_change([...picked, item]);
            return;
        }
        const user_ids = await store.fetch_subscribers(item.stream_id);
        on_change([...picked, {...item, user_ids}]);
    }

    function remove(item: PickedItem): void {
        on_change(picked.filter((other) => item_key(other) !== item_key(item)));
    }

    return (
        <div>
            <div className="moi-picker">
                {fixed_user_id !== undefined && (
                    <span className="moi-pill">
                        <ItemLabel
                            state={state}
                            item={{type: "user", user_id: fixed_user_id}}
                        />
                    </span>
                )}
                {picked.map((item) => (
                    <span key={item_key(item)} className="moi-pill">
                        <ItemLabel state={state} item={item} />
                        <button
                            type="button"
                            className="moi-pill-remove"
                            aria-label={t("remove")}
                            onClick={() => {
                                remove(item);
                            }}
                        >
                            <Icon name="x" size={12} />
                        </button>
                    </span>
                ))}
                <input
                    type="text"
                    className="moi-picker-input"
                    value={query}
                    placeholder={placeholder}
                    aria-label={placeholder}
                    aria-autocomplete="list"
                    onFocus={() => {
                        setFocused(true);
                    }}
                    onBlur={() => {
                        setFocused(false);
                    }}
                    onChange={(event) => {
                        setQuery(event.target.value);
                        setHighlighted(0);
                    }}
                    onKeyDown={(event) => {
                        switch (event.key) {
                            case "ArrowDown":
                                event.preventDefault();
                                setHighlighted(
                                    Math.min(
                                        highlighted + 1,
                                        options.length - 1,
                                    ),
                                );
                                break;
                            case "ArrowUp":
                                event.preventDefault();
                                setHighlighted(Math.max(highlighted - 1, 0));
                                break;
                            case "Enter": {
                                const option = options[highlighted];
                                if (
                                    option !== undefined &&
                                    query.trim() !== ""
                                ) {
                                    event.preventDefault();
                                    void pick(option);
                                }
                                break;
                            }
                            case "Backspace":
                                if (query === "" && picked.length > 0) {
                                    remove(picked.at(-1)!);
                                }
                                break;
                        }
                    }}
                />
            </div>
            {(focused || query !== "") && options.length > 0 && (
                <div className="moi-picker-options" role="listbox">
                    {options.map((option, index) => (
                        <button
                            key={item_key(option)}
                            type="button"
                            role="option"
                            aria-selected={index === highlighted}
                            disabled={is_existing(option)}
                            className="moi-picker-option"
                            // Keeps the focus in the text box.
                            onMouseDown={(event) => {
                                event.preventDefault();
                            }}
                            onClick={() => {
                                void pick(option);
                            }}
                        >
                            <ItemLabel state={state} item={option} />
                            <small>
                                {is_existing(option)
                                    ? t("picker_already_added")
                                    : option.type === "user"
                                      ? state.users.get(option.user_id)?.email
                                      : t("picker_add_all")}
                            </small>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
