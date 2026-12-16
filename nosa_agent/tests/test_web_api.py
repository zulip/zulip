import asyncio
import dataclasses
import re
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI, Request, Response
from fastapi.testclient import TestClient
from sqlalchemy import Connection

from nosa_agent.ai import AIService, SecretBox
from nosa_agent.domain import TaskService, TaskSnapshot
from nosa_agent.events import TaskChange, TaskChangeHub
from nosa_agent.web_api.app import API_PREFIX, PersonOut, create_app, server_sent_events
from nosa_agent.web_api.auth import ZulipSessionAuthenticator

SITE = "http://zulip.test"
STREAM = 10
SECRET_STREAM = 20
ALICE = 1
BOB = 2
ADMIN = 3
MODERATOR = 5
SESSIONS = {
    "alice-session": ALICE,
    "bob-session": BOB,
    "admin-session": ADMIN,
    "moderator-session": MODERATOR,
}
ROLES = {ADMIN: 200}
CSRF = "csrf-secret"
AI_KEY = "sk-test-0123456789abcd"
PEOPLE = [
    PersonOut(user_id=ALICE, full_name="Nguyễn Lan", avatar_url=None),
    PersonOut(user_id=BOB, full_name="Trần Minh", avatar_url="/avatar/2"),
    PersonOut(user_id=29, full_name="Trợ lý", avatar_url=None, is_bot=True),
]


class FakeAccess:
    def can_view_stream(self, user_id: int, stream_id: int) -> bool:
        return stream_id == STREAM or user_id == BOB

    def is_moderator(self, user_id: int) -> bool:
        return user_id == MODERATOR


def fake_zulip(request: httpx.Request) -> httpx.Response:
    """Zulip's GET /json/users/me, knowing the sessions in SESSIONS."""
    assert request.url == f"{SITE}/json/users/me"
    cookie = request.headers.get("cookie", "")
    match = re.fullmatch(r"(?:__Host-)?sessionid=(.+)", cookie)
    user_id = SESSIONS.get(match.group(1)) if match else None
    if user_id is None:
        return httpx.Response(401, json={"result": "error", "code": "UNAUTHORIZED"})
    return httpx.Response(
        200,
        json={
            "result": "success",
            "user_id": user_id,
            "full_name": "Alice",
            "role": ROLES.get(user_id, 400),
        },
    )


def fake_ai_provider(request: httpx.Request) -> httpx.Response:
    """An OpenAI-compatible provider that only accepts AI_KEY."""
    if request.headers.get("authorization") != f"Bearer {AI_KEY}":
        return httpx.Response(401, json={"error": {"message": "Incorrect API key"}})
    return httpx.Response(200, json={"choices": [{"message": {"content": "OK"}}]})


@pytest.fixture
def service(connection: Connection) -> TaskService:
    return TaskService(connection, FakeAccess())


@pytest.fixture
def hub() -> TaskChangeHub:
    return TaskChangeHub(FakeAccess())


@pytest.fixture
def client(connection: Connection, hub: TaskChangeHub) -> TestClient:
    @contextmanager
    def transaction() -> Iterator[Connection]:
        with connection.begin_nested():
            yield connection

    authenticator = ZulipSessionAuthenticator(
        SITE, httpx.Client(transport=httpx.MockTransport(fake_zulip))
    )
    app = create_app(
        authenticator,
        transaction=transaction,
        access=FakeAccess(),
        hub=hub,
        people=lambda: PEOPLE,
        ai=AIService(
            transaction,
            SecretBox("test-secret"),
            httpx.Client(transport=httpx.MockTransport(fake_ai_provider)),
        ),
    )
    return TestClient(app, base_url="http://chat.test")


def log_in(client: TestClient, session: str = "alice-session") -> None:
    client.cookies.set("sessionid", session)
    client.cookies.set("csrftoken", CSRF)


def make_task(service: TaskService, stream_id: int, title: str = "Gửi báo giá") -> TaskSnapshot:
    board_id = service.get_or_create_stream_board(BOB, stream_id, "Bảng")
    task, _ = service.create_task(
        BOB, board_id=board_id, title=title, home_stream_id=stream_id, assignee_zulip_id=BOB
    )
    return task


def test_every_route_requires_a_session(client: TestClient) -> None:
    """AT-E2-03."""
    assert isinstance(client.app, FastAPI)
    endpoints = [
        (method.upper(), path)
        for path, operations in client.app.openapi()["paths"].items()
        for method in operations
    ]
    assert len(endpoints) >= 5
    endpoints.append(("GET", f"{API_PREFIX}/openapi.json"))
    for method, template in endpoints:
        assert template.startswith(API_PREFIX)
        path = re.sub(r"\{[^}]+\}", "1", template)
        for cookies in ({}, {"sessionid": "expired"}):
            client.cookies.clear()
            for name, value in cookies.items():
                client.cookies.set(name, value)
            response = client.request(method, path, json={"expected_version": 1})
            assert response.status_code == 401, (method, path, cookies)
            assert response.json() == {"code": "UNAUTHORIZED", "msg": "Not logged in"}

    # FastAPI's unauthenticated documentation pages are turned off.
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404


def test_production_cookie_names(client: TestClient) -> None:
    client.cookies.set("__Host-sessionid", "alice-session")
    client.cookies.set("__Host-csrftoken", CSRF)
    response = client.get(f"{API_PREFIX}/me")
    assert response.status_code == 200
    assert response.json() == {
        "user_id": ALICE,
        "full_name": "Alice",
        "role": 400,
        "csrf_token": CSRF,
    }


def test_task_in_invisible_channel_is_not_found(client: TestClient, service: TaskService) -> None:
    """AT-E2-04: the answer is the same as for a task that does not exist."""
    secret = make_task(service, SECRET_STREAM)
    log_in(client)
    response = client.get(f"{API_PREFIX}/tasks/{secret.id}")
    missing = client.get(f"{API_PREFIX}/tasks/{secret.id + 1000}")
    assert response.status_code == missing.status_code == 404
    assert response.json() == missing.json() == {"code": "NOT_FOUND", "msg": "Not found"}

    response = client.get(f"{API_PREFIX}/boards/{secret.board_id}/tasks")
    assert response.status_code == 404
    response = client.post(
        f"{API_PREFIX}/tasks/{secret.id}/complete",
        json={"expected_version": secret.version},
        headers={"X-CSRFToken": CSRF},
    )
    assert response.status_code == 404


def test_get_task(client: TestClient, service: TaskService) -> None:
    task = make_task(service, STREAM)
    log_in(client)
    response = client.get(f"{API_PREFIX}/tasks/{task.id}")
    assert response.status_code == 200
    body = response.json()
    assert body["number"] == task.number
    assert body["title"] == "Gửi báo giá"
    assert body["topic_name"] == f"#{task.number} Gửi báo giá"
    assert body["version"] == task.version
    assert datetime.fromisoformat(body["created_at"].replace("Z", "+00:00")) == task.created_at


def test_task_reminders(client: TestClient, service: TaskService) -> None:
    task = make_task(service, STREAM)
    due = datetime.now(timezone.utc) + timedelta(days=3)
    service.update_task(BOB, task.id, expected_version=task.version, changes={"due_at": due})
    log_in(client)
    response = client.get(f"{API_PREFIX}/tasks/{task.id}/reminders")
    assert response.status_code == 200
    assert [(item["kind"], item["sent_at"]) for item in response.json()] == [
        ("due_soon", None),
        ("overdue", None),
    ]

    secret = make_task(service, SECRET_STREAM)
    response = client.get(f"{API_PREFIX}/tasks/{secret.id}/reminders")
    assert response.status_code == 404


def test_board_tasks_are_paginated(client: TestClient, service: TaskService) -> None:
    tasks = [make_task(service, STREAM, f"Việc {i}") for i in range(5)]
    log_in(client)
    url = f"{API_PREFIX}/boards/{tasks[0].board_id}/tasks"

    first = client.get(url, params={"limit": 2}).json()
    assert [item["id"] for item in first["items"]] == [tasks[0].id, tasks[1].id]
    assert first["has_more"] is True
    last = client.get(url, params={"offset": 4, "limit": 2}).json()
    assert [item["id"] for item in last["items"]] == [tasks[4].id]
    assert last["has_more"] is False

    response = client.get(url, params={"limit": 1000})
    assert response.status_code == 400
    assert response.json()["code"] == "BAD_REQUEST"


def test_changes_need_the_csrf_token(client: TestClient, service: TaskService) -> None:
    task = make_task(service, STREAM)
    log_in(client, "bob-session")
    url = f"{API_PREFIX}/tasks/{task.id}/complete"
    body = {"expected_version": task.version}

    for headers in (
        {},
        {"X-CSRFToken": "wrong"},
        {"X-CSRFToken": CSRF, "Origin": "https://evil.test"},
    ):
        response = client.post(url, json=body, headers=headers)
        assert response.status_code == 403, headers
        assert response.json()["code"] == "CSRF_FAILED"
    assert service.get_task(BOB, task.id).status == "active"

    response = client.post(
        url, json=body, headers={"X-CSRFToken": CSRF, "Origin": "http://chat.test"}
    )
    assert response.status_code == 200
    assert response.json()["status"] == "done"


def test_errors_have_one_shape(client: TestClient, service: TaskService) -> None:
    task = make_task(service, STREAM)
    headers = {"X-CSRFToken": CSRF}

    log_in(client, "alice-session")
    response = client.post(
        f"{API_PREFIX}/tasks/{task.id}/complete",
        json={"expected_version": task.version},
        headers=headers,
    )
    assert response.status_code == 403
    assert response.json()["code"] == "FORBIDDEN"

    log_in(client, "bob-session")
    response = client.post(
        f"{API_PREFIX}/tasks/{task.id}/complete",
        json={"expected_version": task.version - 1},
        headers=headers,
    )
    assert response.status_code == 409
    assert response.json()["code"] == "VERSION_CONFLICT"

    response = client.post(f"{API_PREFIX}/tasks/{task.id}/reopen", json={}, headers=headers)
    assert response.status_code == 400
    assert response.json() == {
        "code": "BAD_REQUEST",
        "msg": "body.expected_version: Field required",
    }

    response = client.post(
        f"{API_PREFIX}/tasks/{task.id}/reopen",
        json={"expected_version": task.version},
        headers=headers,
    )
    assert response.status_code == 400
    assert response.json()["code"] == "BAD_REQUEST"

    response = client.get(f"{API_PREFIX}/nothing-here")
    assert response.status_code == 404
    assert response.json()["code"] == "NOT_FOUND"


def test_complete_and_reopen(client: TestClient, service: TaskService) -> None:
    task = make_task(service, STREAM)
    log_in(client, "bob-session")
    headers = {"X-CSRFToken": CSRF}
    done = client.post(
        f"{API_PREFIX}/tasks/{task.id}/complete",
        json={"expected_version": task.version},
        headers=headers,
    ).json()
    assert done["status"] == "done"
    assert done["done_at"] is not None
    reopened = client.post(
        f"{API_PREFIX}/tasks/{task.id}/reopen",
        json={"expected_version": done["version"]},
        headers=headers,
    ).json()
    assert reopened["status"] == "active"
    assert reopened["column_id"] == task.column_id


def test_openapi_document(client: TestClient) -> None:
    log_in(client)
    document = client.get(f"{API_PREFIX}/openapi.json").json()
    assert f"{API_PREFIX}/tasks/{{task_id}}" in document["paths"]
    assert f"{API_PREFIX}/openapi.json" not in document["paths"]


def test_board_events_in_invisible_channel_are_not_found(
    client: TestClient, service: TaskService
) -> None:
    """AT-E2-07: no stream at all for a board the user cannot see."""
    secret = make_task(service, SECRET_STREAM)
    log_in(client)
    response = client.get(f"{API_PREFIX}/boards/{secret.board_id}/events")
    assert response.status_code == 404
    assert response.json() == {"code": "NOT_FOUND", "msg": "Not found"}


def test_board_events_stream_task_changes() -> None:
    change = TaskChange(task_id=7, board_id=3, version=2, home_stream_id=STREAM)
    unsubscribed = []

    async def collect() -> list[str]:
        changes: asyncio.Queue[TaskChange] = asyncio.Queue()
        changes.put_nowait(change)
        disconnected = iter([False, True])

        async def is_disconnected() -> bool:
            return next(disconnected)

        return [
            chunk
            async for chunk in server_sent_events(
                changes, is_disconnected, lambda: unsubscribed.append(True)
            )
        ]

    assert asyncio.run(collect()) == [
        "retry: 2000\n\n",
        'event: task\ndata: {"task_id": 7, "board_id": 3, "version": 2}\n\n',
    ]
    assert unsubscribed == [True]


def post(client: TestClient, path: str, body: dict[str, object]) -> httpx.Response:
    response: httpx.Response = client.post(
        f"{API_PREFIX}{path}", json=body, headers={"X-CSRFToken": CSRF}
    )
    return response


def test_boards_and_columns(client: TestClient, service: TaskService) -> None:
    task = make_task(service, STREAM)
    make_task(service, SECRET_STREAM)
    log_in(client)
    response = client.get(f"{API_PREFIX}/boards")
    assert response.status_code == 200
    assert [board["id"] for board in response.json()] == [task.board_id]

    response = client.get(f"{API_PREFIX}/boards/{task.board_id}")
    assert response.status_code == 200
    detail = response.json()
    assert detail["board"]["stream_id"] == STREAM
    assert [column["name"] for column in detail["columns"]] == [
        "Cần làm",
        "Đang làm",
        "Chờ duyệt",
        "Xong",
    ]

    # FakeAccess lets everyone see STREAM; bots are not assignable.
    response = client.get(f"{API_PREFIX}/boards/{task.board_id}/members")
    assert response.json() == [ALICE, BOB]


def test_create_edit_move_and_assign(client: TestClient, service: TaskService) -> None:
    board_id = service.get_or_create_stream_board(BOB, STREAM, "Bảng")
    log_in(client)
    response = post(
        client,
        f"/boards/{board_id}/tasks",
        {"title": "Soạn hợp đồng", "assignee_zulip_id": BOB, "priority": "high"},
    )
    assert response.status_code == 200
    task = response.json()
    assert (task["title"], task["priority"], task["version"]) == ("Soạn hợp đồng", "high", 1)

    response = client.patch(
        f"{API_PREFIX}/tasks/{task['id']}",
        json={"expected_version": 1, "description": "Mẫu mới", "due_at": None},
        headers={"X-CSRFToken": CSRF},
    )
    assert response.status_code == 200
    assert response.json()["description"] == "Mẫu mới"
    assert response.json()["version"] == 2

    response = client.patch(
        f"{API_PREFIX}/tasks/{task['id']}",
        json={"expected_version": 1, "title": "Cũ"},
        headers={"X-CSRFToken": CSRF},
    )
    assert response.status_code == 409
    assert response.json()["code"] == "VERSION_CONFLICT"

    response = client.patch(
        f"{API_PREFIX}/tasks/{task['id']}",
        json={"expected_version": 2, "title": None},
        headers={"X-CSRFToken": CSRF},
    )
    assert response.status_code == 400

    columns = client.get(f"{API_PREFIX}/boards/{board_id}").json()["columns"]
    response = post(
        client,
        f"/tasks/{task['id']}/move",
        {"expected_version": 2, "column_id": columns[3]["id"], "index": 0},
    )
    assert response.status_code == 200
    assert response.json()["status"] == "done"

    response = post(
        client, f"/tasks/{task['id']}/assign", {"expected_version": 3, "assignee_zulip_id": None}
    )
    assert response.status_code == 200
    assert response.json()["assignee_zulip_id"] is None

    history = client.get(f"{API_PREFIX}/tasks/{task['id']}/history").json()
    assert history[0]["kind"] == "created"
    assert {entry["field"] for entry in history[1:]} >= {"description", "column_id", "status"}


def test_my_tasks_and_people(client: TestClient, service: TaskService) -> None:
    task = make_task(service, STREAM)
    log_in(client, "bob-session")
    response = client.get(f"{API_PREFIX}/my-tasks")
    assert [item["id"] for item in response.json()] == [task.id]
    log_in(client)
    assert client.get(f"{API_PREFIX}/my-tasks").json() == []

    client.put(f"{API_PREFIX}/tasks/{task.id}/watchers/{ALICE}", headers={"X-CSRFToken": CSRF})
    watching = client.get(f"{API_PREFIX}/my-tasks", params={"show": "watching"}).json()
    assert [item["id"] for item in watching] == [task.id]
    assert client.get(f"{API_PREFIX}/my-tasks", params={"show": "other"}).status_code == 400

    log_in(client, "bob-session")
    post(client, f"/tasks/{task.id}/complete", {"expected_version": task.version})
    assert client.get(f"{API_PREFIX}/my-tasks").json() == []
    done = client.get(f"{API_PREFIX}/my-tasks", params={"show": "done"}).json()
    assert [item["id"] for item in done] == [task.id]
    log_in(client)
    assert client.get(f"{API_PREFIX}/my-tasks", params={"show": "watching"}).json() == []

    response = client.get(f"{API_PREFIX}/people")
    assert response.json() == [
        {"user_id": ALICE, "full_name": "Nguyễn Lan", "avatar_url": None, "is_bot": False},
        {"user_id": BOB, "full_name": "Trần Minh", "avatar_url": "/avatar/2", "is_bot": False},
        {"user_id": 29, "full_name": "Trợ lý", "avatar_url": None, "is_bot": True},
    ]


def test_pages_are_not_framed(client: TestClient) -> None:
    response = client.get(f"{API_PREFIX}/me")
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["Content-Security-Policy"] == "frame-ancestors 'none'"


def patch(client: TestClient, path: str, body: dict[str, object]) -> httpx.Response:
    response: httpx.Response = client.patch(
        f"{API_PREFIX}{path}", json=body, headers={"X-CSRFToken": CSRF}
    )
    return response


def test_statuses(client: TestClient, service: TaskService) -> None:
    board = make_task(service, STREAM).board_id
    log_in(client)
    statuses = client.get(f"{API_PREFIX}/statuses").json()
    assert [(s["name"], s["kind"], s["locked"]) for s in statuses] == [
        ("Cần làm", "todo", True),
        ("Đang làm", "doing", True),
        ("Chờ duyệt", "review", True),
        ("Xong", "done", True),
    ]
    assert post(client, "/statuses", {"name": "Đang test", "position": 2}).status_code == 403

    log_in(client, "moderator-session")
    added = post(client, "/statuses", {"name": "Đang test", "position": 2, "color": "#2357c6"})
    assert (added.json()["name"], added.json()["locked"]) == ("Đang test", False)
    response = patch(client, f"/statuses/{statuses[0]['id']}", {"name": "Mới"})
    assert response.status_code == 400
    moved = patch(client, f"/statuses/{added.json()['id']}", {"position": 0})
    assert moved.json()["position"] == 0

    log_in(client)
    columns = client.get(f"{API_PREFIX}/boards/{board}").json()["columns"]
    assert [(c["name"], c["kind"], c["color"]) for c in columns][:2] == [
        ("Đang test", "custom", "#2357c6"),
        ("Cần làm", "todo", None),
    ]

    log_in(client, "moderator-session")
    response = client.delete(
        f"{API_PREFIX}/statuses/{added.json()['id']}",
        params={"move_to": statuses[0]["id"]},
        headers={"X-CSRFToken": CSRF},
    )
    assert [s["name"] for s in response.json()] == ["Cần làm", "Đang làm", "Chờ duyệt", "Xong"]


def test_ui_page_is_revalidated(connection: Connection, hub: TaskChangeHub, tmp_path: Path) -> None:
    (tmp_path / "index.html").write_text("<!doctype html>")
    (tmp_path / "app.js").write_text("")

    @contextmanager
    def transaction() -> Iterator[Connection]:
        with connection.begin_nested():
            yield connection

    app = create_app(
        ZulipSessionAuthenticator(SITE, httpx.Client(transport=httpx.MockTransport(fake_zulip))),
        transaction=transaction,
        access=FakeAccess(),
        hub=hub,
        people=lambda: PEOPLE,
        ui_dir=tmp_path,
    )
    client = TestClient(app, base_url="http://chat.test")
    assert client.get("/viec/").headers["Cache-Control"] == "no-cache"
    # Each build names its scripts anew, so they may be cached.
    assert "Cache-Control" not in client.get("/viec/app.js").headers


class RecordingChat:
    def __init__(self) -> None:
        self.calls: list[tuple[str, int, int]] = []

    def task_created(self, actor_id: int, task: TaskSnapshot) -> None:
        self.calls.append(("created", actor_id, task.version))

    def task_changed(self, actor_id: int, before: TaskSnapshot, after: TaskSnapshot) -> None:
        self.calls.append(("changed", before.version, after.version))


def test_web_changes_are_told_to_chat(
    client: TestClient, service: TaskService, connection: Connection
) -> None:
    chat = RecordingChat()
    assert isinstance(client.app, FastAPI)
    client.app.state.services = dataclasses.replace(client.app.state.services, chat=chat)
    board_id = service.get_or_create_stream_board(BOB, STREAM, "Bảng")
    log_in(client)
    task = post(client, f"/boards/{board_id}/tasks", {"title": "Soạn hợp đồng"}).json()
    post(client, f"/tasks/{task['id']}/complete", {"expected_version": 1})
    # An unchanged value is not news.
    client.patch(
        f"{API_PREFIX}/tasks/{task['id']}",
        json={"expected_version": 2, "title": "Soạn hợp đồng"},
        headers={"X-CSRFToken": CSRF},
    )
    assert chat.calls == [("created", ALICE, 1), ("changed", 1, 2)]


def test_changes_commit_before_the_response_and_chat(
    connection: Connection, hub: TaskChangeHub, service: TaskService
) -> None:
    """The browser refetches, and chat reads, right after a response."""
    order: list[str] = []

    @contextmanager
    def transaction() -> Iterator[Connection]:
        with connection.begin_nested():
            yield connection
        order.append("commit")

    class OrderedChat(RecordingChat):
        def task_created(self, actor_id: int, task: TaskSnapshot) -> None:
            order.append("chat")

    authenticator = ZulipSessionAuthenticator(
        SITE, httpx.Client(transport=httpx.MockTransport(fake_zulip))
    )
    app = create_app(
        authenticator,
        transaction=transaction,
        access=FakeAccess(),
        hub=hub,
        people=lambda: PEOPLE,
        chat=OrderedChat(),  # type: ignore[arg-type]
    )

    @app.middleware("http")
    async def note_response(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        response = await call_next(request)
        order.append("response")
        return response

    client = TestClient(app, base_url="http://chat.test")
    board_id = service.get_or_create_stream_board(BOB, STREAM, "Bảng")
    log_in(client)
    assert post(client, f"/boards/{board_id}/tasks", {"title": "Gọi khách"}).status_code == 200
    assert order.index("commit") < order.index("response")
    assert order.index("commit") < order.index("chat")


def test_comment_events_have_their_own_name() -> None:
    async def collect() -> list[str]:
        changes: asyncio.Queue[TaskChange] = asyncio.Queue()
        changes.put_nowait(TaskChange(7, 3, 2, STREAM, kind="comment"))
        disconnected = iter([False, True])

        async def is_disconnected() -> bool:
            return next(disconnected)

        return [chunk async for chunk in server_sent_events(changes, is_disconnected, lambda: None)]

    assert asyncio.run(collect())[1].startswith("event: comment\n")


def test_watchers(client: TestClient, service: TaskService) -> None:
    log_in(client)
    task = make_task(service, STREAM)
    path = f"{API_PREFIX}/tasks/{task.id}/watchers"
    headers = {"X-CSRFToken": CSRF}
    assert client.get(path).json() == []
    assert client.put(f"{path}/{ALICE}", headers=headers).json() == [ALICE]
    assert client.get(path).json() == [ALICE]
    assert client.delete(f"{path}/{ALICE}", headers=headers).json() == []
    # ALICE cannot see SECRET_STREAM, so cannot follow its tasks.
    secret = make_task(service, SECRET_STREAM)
    response = client.put(f"{API_PREFIX}/tasks/{secret.id}/watchers/{ALICE}", headers=headers)
    assert response.status_code == 404


def test_notification_settings(client: TestClient) -> None:
    log_in(client)
    path = f"{API_PREFIX}/settings"
    headers = {"X-CSRFToken": CSRF}
    assert client.get(path).json() == {"notification_level": "all"}
    response = client.put(path, json={"notification_level": "assigned"}, headers=headers)
    assert response.json() == {"notification_level": "assigned"}
    assert client.get(path).json() == {"notification_level": "assigned"}
    # Each user has their own level.
    log_in(client, "bob-session")
    assert client.get(path).json() == {"notification_level": "all"}
    response = client.put(path, json={"notification_level": "loud"}, headers=headers)
    assert response.status_code == 400


AI_SETTINGS = {
    "mode": "cloud",
    "provider": "openai",
    "base_url": "https://api.openai.test/v1",
    "model": "gpt-test",
    "api_key": AI_KEY,
    "cloud_consent": True,
}


def test_ai_settings_are_shared_by_the_organization(client: TestClient) -> None:
    path = f"{API_PREFIX}/settings/ai"
    headers = {"X-CSRFToken": CSRF}
    log_in(client, "admin-session")
    assert client.get(path).json() == {
        "mode": "off",
        "provider": "openai",
        "model": "",
        "base_url": "",
        "api_key_hint": None,
        "cloud_consent": False,
        "can_edit": True,
        "can_save_api_key": True,
    }
    response = client.put(path, json=AI_SETTINGS, headers=headers)
    assert response.status_code == 200
    assert AI_KEY not in response.text
    assert response.json()["api_key_hint"] == "••••abcd"

    # Leaving out the key keeps it.
    response = client.put(path, json={**AI_SETTINGS, "api_key": None}, headers=headers)
    assert response.json()["api_key_hint"] == "••••abcd"

    # Members see that AI is on, but not where it runs, nor the key.
    log_in(client)
    response = client.get(path)
    assert AI_KEY not in response.text
    assert response.json() == {
        "mode": "cloud",
        "provider": "openai",
        "model": "gpt-test",
        "base_url": None,
        "api_key_hint": None,
        "cloud_consent": True,
        "can_edit": False,
        "can_save_api_key": True,
    }


def test_members_cannot_change_ai_settings(client: TestClient) -> None:
    """AT-E3-03b."""
    log_in(client)
    headers = {"X-CSRFToken": CSRF}
    for path in (f"{API_PREFIX}/settings/ai", f"{API_PREFIX}/settings/ai/test"):
        response = client.request(
            "PUT" if path.endswith("/ai") else "POST", path, json=AI_SETTINGS, headers=headers
        )
        assert response.status_code == 403
        assert response.json()["code"] == "FORBIDDEN"
    assert client.get(f"{API_PREFIX}/settings/ai").json()["mode"] == "off"


def test_cloud_ai_needs_consent(client: TestClient) -> None:
    """AT-E3-03."""
    log_in(client, "admin-session")
    response = client.put(
        f"{API_PREFIX}/settings/ai",
        json={**AI_SETTINGS, "cloud_consent": False},
        headers={"X-CSRFToken": CSRF},
    )
    assert response.status_code == 400
    assert "consent" in response.json()["msg"]


def test_ai_connection_test(client: TestClient) -> None:
    log_in(client, "admin-session")
    path = f"{API_PREFIX}/settings/ai/test"
    headers = {"X-CSRFToken": CSRF}
    assert client.post(path, json=AI_SETTINGS, headers=headers).json() == {
        "ok": True,
        "msg": "OK",
    }
    response = client.post(path, json={**AI_SETTINGS, "api_key": "wrong"}, headers=headers)
    assert response.json()["ok"] is False
    assert response.json()["msg"] == "HTTP 401: Incorrect API key"
    response = client.post(path, json={**AI_SETTINGS, "mode": "off"}, headers=headers)
    assert response.json() == {"ok": False, "msg": "AI is off"}


def test_recurring_task(client: TestClient, service: TaskService) -> None:
    """E3-T05."""
    board_id = service.get_or_create_stream_board(BOB, STREAM, "Bảng")
    log_in(client)
    task = post(
        client,
        f"/boards/{board_id}/tasks",
        {"title": "Báo cáo tuần", "assignee_zulip_id": ALICE, "recurrence_rule": "weekly"},
    ).json()
    assert task["recurrence_rule"] == "weekly"
    path = f"{API_PREFIX}/tasks/{task['id']}"
    headers = {"X-CSRFToken": CSRF}

    response = client.patch(
        path, json={"expected_version": 1, "recurrence_rule": "yearly"}, headers=headers
    )
    assert response.status_code == 400
    task = client.patch(
        path, json={"expected_version": 1, "recurrence_rule": "monthly"}, headers=headers
    ).json()
    assert task["recurrence_rule"] == "monthly"

    post(client, f"/tasks/{task['id']}/complete", {"expected_version": task["version"]})
    titles = [t["title"] for t in client.get(f"{API_PREFIX}/my-tasks").json()]
    assert titles == ["Báo cáo tuần"]
    [following] = client.get(f"{API_PREFIX}/my-tasks").json()
    assert following["id"] != task["id"]
    assert following["recurrence_rule"] == "monthly"

    # null stops it from recurring.
    stopped = client.patch(
        f"{API_PREFIX}/tasks/{following['id']}",
        json={"expected_version": following["version"], "recurrence_rule": None},
        headers=headers,
    ).json()
    assert stopped["recurrence_rule"] is None
