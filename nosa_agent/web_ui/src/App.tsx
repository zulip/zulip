import {useCallback, useEffect, useRef, useState} from "react";

import type {Board, Me, Person} from "./api";
import {ApiError, get_boards, get_me, get_people} from "./api";
import {BoardPage} from "./BoardPage";
import {MyTasks} from "./MyTasks";
import {NotificationSettings} from "./NotificationSettings";
import {Avatar} from "./ui";
import type {Route} from "./route";
import {
    EMPTY_FILTERS,
    moved_settings_url,
    parse_route,
    route_hash,
} from "./route";

function use_route(): [Route, (route: Route) => void] {
    const [route, set_route] = useState(() =>
        parse_route(window.location.hash),
    );
    useEffect(() => {
        function on_hash_change(): void {
            const moved = moved_settings_url(window.location.hash);
            if (moved !== undefined) {
                window.location.replace(moved);
                return;
            }
            set_route(parse_route(window.location.hash));
        }
        window.addEventListener("hashchange", on_hash_change);
        return () => {
            window.removeEventListener("hashchange", on_hash_change);
        };
    }, []);
    const navigate = useCallback((next: Route) => {
        const hash = route_hash(next);
        if (hash !== window.location.hash) {
            // Typing in the search box should not add history entries.
            const replace =
                next.filters.q !== parse_route(window.location.hash).filters.q;
            if (replace) {
                window.history.replaceState(null, "", hash);
            } else {
                window.history.pushState(null, "", hash);
            }
        }
        set_route(next);
    }, []);
    return [route, navigate];
}

const RAIL_LINKS = [
    {
        href: "/moi/#inbox",
        label: "Hộp thư",
        icon: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
    },
    {
        href: "/moi/#feed",
        label: "Chat",
        icon: "M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.5A8 8 0 1 1 21 12z",
    },
    {
        href: "/moi/#my-tasks",
        label: "Việc tôi",
        icon: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2",
    },
    {
        href: "#/",
        label: "Bảng việc",
        icon: "M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z",
        current: true,
    },
];

const SETTINGS_ICON =
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z";

// Zulip's roles for administrators and guests; owners have a lower one.
const ADMIN_ROLE = 200;
const GUEST_ROLE = 600;

// The settings menu of Uway Chat at /moi/, with the same links.
function settings_links(role: number): {href: string; label: string}[] {
    const links = [
        {href: "/cai-dat/#settings/profile", label: "Cài đặt cá nhân"},
    ];
    if (role !== GUEST_ROLE) {
        links.push(
            {href: "/cai-dat/#channels/subscribed", label: "Quản lý nhóm"},
            {href: "/cai-dat/#groups/your", label: "Quản lý tổ"},
        );
    }
    if (role <= ADMIN_ROLE) {
        links.push(
            {href: "/cai-dat/#organization/users", label: "Người dùng"},
            {
                href: "/cai-dat/#organization/organization-profile",
                label: "Cài đặt tổ chức",
            },
        );
    }
    links.push({href: "/moi/#cai-dat", label: "Mở rộng"});
    return links;
}

// The green bar at the left edge of Uway Chat at /moi/, so that
// moving between the chat and the task boards keeps it in place: the
// apps, then the settings menu and the user's avatar.
function Rail({me, person}: {me: Me; person: Person | undefined}) {
    const [settings_open, set_settings_open] = useState(false);
    const settings_ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!settings_open) return undefined;
        function on_click(event: MouseEvent): void {
            if (!settings_ref.current?.contains(event.target as Node)) {
                set_settings_open(false);
            }
        }
        function on_key(event: KeyboardEvent): void {
            if (event.key === "Escape") set_settings_open(false);
        }
        document.addEventListener("click", on_click);
        document.addEventListener("keydown", on_key);
        return () => {
            document.removeEventListener("click", on_click);
            document.removeEventListener("keydown", on_key);
        };
    }, [settings_open]);

    return (
        <nav className="rail" aria-label="Ứng dụng">
            <img
                className="rail-logo"
                src="/static/images/nosa/uway-icon.svg"
                alt="Uway Chat"
                width={40}
                height={40}
            />
            {RAIL_LINKS.map((link) => (
                <a
                    key={link.href}
                    href={link.href}
                    className="rail-link"
                    aria-current={link.current ? "page" : undefined}
                >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d={link.icon} />
                    </svg>
                    {link.label}
                </a>
            ))}
            <div className="rail-settings" ref={settings_ref}>
                <button
                    type="button"
                    className="rail-icon-button"
                    aria-label="Cài đặt"
                    title="Cài đặt"
                    aria-expanded={settings_open}
                    onClick={() => {
                        set_settings_open(!settings_open);
                    }}
                >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d={SETTINGS_ICON} />
                    </svg>
                </button>
                {settings_open && (
                    <div className="rail-menu" role="menu">
                        {settings_links(me.role).map((link) => (
                            <a
                                key={link.href}
                                href={link.href}
                                className="rail-menu-item"
                                role="menuitem"
                            >
                                {link.label}
                            </a>
                        ))}
                        <hr className="rail-menu-separator" />
                        <a
                            href="/huong-dan"
                            target="_blank"
                            rel="noopener"
                            className="rail-menu-item"
                            role="menuitem"
                        >
                            Hướng dẫn sử dụng
                        </a>
                        <a
                            href="https://uway.asia"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="rail-menu-item"
                            role="menuitem"
                        >
                            Về Uway Chat
                        </a>
                        <form action="/accounts/logout/" method="post">
                            <input
                                type="hidden"
                                name="csrfmiddlewaretoken"
                                value={me.csrf_token}
                            />
                            <button
                                type="submit"
                                className="rail-menu-item"
                                role="menuitem"
                            >
                                Đăng xuất
                            </button>
                        </form>
                    </div>
                )}
            </div>
            <a className="rail-me" href="/moi/#me" title={person?.full_name}>
                <Avatar person={person} size={36} />
            </a>
        </nav>
    );
}

export function App() {
    const [route, navigate] = use_route();
    const [me, set_me] = useState<Me | null>(null);
    const [people, set_people] = useState<Map<number, Person>>(new Map());
    const [boards, set_boards] = useState<Board[]>([]);
    const [error, set_error] = useState("");
    const [menu_open, set_menu_open] = useState(false);

    useEffect(() => {
        get_me()
            .then(async (user) => {
                set_me(user);
                const [all_people, all_boards] = await Promise.all([
                    get_people(),
                    get_boards(),
                ]);
                set_people(
                    new Map(
                        all_people.map((person) => [person.user_id, person]),
                    ),
                );
                set_boards(all_boards);
            })
            .catch((error: unknown) => {
                if (!(error instanceof ApiError && error.status === 401)) {
                    set_error(
                        "Không kết nối được ứng dụng Việc. Hãy tải lại trang.",
                    );
                }
            });
    }, []);

    useEffect(() => {
        set_menu_open(false);
    }, [route.board_id]);

    if (error) return <p className="page-error">{error}</p>;
    if (me === null) return <p className="loading">Đang tải…</p>;

    const current_board = boards.find((board) => board.id === route.board_id);
    const active_boards = boards.filter((board) => !board.archived);
    const archived_boards = boards.filter((board) => board.archived);

    function board_link(board: Board) {
        return (
            <li key={board.id}>
                <a
                    href={`#/board/${board.id}`}
                    aria-current={
                        board.id === route.board_id ? "page" : undefined
                    }
                    onClick={(event) => {
                        event.preventDefault();
                        navigate({
                            board_id: board.id,
                            view: route.view,
                            filters: EMPTY_FILTERS,
                            task_id: null,
                        });
                    }}
                >
                    <span aria-hidden="true">#</span> {board.name}
                </a>
            </li>
        );
    }

    return (
        <div className="shell">
            <Rail me={me} person={people.get(me.user_id)} />
            <div className="app">
                <header className="topbar">
                    <img
                        className="brand-logo"
                        src="/static/images/nosa/uway-icon.svg"
                        alt="Uway Chat"
                        width={28}
                        height={28}
                    />
                    <nav className="app-switch" aria-label="Ứng dụng">
                        <a href="/">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
                            </svg>
                            Chat
                        </a>
                        <a href="#/" aria-current="page">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <rect
                                    x="3"
                                    y="3"
                                    width="18"
                                    height="18"
                                    rx="3"
                                />
                                <path d="m8 12 3 3 5-6" />
                            </svg>
                            Việc
                        </a>
                    </nav>
                    <button
                        type="button"
                        className="menu-button"
                        aria-expanded={menu_open}
                        aria-controls="board-nav"
                        onClick={() => {
                            set_menu_open(!menu_open);
                        }}
                    >
                        {current_board
                            ? `# ${current_board.name}`
                            : "Việc của tôi"}{" "}
                        ▾
                    </button>
                    <span className="me">{me.full_name}</span>
                    <NotificationSettings />
                </header>
                <div className="layout">
                    <nav
                        id="board-nav"
                        className={`sidebar${menu_open ? " open" : ""}`}
                        aria-label="Bảng việc"
                    >
                        <ul>
                            <li className="my-tasks-item">
                                <a
                                    href="#/"
                                    className="my-tasks-link"
                                    aria-current={
                                        route.board_id === null
                                            ? "page"
                                            : undefined
                                    }
                                    onClick={(event) => {
                                        event.preventDefault();
                                        navigate({
                                            board_id: null,
                                            view: "kanban",
                                            filters: EMPTY_FILTERS,
                                            task_id: null,
                                        });
                                    }}
                                >
                                    Việc của tôi
                                </a>
                            </li>
                        </ul>
                        <h2>Nhóm</h2>
                        {active_boards.length === 0 && (
                            <p className="sidebar-empty">
                                Chưa có bảng. Bảng của một nhóm được tạo khi
                                giao việc đầu tiên trong nhóm đó.
                            </p>
                        )}
                        <ul>{active_boards.map(board_link)}</ul>
                        {archived_boards.length > 0 && (
                            <>
                                <h2>Đã lưu trữ</h2>
                                <ul>{archived_boards.map(board_link)}</ul>
                            </>
                        )}
                        {/* On computers, in the rail's settings menu. */}
                        <h2 className="phone-only">Tổ chức</h2>
                        <ul className="phone-only">
                            <li>
                                <a href="/moi/#cai-dat/trang-thai">
                                    Trạng thái công việc
                                </a>
                            </li>
                            <li>
                                <a href="/moi/#cai-dat/ai">Cài đặt AI</a>
                            </li>
                        </ul>
                    </nav>
                    <main className="content">
                        {route.board_id === null ? (
                            <MyTasks
                                boards={boards}
                                people={people}
                                navigate={navigate}
                            />
                        ) : (
                            <BoardPage
                                key={route.board_id}
                                me={me}
                                route={{...route, board_id: route.board_id}}
                                people={people}
                                navigate={navigate}
                            />
                        )}
                    </main>
                </div>
            </div>
        </div>
    );
}
