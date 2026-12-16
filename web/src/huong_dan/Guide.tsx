import type {ReactNode} from "react";
import {Fragment, useEffect, useSyncExternalStore} from "react";

import {Icon} from "../moi/Icon.tsx";

import type {Block, Group, Topic} from "./content.ts";

// Renders **bold** and `keys` in the guide's text.
function inline(text: string): ReactNode[] {
    return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, index) => {
        if (part.startsWith("**") && part.endsWith("**")) {
            return <strong key={index}>{part.slice(2, -2)}</strong>;
        }
        if (part.startsWith("`") && part.endsWith("`") && part.length > 1) {
            return (
                <kbd key={index} className="hd-key">
                    {part.slice(1, -1)}
                </kbd>
            );
        }
        return <Fragment key={index}>{part}</Fragment>;
    });
}

function GuideBlock({block}: {block: Block}) {
    switch (block.type) {
        case "text":
            return <p>{inline(block.text)}</p>;
        case "steps":
            return (
                <ol className="hd-steps">
                    {block.items.map((item) => (
                        <li key={item}>{inline(item)}</li>
                    ))}
                </ol>
            );
        case "list":
            return (
                <ul className="hd-list">
                    {block.items.map((item) => (
                        <li key={item}>{inline(item)}</li>
                    ))}
                </ul>
            );
        case "image":
            return (
                <figure className="hd-figure">
                    <img src={block.src} alt={block.alt} loading="lazy" />
                </figure>
            );
        case "tip":
            return (
                <p className="hd-tip">
                    <strong>Mẹo: </strong>
                    {inline(block.text)}
                </p>
            );
        case "table":
            return (
                <div className="hd-table-wrap">
                    <table className="hd-table">
                        <thead>
                            <tr>
                                <th>{block.head[0]}</th>
                                <th>{block.head[1]}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {block.rows.map(([first, second]) => (
                                <tr key={first}>
                                    <td>{inline(first)}</td>
                                    <td>{inline(second)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            );
    }
}

function TopicList({
    groups,
    current,
}: {
    groups: Group[];
    current: Topic | undefined;
}) {
    return (
        <nav className="hd-nav" aria-label="Danh sách hướng dẫn">
            {groups.map((group) => (
                <Fragment key={group.title}>
                    <h2 className="hd-section">{group.title}</h2>
                    {group.topics.map((topic) => (
                        <a
                            key={topic.id}
                            className={`hd-row${topic === current ? " active" : ""}`}
                            href={`#${topic.id}`}
                            aria-current={
                                topic === current ? "page" : undefined
                            }
                        >
                            <Icon name={topic.icon} />
                            <span className="hd-row-text">
                                <span className="hd-row-title">
                                    {topic.title}
                                </span>
                                <span className="hd-row-summary">
                                    {topic.summary}
                                </span>
                            </span>
                        </a>
                    ))}
                </Fragment>
            ))}
        </nav>
    );
}

function subscribe_hash(listener: () => void): () => void {
    window.addEventListener("hashchange", listener);
    return () => {
        window.removeEventListener("hashchange", listener);
    };
}

// A guide's topics, listed beside the open one; /huong-dan and the
// permissions page at /pq/ both show theirs this way.
export function Guide({
    groups,
    title,
    intro,
}: {
    groups: Group[];
    title: string;
    intro: string;
}) {
    const topics = groups.flatMap((group) => group.topics);
    const hash = useSyncExternalStore(
        subscribe_hash,
        () => window.location.hash,
    );
    const current = topics.find((topic) => `#${topic.id}` === hash);
    const index = current === undefined ? -1 : topics.indexOf(current);
    const previous = index > 0 ? topics[index - 1] : undefined;
    const next = index === -1 ? undefined : topics[index + 1];

    useEffect(() => {
        document.title =
            current === undefined
                ? `${title} - Uway Chat`
                : `${current.title} - ${title} Uway Chat`;
        window.scrollTo(0, 0);
        document.querySelector(".hd-main")?.scrollTo(0, 0);
    }, [current, title]);

    // On a phone, the list of topics is its own screen, shown when no
    // topic is open.
    return (
        <div className={`hd-app${current === undefined ? " hd-home" : ""}`}>
            <aside className="hd-side">
                <a className="hd-brand" href="#">
                    <span className="hd-logo">U</span>
                    <span>
                        Uway Chat
                        <span className="hd-brand-sub">{title}</span>
                    </span>
                </a>
                <TopicList groups={groups} current={current} />
            </aside>
            <main className="hd-main">
                {current === undefined ? (
                    <article className="hd-article">
                        <h1>{title} Uway Chat</h1>
                        <p>{intro}</p>
                        <p>
                            Bắt đầu với{" "}
                            <a className="hd-link" href={`#${topics[0]!.id}`}>
                                {topics[0]!.title}
                            </a>
                            .
                        </p>
                    </article>
                ) : (
                    <article className="hd-article">
                        <a className="hd-back" href="#">
                            ‹ Tất cả hướng dẫn
                        </a>
                        <h1>{current.title}</h1>
                        <p className="hd-summary">{current.summary}</p>
                        {current.blocks.map((block, block_index) => (
                            // The blocks of a topic never change order.
                            <GuideBlock key={block_index} block={block} />
                        ))}
                        <nav className="hd-pager" aria-label="Chuyển mục">
                            {previous !== undefined && (
                                <a
                                    className="hd-pager-link"
                                    href={`#${previous.id}`}
                                >
                                    <small>Mục trước</small>
                                    {previous.title}
                                </a>
                            )}
                            {next !== undefined && (
                                <a
                                    className="hd-pager-link next"
                                    href={`#${next.id}`}
                                >
                                    <small>Mục tiếp theo</small>
                                    {next.title}
                                </a>
                            )}
                        </nav>
                    </article>
                )}
            </main>
        </div>
    );
}
