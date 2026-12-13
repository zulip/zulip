import {useEffect, useState} from "react";

import {AddSubscribersButton} from "./AddSubscribersDialog.tsx";
import {initials} from "./Avatar.tsx";
import {ChatHeader} from "./ChatHeader.tsx";
import {Icon} from "./Icon.tsx";
import {channel_name} from "./conversation.ts";
import {format_date_time} from "./format.ts";
import {useAppState} from "./hooks.ts";
import {t} from "./i18n.ts";
import {route_hash} from "./route.ts";
import * as store from "./store.ts";

// The newest messages searched for each of files and links.
const MESSAGE_COUNT = 200;

const FILTERS = [
    {id: "all", label: "files_filter_all"},
    {id: "files", label: "files_filter_files"},
    {id: "links", label: "files_filter_links"},
] as const;
type FilterId = (typeof FILTERS)[number]["id"];

type Item = {
    href: string;
    name: string;
    is_file: boolean;
    message: store.Message;
};

const UPLOADS_PATH = "/user_uploads/";

// The files and links in a message's rendered content, skipping
// mentions, channel links and the like.
function message_items(message: store.Message): Item[] {
    const document = new DOMParser().parseFromString(
        message.content,
        "text/html",
    );
    const items: Item[] = [];
    for (const anchor of document.querySelectorAll<HTMLAnchorElement>(
        "a[href]",
    )) {
        const href = anchor.getAttribute("href") ?? "";
        const is_file = href.startsWith(UPLOADS_PATH);
        if (
            !is_file &&
            !/^https?:\/\//.test(href) &&
            !anchor.classList.contains("message_inline_image")
        ) {
            continue;
        }
        const name = (
            anchor.getAttribute("title") ??
            anchor.textContent ??
            ""
        ).trim();
        items.push({href, name: name === "" ? href : name, is_file, message});
    }
    return items;
}

// The "File & link" tab of a channel: the files and links sent in it,
// newest first.
export function FilesView({stream_id}: {stream_id: number}) {
    const state = useAppState();
    const [items, setItems] = useState<Item[] | undefined>();
    const [failed, setFailed] = useState(false);
    const [filter, setFilter] = useState<FilterId>("all");
    const channel = channel_name(state, stream_id);

    useEffect(() => {
        void (async () => {
            try {
                const channel_narrow = {
                    operator: "channel",
                    operand: stream_id,
                };
                const [with_files, with_links] = await Promise.all([
                    store.fetch_messages(
                        [
                            channel_narrow,
                            {operator: "has", operand: "attachment"},
                        ],
                        MESSAGE_COUNT,
                    ),
                    store.fetch_messages(
                        [channel_narrow, {operator: "has", operand: "link"}],
                        MESSAGE_COUNT,
                    ),
                ]);
                const messages = new Map<number, store.Message>();
                for (const message of [...with_files, ...with_links]) {
                    messages.set(message.id, message);
                }
                setItems(
                    messages
                        .values()
                        .toArray()
                        .toSorted((a, b) => b.id - a.id)
                        .flatMap((message) => message_items(message)),
                );
            } catch {
                setFailed(true);
            }
        })();
    }, [stream_id]);

    const wanted_file = filter === "files";
    const shown = items?.filter(
        (item) => filter === "all" || item.is_file === wanted_file,
    );

    return (
        <section className="moi-panel">
            <ChatHeader
                avatar={
                    <span className="moi-av sm moi-av-group">
                        {initials(channel)}
                    </span>
                }
                title={`# ${channel}`}
                actions={<AddSubscribersButton stream_id={stream_id} />}
                tabs={{stream_id, active: "files"}}
            />
            <div className="moi-topic-filters" role="group">
                {FILTERS.map(({id, label}) => (
                    <button
                        key={id}
                        type="button"
                        className="moi-filter"
                        aria-pressed={filter === id}
                        onClick={() => {
                            setFilter(id);
                        }}
                    >
                        {t(label)}
                    </button>
                ))}
            </div>
            {failed && <div className="moi-empty">{t("load_error")}</div>}
            {!failed && shown === undefined && (
                <div className="moi-empty">{t("loading")}</div>
            )}
            {shown?.length === 0 && (
                <div className="moi-empty">{t("files_empty")}</div>
            )}
            {shown !== undefined && shown.length > 0 && (
                <div className="moi-convs">
                    {shown.map((item, index) => (
                        <div
                            key={`${item.message.id}-${index}`}
                            className="moi-file"
                        >
                            <Icon
                                name={item.is_file ? "clip" : "link"}
                                size={20}
                            />
                            <div className="moi-file-text">
                                <a
                                    className="moi-file-name"
                                    href={item.href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                >
                                    {item.name}
                                </a>
                                <span className="moi-file-meta">
                                    {t("files_sent_by", {
                                        name: item.message.sender_full_name,
                                        time: format_date_time(
                                            item.message.timestamp,
                                        ),
                                    })}
                                </span>
                            </div>
                            <a
                                className="moi-file-open"
                                href={route_hash({
                                    view: "channel",
                                    stream_id,
                                    topic: item.message.subject,
                                })}
                            >
                                {t("files_open_message")}
                            </a>
                        </div>
                    ))}
                </div>
            )}
        </section>
    );
}
