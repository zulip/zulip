import type {MouseEvent} from "react";
import {useEffect, useLayoutEffect, useRef, useState} from "react";

import {Icon} from "./Icon.tsx";
import {t} from "./i18n.ts";
import type {Media} from "./lightbox.ts";
import * as lightbox from "./lightbox.ts";

const MIN_ZOOM = 1;
const MAX_ZOOM = 8;

type View = {zoom: number; x: number; y: number};
const DEFAULT_VIEW: View = {zoom: 1, x: 0, y: 0};

// An image that zooms with the mouse wheel or a pinch, and pans by
// dragging when zoomed in, like the old web app's PanZoomControl.
function ZoomImage({
    media,
    view,
    setView,
}: {
    media: Media;
    view: View;
    setView: (update: (view: View) => View) => void;
}) {
    const drag = useRef<{x: number; y: number; pointer_id: number} | undefined>(
        undefined,
    );
    const pointers = useRef(new Map<number, {x: number; y: number}>());
    const pinch_distance = useRef<number | undefined>(undefined);
    const has_size =
        media.preview !== "" &&
        media.original_width_px !== undefined &&
        media.original_height_px !== undefined;
    return (
        <img
            className="moi-lightbox-image"
            src={has_size ? media.preview : media.source}
            {...(has_size && {
                width: media.original_width_px,
                height: media.original_height_px,
                srcSet: `${media.source} ${media.original_width_px}w`,
                sizes: "100vw",
            })}
            alt={media.title}
            draggable={false}
            style={{
                // The srcset makes the browser size the image to the
                // viewport, so this keeps it from growing past its size.
                ...(has_size && {
                    maxWidth: `min(100%, ${media.original_width_px}px)`,
                }),
                transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
                cursor: view.zoom > 1 ? "move" : "zoom-in",
            }}
            onWheel={(event) => {
                const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
                setView((current) => {
                    const zoom = Math.min(
                        MAX_ZOOM,
                        Math.max(MIN_ZOOM, current.zoom * factor),
                    );
                    return zoom === MIN_ZOOM
                        ? DEFAULT_VIEW
                        : {...current, zoom};
                });
            }}
            onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                pointers.current.set(event.pointerId, {
                    x: event.clientX,
                    y: event.clientY,
                });
                drag.current = {
                    x: event.clientX,
                    y: event.clientY,
                    pointer_id: event.pointerId,
                };
            }}
            onPointerMove={(event) => {
                if (!pointers.current.has(event.pointerId)) {
                    return;
                }
                pointers.current.set(event.pointerId, {
                    x: event.clientX,
                    y: event.clientY,
                });
                if (pointers.current.size === 2) {
                    const [a, b] = pointers.current.values().toArray();
                    const distance = Math.hypot(a!.x - b!.x, a!.y - b!.y);
                    if (pinch_distance.current !== undefined) {
                        const factor = distance / pinch_distance.current;
                        setView((current) => ({
                            ...current,
                            zoom: Math.min(
                                MAX_ZOOM,
                                Math.max(MIN_ZOOM, current.zoom * factor),
                            ),
                        }));
                    }
                    pinch_distance.current = distance;
                    return;
                }
                const start = drag.current;
                if (start?.pointer_id !== event.pointerId) {
                    return;
                }
                const dx = event.clientX - start.x;
                const dy = event.clientY - start.y;
                drag.current = {...start, x: event.clientX, y: event.clientY};
                setView((current) =>
                    current.zoom > 1
                        ? {...current, x: current.x + dx, y: current.y + dy}
                        : current,
                );
            }}
            onPointerUp={(event) => {
                pointers.current.delete(event.pointerId);
                pinch_distance.current = undefined;
                drag.current = undefined;
            }}
            onPointerCancel={(event) => {
                pointers.current.delete(event.pointerId);
                pinch_distance.current = undefined;
                drag.current = undefined;
            }}
            onDoubleClick={() => {
                setView((current) =>
                    current.zoom > 1 ? DEFAULT_VIEW : {...current, zoom: 2},
                );
            }}
        />
    );
}

function Player({media}: {media: Media}) {
    if (media.type === "inline-video") {
        return (
            <video
                className="moi-lightbox-video"
                src={media.source}
                controls
                autoPlay
            />
        );
    }
    return (
        <iframe
            className="moi-lightbox-embed"
            title={media.title}
            src={media.source}
            sandbox="allow-forms allow-modals allow-orientation-lock allow-pointer-lock allow-popups allow-popups-to-escape-sandbox allow-presentation allow-same-origin allow-scripts"
            allowFullScreen
        />
    );
}

function Thumbnail({media}: {media: Media}) {
    if (media.type === "inline-video") {
        return <video src={media.source} preload="metadata" muted />;
    }
    return <img src={media.preview || media.source} alt="" />;
}

export function Lightbox() {
    const state = lightbox.useLightbox();
    const [view, setView] = useState(DEFAULT_VIEW);
    const dialog_ref = useRef<HTMLDialogElement>(null);
    const selected_ref = useRef<HTMLButtonElement>(null);
    const close_ref = useRef<HTMLButtonElement>(null);
    const index = state?.index;
    useEffect(() => {
        setView(DEFAULT_VIEW);
        selected_ref.current?.scrollIntoView({
            block: "nearest",
            inline: "nearest",
        });
    }, [index]);
    const is_open = state !== undefined;
    useLayoutEffect(() => {
        if (is_open) {
            dialog_ref.current?.showModal();
            close_ref.current?.focus();
        }
    }, [is_open]);
    if (state === undefined) {
        return null;
    }
    const media = state.items[state.index]!;
    const download = lightbox.download_url(media);
    const has_description =
        media.type === "image" || media.type === "inline-video";
    const close_on_backdrop = (event: MouseEvent): void => {
        if (event.target === event.currentTarget) {
            lightbox.close();
        }
    };
    return (
        <dialog
            ref={dialog_ref}
            className="moi-lightbox"
            aria-label={media.title}
            onCancel={(event) => {
                event.preventDefault();
                lightbox.close();
            }}
            onKeyDown={(event) => {
                if (event.key === "ArrowLeft") {
                    lightbox.show_index(state.index - 1);
                } else if (event.key === "ArrowRight") {
                    lightbox.show_index(state.index + 1);
                }
            }}
        >
            <div className="moi-lightbox-bar" onClick={close_on_backdrop}>
                <div className="moi-lightbox-description">
                    {has_description && (
                        <>
                            <div
                                className="moi-lightbox-title"
                                title={media.title}
                            >
                                {media.title}
                            </div>
                            {media.sender !== undefined && (
                                <div className="moi-lightbox-sender">
                                    {media.sender}
                                </div>
                            )}
                        </>
                    )}
                </div>
                {media.type === "image" && (
                    <button
                        type="button"
                        className="moi-lightbox-action"
                        disabled={
                            view.zoom === 1 && view.x === 0 && view.y === 0
                        }
                        onClick={() => {
                            setView(DEFAULT_VIEW);
                        }}
                    >
                        {t("reset_zoom")}
                    </button>
                )}
                <a
                    className="moi-lightbox-action"
                    href={media.url}
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    <Icon name="external" size={16} />
                    {t("open")}
                </a>
                {download !== undefined && (
                    <a className="moi-lightbox-action" href={download} download>
                        <Icon name="download" size={16} />
                        {t("download")}
                    </a>
                )}
                <button
                    type="button"
                    className="moi-lightbox-close"
                    ref={close_ref}
                    aria-label={t("close")}
                    title={t("close")}
                    onClick={() => {
                        lightbox.close();
                    }}
                >
                    <Icon name="x" />
                </button>
            </div>
            <div className="moi-lightbox-stage" onClick={close_on_backdrop}>
                {media.type === "image" ? (
                    <ZoomImage
                        key={state.index}
                        media={media}
                        view={view}
                        setView={setView}
                    />
                ) : (
                    <Player key={state.index} media={media} />
                )}
            </div>
            {state.items.length > 1 && (
                <div className="moi-lightbox-nav" onClick={close_on_backdrop}>
                    <button
                        type="button"
                        className="moi-lightbox-arrow"
                        aria-label={t("previous")}
                        disabled={state.index === 0}
                        onClick={() => {
                            lightbox.show_index(state.index - 1);
                        }}
                    >
                        <Icon name="back" />
                    </button>
                    <div className="moi-lightbox-list">
                        {state.items.map((item, item_index) => (
                            <button
                                key={item_index}
                                ref={
                                    item_index === state.index
                                        ? selected_ref
                                        : undefined
                                }
                                type="button"
                                className={
                                    item_index === state.index
                                        ? "moi-lightbox-thumb selected"
                                        : "moi-lightbox-thumb"
                                }
                                aria-label={item.title}
                                aria-current={item_index === state.index}
                                onClick={() => {
                                    lightbox.show_index(item_index);
                                }}
                            >
                                <Thumbnail media={item} />
                            </button>
                        ))}
                    </div>
                    <button
                        type="button"
                        className="moi-lightbox-arrow"
                        aria-label={t("next")}
                        disabled={state.index === state.items.length - 1}
                        onClick={() => {
                            lightbox.show_index(state.index + 1);
                        }}
                    >
                        <Icon name="forward" />
                    </button>
                </div>
            )}
        </dialog>
    );
}
