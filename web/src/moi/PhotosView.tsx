import {useEffect, useState} from "react";

import {ChatHeader} from "./ChatHeader.tsx";
import {Icon} from "./Icon.tsx";
import {channel_name, conversation_route, topic_name} from "./conversation.ts";
import {format_date_time} from "./format.ts";
import {useAppState, user_names} from "./hooks.ts";
import {t} from "./i18n.ts";
import type {Media} from "./lightbox.ts";
import {open_items, parse_media} from "./lightbox.ts";
import {postprocess_content} from "./postprocess_content.ts";
import {route_hash} from "./route.ts";
import * as store from "./store.ts";

// The newest messages with images searched.
const MESSAGE_COUNT = 500;

const IMAGE_SELECTOR =
    ".message-media-inline-image img, .message-media-preview-image img";

type Photo = {
    media: Media;
    message: store.Message;
    // Where it was sent, by name, which the filter also matches.
    place: string;
};

// The rail's "Ảnh" view: the images in every conversation the user
// can see, newest first, to find one without remembering where it was
// sent.
export function PhotosView() {
    const state = useAppState();
    const [photos, setPhotos] = useState<Photo[] | undefined>();
    const [failed, setFailed] = useState(false);
    const [query, setQuery] = useState("");

    useEffect(() => {
        void (async () => {
            try {
                const messages = await store.fetch_messages(
                    [{operator: "has", operand: "image"}],
                    MESSAGE_COUNT,
                );
                setPhotos(
                    messages
                        .toSorted((a, b) => b.id - a.id)
                        .flatMap((message) => {
                            const conversation = store.message_conversation(
                                message,
                                state.user_id,
                            );
                            const place =
                                conversation.type === "channel"
                                    ? `#${channel_name(state, conversation.stream_id)} › ${topic_name(conversation.topic)}`
                                    : user_names(state, conversation.user_ids);
                            // The images, as the message list shows them.
                            const document = new DOMParser().parseFromString(
                                postprocess_content(
                                    message.content,
                                    state.media,
                                ),
                                "text/html",
                            );
                            return [
                                ...document.querySelectorAll(IMAGE_SELECTOR),
                            ].map((image) => ({
                                media: parse_media(
                                    image,
                                    message.sender_full_name,
                                ),
                                message,
                                place,
                            }));
                        }),
                );
            } catch {
                setFailed(true);
            }
        })();
        // Loaded once; new images show when the view is opened again.
    }, []);

    const words = query.trim().toLowerCase();
    const shown = photos?.filter(
        (photo) =>
            words === "" ||
            [photo.media.title, photo.message.sender_full_name, photo.place]
                .join(" ")
                .toLowerCase()
                .includes(words),
    );

    return (
        <section className="moi-panel">
            <ChatHeader
                avatar={
                    <span className="moi-av sm moi-av-group">
                        <Icon name="image" size={18} />
                    </span>
                }
                title={t("photos")}
                subtitle={t("photos_description")}
            />
            <div className="moi-photos-filter">
                <input
                    className="moi-widget-input"
                    type="search"
                    placeholder={t("photos_filter")}
                    aria-label={t("photos_filter")}
                    value={query}
                    onChange={(event) => {
                        setQuery(event.target.value);
                    }}
                />
            </div>
            {failed && <div className="moi-empty">{t("load_error")}</div>}
            {!failed && shown === undefined && (
                <div className="moi-empty">{t("loading")}</div>
            )}
            {shown?.length === 0 && (
                <div className="moi-empty">{t("photos_empty")}</div>
            )}
            {shown !== undefined && shown.length > 0 && (
                <div className="moi-photos">
                    {shown.map((photo, index) => (
                        <figure
                            key={`${photo.message.id}-${index}`}
                            className="moi-photo"
                        >
                            <button
                                type="button"
                                className="moi-photo-image"
                                aria-label={photo.media.title}
                                title={photo.media.title}
                                onClick={() => {
                                    open_items(
                                        shown.map((item) => item.media),
                                        index,
                                    );
                                }}
                            >
                                <img
                                    src={photo.media.preview}
                                    alt=""
                                    loading="lazy"
                                />
                            </button>
                            <figcaption>
                                <a
                                    className="moi-photo-place"
                                    href={route_hash(
                                        conversation_route(
                                            store.message_conversation(
                                                photo.message,
                                                state.user_id,
                                            ),
                                        ),
                                    )}
                                >
                                    {photo.place}
                                </a>
                                <span className="moi-photo-meta">
                                    {t("files_sent_by", {
                                        name: photo.message.sender_full_name,
                                        time: format_date_time(
                                            photo.message.timestamp,
                                        ),
                                    })}
                                </span>
                            </figcaption>
                        </figure>
                    ))}
                </div>
            )}
        </section>
    );
}
