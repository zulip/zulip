"""REST API of the Việc web app, served under /viec/api/ (ADR-009).

Every route needs a valid Zulip session (AT-E2-03), including the
OpenAPI document.  Tasks in channels the user cannot see answer 404, so
their existence does not leak (G8, AT-E2-04).

Open boards follow changes through server-sent events (E2-T04).

Errors always have the shape {"code": "...", "msg": "..."}; the web UI
shows a translated message by `code`.
"""

import asyncio
import json
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator
from contextlib import AbstractContextManager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, FastAPI, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlalchemy import Connection
from starlette.exceptions import HTTPException

from nosa_agent.access import ADMINISTRATOR_ROLE
from nosa_agent.ai import AIError, AIMode, AIProviderKind, AIService, AISettings, AISettingsError
from nosa_agent.chat_sync import ChatSync
from nosa_agent.domain import (
    AccessChecker,
    BoardInfo,
    ColumnInfo,
    DomainError,
    HistoryEntry,
    InvalidChangeError,
    NotFoundError,
    NotVisibleError,
    PermissionDeniedError,
    ReadOnlyError,
    StatusInfo,
    TaskService,
    TaskSnapshot,
    VersionConflictError,
)
from nosa_agent.events import TaskChange, TaskChangeHub
from nosa_agent.notifications import notification_level, set_notification_level
from nosa_agent.reminders import DEFAULT_DUE_SOON_LEAD, task_reminders
from nosa_agent.store.models import (
    NotificationLevel,
    Recurrence,
    ReminderKind,
    StatusKind,
    TaskPriority,
)
from nosa_agent.web_api.auth import (
    CsrfError,
    NotAuthenticatedError,
    WebUser,
    ZulipSessionAuthenticator,
    check_csrf,
)

API_PREFIX = "/viec/api"
DEFAULT_PAGE_SIZE = 50
MAX_PAGE_SIZE = 200
# Keeps proxies from closing an idle event stream.
KEEPALIVE_SECONDS = 15.0

# Ordered so that subclasses come before their base classes.
DOMAIN_ERRORS: tuple[tuple[type[DomainError], int, str], ...] = (
    (NotVisibleError, 404, "NOT_FOUND"),
    (NotFoundError, 404, "NOT_FOUND"),
    (PermissionDeniedError, 403, "FORBIDDEN"),
    (VersionConflictError, 409, "VERSION_CONFLICT"),
    (ReadOnlyError, 409, "READ_ONLY"),
    (InvalidChangeError, 400, "BAD_REQUEST"),
    (DomainError, 400, "BAD_REQUEST"),
)


class ApiError(Exception):
    def __init__(self, status: int, code: str, msg: str) -> None:
        super().__init__(msg)
        self.status = status
        self.code = code
        self.msg = msg


def error_response(status: int, code: str, msg: str) -> JSONResponse:
    return JSONResponse({"code": code, "msg": msg}, status_code=status)


class UserOut(BaseModel):
    user_id: int
    full_name: str
    role: int
    csrf_token: str


class TaskOut(BaseModel):
    id: int
    number: int
    board_id: int
    column_id: int
    position: int
    title: str
    description: str
    assignee_zulip_id: int | None
    # With the assignee and moderators, may complete and reopen the task.
    creator_zulip_id: int
    priority: str
    start_at: datetime | None
    due_at: datetime | None
    status: str
    home_stream_id: int
    topic_name: str
    done_at: datetime | None
    recurrence_rule: Recurrence | None
    version: int
    created_at: datetime

    @classmethod
    def of(cls, task: TaskSnapshot) -> "TaskOut":
        return cls.model_validate(task, from_attributes=True)


class TaskPage(BaseModel):
    items: list[TaskOut]
    offset: int
    limit: int
    has_more: bool


class VersionIn(BaseModel):
    """The task version the user last saw (ADR-012)."""

    expected_version: int


class BoardOut(BaseModel):
    id: int
    name: str
    stream_id: int | None
    archived: bool

    @classmethod
    def of(cls, board: BoardInfo) -> "BoardOut":
        return cls.model_validate(board, from_attributes=True)


class ColumnOut(BaseModel):
    id: int
    name: str
    position: int
    is_done_column: bool
    wip_limit: int | None
    status_id: int
    kind: StatusKind
    color: str | None

    @classmethod
    def of(cls, column: ColumnInfo) -> "ColumnOut":
        return cls.model_validate(column, from_attributes=True)


class StatusOut(BaseModel):
    id: int
    name: str
    position: int
    kind: StatusKind
    color: str | None
    # The four built-in statuses can't be renamed, moved or deleted.
    locked: bool

    @classmethod
    def of(cls, status: StatusInfo) -> "StatusOut":
        return cls.model_validate(status, from_attributes=True)


class StatusIn(BaseModel):
    name: str
    position: int
    color: str | None = None


class StatusChange(BaseModel):
    name: str | None = None
    color: str | None = None
    clear_color: bool = False
    position: int | None = None


class BoardDetail(BaseModel):
    board: BoardOut
    columns: list[ColumnOut]


class TaskIn(BaseModel):
    title: str
    assignee_zulip_id: int | None = None
    priority: TaskPriority = TaskPriority.MEDIUM
    start_at: datetime | None = None
    due_at: datetime | None = None
    recurrence_rule: Recurrence | None = None


class TaskChangesIn(VersionIn):
    """Only the fields present in the request change; null clears a date."""

    title: str | None = None
    description: str | None = None
    priority: TaskPriority | None = None
    start_at: datetime | None = None
    due_at: datetime | None = None
    # null stops the task from recurring.
    recurrence_rule: Recurrence | None = None


class MoveIn(VersionIn):
    column_id: int
    index: int | None = None


class AssignIn(VersionIn):
    assignee_zulip_id: int | None


class HistoryOut(BaseModel):
    id: int
    actor_zulip_id: int
    kind: str
    field: str | None
    # JSON values as stored in task_events.
    old_value: Any
    new_value: Any
    created_at: datetime

    @classmethod
    def of(cls, entry: HistoryEntry) -> "HistoryOut":
        return cls.model_validate(entry, from_attributes=True)


class PersonOut(BaseModel):
    user_id: int
    full_name: str
    avatar_url: str | None
    # Bots show in history, as the Trợ lý bot, but cannot be assigned tasks.
    is_bot: bool = False


@dataclass(frozen=True)
class Services:
    authenticator: ZulipSessionAuthenticator
    transaction: Callable[[], AbstractContextManager[Connection]]
    access: AccessChecker
    hub: TaskChangeHub
    people: Callable[[], list[PersonOut]]
    # Tells the chat about changes; None where there is no bot, as in tests.
    chat: ChatSync | None
    due_soon_lead: timedelta
    ai: AIService


def _services(request: Request) -> Services:
    services: Services = request.app.state.services
    return services


def current_user(request: Request) -> WebUser:
    try:
        user = _services(request).authenticator.authenticate(request.cookies)
    except NotAuthenticatedError as error:
        raise ApiError(401, "UNAUTHORIZED", "Not logged in") from error
    try:
        check_csrf(request.method, request.headers, user)
    except CsrfError as error:
        raise ApiError(403, "CSRF_FAILED", str(error)) from error
    return user


def task_service(request: Request) -> Iterator[TaskService]:
    services = _services(request)
    with services.transaction() as connection:
        yield TaskService(connection, services.access)


def tell_chat(
    request: Request, background: BackgroundTasks, actor_id: int, before: TaskSnapshot | None
) -> Callable[[TaskSnapshot], TaskSnapshot]:
    """Returns a function that schedules telling the chat about a saved change.

    Background tasks run after the response, so after the transaction
    commits, and without making the web user wait for Zulip.
    """
    chat = _services(request).chat

    def schedule(after: TaskSnapshot) -> TaskSnapshot:
        if chat is not None:
            if before is None:
                background.add_task(chat.task_created, actor_id, after)
            elif after.version != before.version:
                background.add_task(chat.task_changed, actor_id, before, after)
        return after

    return schedule


User = Annotated[WebUser, Depends(current_user)]
# Commits before the response is sent, so that the browser and the
# chat background tasks see the change.
Service = Annotated[TaskService, Depends(task_service, scope="function")]

# Declared on the router so that no route can skip authentication.
router = APIRouter(prefix=API_PREFIX, dependencies=[Depends(current_user)])


@router.get("/openapi.json", include_in_schema=False)
def openapi(request: Request) -> dict[str, Any]:
    document: dict[str, Any] = request.app.openapi()
    return document


@router.get("/me")
def me(user: User) -> UserOut:
    return UserOut.model_validate(user, from_attributes=True)


@router.get("/boards")
def boards(user: User, service: Service) -> list[BoardOut]:
    return [BoardOut.of(board) for board in service.visible_boards(user.user_id)]


@router.get("/boards/{board_id}")
def board(board_id: int, user: User, service: Service) -> BoardDetail:
    info, columns = service.get_board(user.user_id, board_id)
    return BoardDetail(board=BoardOut.of(info), columns=[ColumnOut.of(c) for c in columns])


@router.get("/statuses")
def statuses(service: Service) -> list[StatusOut]:
    return [StatusOut.of(status) for status in service.statuses()]


@router.post("/statuses")
def add_status(body: StatusIn, user: User, service: Service) -> StatusOut:
    return StatusOut.of(
        service.add_status(user.user_id, name=body.name, position=body.position, color=body.color)
    )


@router.patch("/statuses/{status_id}")
def update_status(status_id: int, body: StatusChange, user: User, service: Service) -> StatusOut:
    return StatusOut.of(
        service.update_status(
            user.user_id,
            status_id,
            name=body.name,
            color=body.color,
            clear_color=body.clear_color,
            position=body.position,
        )
    )


@router.delete("/statuses/{status_id}")
def delete_status(
    status_id: int, move_to: Annotated[int, Query()], user: User, service: Service
) -> list[StatusOut]:
    """Deletes a custom status; its tasks on every board go to `move_to`."""
    service.delete_status(user.user_id, status_id, move_to=move_to)
    return [StatusOut.of(status) for status in service.statuses()]


@router.get("/boards/{board_id}/members")
def board_members(board_id: int, request: Request, user: User, service: Service) -> list[int]:
    """Users who can see the board's channel, and so can be assigned its tasks (G8)."""
    info, _ = service.get_board(user.user_id, board_id)
    if info.stream_id is None:
        return []
    services = _services(request)
    return [
        person.user_id
        for person in services.people()
        if not person.is_bot and services.access.can_view_stream(person.user_id, info.stream_id)
    ]


@router.post("/boards/{board_id}/tasks")
def create_task(
    board_id: int,
    body: TaskIn,
    request: Request,
    background: BackgroundTasks,
    user: User,
    service: Service,
) -> TaskOut:
    info, _ = service.get_board(user.user_id, board_id)
    if info.stream_id is None:
        raise ApiError(400, "BAD_REQUEST", "Tasks need a channel board")
    task, _ = service.create_task(
        user.user_id,
        board_id=board_id,
        title=body.title,
        home_stream_id=info.stream_id,
        assignee_zulip_id=body.assignee_zulip_id,
        priority=body.priority,
        start_at=body.start_at,
        due_at=body.due_at,
        recurrence_rule=body.recurrence_rule,
    )
    return TaskOut.of(tell_chat(request, background, user.user_id, None)(task))


@router.get("/boards/{board_id}/tasks")
def board_tasks(
    board_id: int,
    user: User,
    service: Service,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
) -> TaskPage:
    tasks, has_more = service.list_board_tasks(user.user_id, board_id, offset=offset, limit=limit)
    return TaskPage(
        items=[TaskOut.of(task) for task in tasks],
        offset=offset,
        limit=limit,
        has_more=has_more,
    )


async def server_sent_events(
    changes: "asyncio.Queue[TaskChange]",
    is_disconnected: Callable[[], Awaitable[bool]],
    unsubscribe: Callable[[], None],
) -> AsyncIterator[str]:
    try:
        yield "retry: 2000\n\n"
        while not await is_disconnected():
            try:
                change = await asyncio.wait_for(changes.get(), KEEPALIVE_SECONDS)
            except asyncio.TimeoutError:
                yield ": keepalive\n\n"
                continue
            yield f"event: {change.kind}\ndata: {json.dumps(change.to_json())}\n\n"
    finally:
        unsubscribe()


@router.get("/boards/{board_id}/events", response_class=StreamingResponse)
async def board_events(board_id: int, request: Request, user: User) -> StreamingResponse:
    """Server-sent `task` events, one per change to a task on the board,
    and `comment` events, one per new message in a task's topic.

    Each event's data is {"task_id", "board_id", "version"}; fetch the
    task, or its topic's messages, to see what changed.  A task the user
    can no longer see then answers 404.
    """
    services = _services(request)
    with services.transaction() as connection:
        TaskService(connection, services.access).require_board_view(user.user_id, board_id)

    loop = asyncio.get_running_loop()
    changes: asyncio.Queue[TaskChange] = asyncio.Queue()

    def deliver(change: TaskChange) -> None:
        # Called from the listener thread.
        loop.call_soon_threadsafe(changes.put_nowait, change)

    unsubscribe = services.hub.subscribe(board_id, user.user_id, deliver)

    return StreamingResponse(
        server_sent_events(changes, request.is_disconnected, unsubscribe),
        media_type="text/event-stream",
        # Tells nginx not to buffer the stream.
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/tasks/{task_id}")
def get_task(task_id: int, user: User, service: Service) -> TaskOut:
    return TaskOut.of(service.get_task(user.user_id, task_id))


@router.patch("/tasks/{task_id}")
def update_task(
    task_id: int,
    body: TaskChangesIn,
    request: Request,
    background: BackgroundTasks,
    user: User,
    service: Service,
) -> TaskOut:
    changes = {
        field: getattr(body, field)
        for field in body.model_fields_set
        if field != "expected_version"
    }
    for field in ("priority", "recurrence_rule"):
        if changes.get(field) is not None:
            changes[field] = changes[field].value
    for field in ("title", "priority"):
        if field in changes and changes[field] is None:
            raise ApiError(400, "BAD_REQUEST", f"{field}: cannot be null")
    schedule = tell_chat(request, background, user.user_id, service.get_task(user.user_id, task_id))
    return TaskOut.of(
        schedule(
            service.update_task(
                user.user_id, task_id, expected_version=body.expected_version, changes=changes
            )
        )
    )


@router.post("/tasks/{task_id}/move")
def move_task(
    task_id: int,
    body: MoveIn,
    request: Request,
    background: BackgroundTasks,
    user: User,
    service: Service,
) -> TaskOut:
    schedule = tell_chat(request, background, user.user_id, service.get_task(user.user_id, task_id))
    return TaskOut.of(
        schedule(
            service.move_task(
                user.user_id,
                task_id,
                expected_version=body.expected_version,
                column_id=body.column_id,
                index=body.index,
            )
        )
    )


@router.post("/tasks/{task_id}/assign")
def assign_task(
    task_id: int,
    body: AssignIn,
    request: Request,
    background: BackgroundTasks,
    user: User,
    service: Service,
) -> TaskOut:
    schedule = tell_chat(request, background, user.user_id, service.get_task(user.user_id, task_id))
    return TaskOut.of(
        schedule(
            service.assign_task(
                user.user_id,
                task_id,
                expected_version=body.expected_version,
                assignee_zulip_id=body.assignee_zulip_id,
            )
        )
    )


@router.get("/tasks/{task_id}/watchers")
def task_watchers(task_id: int, user: User, service: Service) -> list[int]:
    """Who follows the task besides its assignee, in the order they started."""
    return service.watchers(user.user_id, task_id)


@router.put("/tasks/{task_id}/watchers/{user_id}")
def watch_task(task_id: int, user_id: int, user: User, service: Service) -> list[int]:
    """Makes the user follow the task; they must be able to see its channel."""
    return service.set_watching(user.user_id, task_id, user_id, watching=True)


@router.delete("/tasks/{task_id}/watchers/{user_id}")
def unwatch_task(task_id: int, user_id: int, user: User, service: Service) -> list[int]:
    return service.set_watching(user.user_id, task_id, user_id, watching=False)


@router.get("/tasks/{task_id}/history")
def task_history(task_id: int, user: User, service: Service) -> list[HistoryOut]:
    return [HistoryOut.of(entry) for entry in service.task_history(user.user_id, task_id)]


class ReminderOut(BaseModel):
    kind: ReminderKind
    send_at: datetime
    sent_at: datetime | None


@router.get("/tasks/{task_id}/reminders")
def reminders(task_id: int, request: Request, user: User, service: Service) -> list[ReminderOut]:
    service.get_task(user.user_id, task_id)
    return [
        ReminderOut(kind=status.kind, send_at=status.send_at, sent_at=status.sent_at)
        for status in task_reminders(
            service, task_id, datetime.now(timezone.utc), _services(request).due_soon_lead
        )
    ]


# How many done tasks "Việc của tôi" shows, the most recent first.
MY_DONE_TASKS_LIMIT = 100


@router.get("/my-tasks")
def my_tasks(
    user: User,
    service: Service,
    show: Literal["assigned", "watching", "done"] = "assigned",
) -> list[TaskOut]:
    """The user's tasks on every board.

    By default the active tasks assigned to them, as "việc của tôi" in
    chat lists them; or the active tasks they follow, or their
    recently done tasks.
    """
    if show == "watching":
        found = service.open_tasks_watched_by(user.user_id)
    elif show == "done":
        found = service.done_tasks_assigned_to(user.user_id, MY_DONE_TASKS_LIMIT)
    else:
        found = service.open_tasks_assigned_to(user.user_id)
    return [TaskOut.of(task) for task in found]


class SettingsOut(BaseModel):
    notification_level: NotificationLevel


@router.get("/settings")
def get_settings(request: Request, user: User) -> SettingsOut:
    with _services(request).transaction() as connection:
        return SettingsOut(notification_level=notification_level(connection, user.user_id))


@router.put("/settings")
def put_settings(body: SettingsOut, request: Request, user: User) -> SettingsOut:
    """Chooses which changes the user hears about in their digests (E2-T18)."""
    with _services(request).transaction() as connection:
        set_notification_level(connection, user.user_id, body.notification_level)
    return body


class AISettingsOut(BaseModel):
    mode: AIMode
    provider: AIProviderKind
    model: str
    # Only for those who can edit; members see whether AI is on, and which model.
    base_url: str | None
    api_key_hint: str | None
    cloud_consent: bool
    can_edit: bool
    # False when NOSA_SECRET_KEY is not set on the server.
    can_save_api_key: bool


class AISettingsIn(BaseModel):
    mode: AIMode
    provider: AIProviderKind
    base_url: str = ""
    model: str = ""
    # None keeps the saved key; "" removes it.
    api_key: str | None = None
    cloud_consent: bool = False

    def settings(self, ai: AIService) -> AISettings:
        return ai.resolve(
            AISettings(
                mode=self.mode,
                provider=self.provider,
                base_url=self.base_url.strip(),
                model=self.model.strip(),
                cloud_consent=self.cloud_consent,
            ),
            self.api_key,
        )


class AITestOut(BaseModel):
    ok: bool
    msg: str


def can_edit_ai(user: WebUser) -> bool:
    """The AI settings belong to the whole organization (ADR-016)."""
    return user.role <= ADMINISTRATOR_ROLE


def require_ai_admin(user: WebUser) -> None:
    if not can_edit_ai(user):
        raise ApiError(403, "FORBIDDEN", "Only owners and administrators can change AI settings")


def read_ai_settings(ai: AIService) -> AISettings:
    try:
        return ai.settings()
    except AISettingsError as error:
        raise ApiError(500, "AI_SETTINGS_UNREADABLE", str(error)) from error


def ai_settings_out(settings: AISettings, user: WebUser, ai: AIService) -> AISettingsOut:
    can_edit = can_edit_ai(user)
    return AISettingsOut(
        mode=settings.mode,
        provider=settings.provider,
        model=settings.model,
        base_url=settings.base_url if can_edit else None,
        api_key_hint=settings.api_key_hint if can_edit else None,
        cloud_consent=settings.cloud_consent,
        can_edit=can_edit,
        can_save_api_key=ai.secret_box is not None,
    )


@router.get("/settings/ai")
def get_ai_settings(request: Request, user: User) -> AISettingsOut:
    """The organization's AI settings; never includes the API key."""
    ai = _services(request).ai
    return ai_settings_out(read_ai_settings(ai), user, ai)


@router.put("/settings/ai")
def put_ai_settings(body: AISettingsIn, request: Request, user: User) -> AISettingsOut:
    require_ai_admin(user)
    ai = _services(request).ai
    try:
        settings = body.settings(ai)
        ai.save(settings, updated_by=user.user_id)
    except AISettingsError as error:
        raise ApiError(400, "BAD_REQUEST", str(error)) from error
    return ai_settings_out(settings, user, ai)


@router.post("/settings/ai/test")
def test_ai_settings(body: AISettingsIn, request: Request, user: User) -> AITestOut:
    """Asks the provider a short question with these settings, before saving them."""
    require_ai_admin(user)
    ai = _services(request).ai
    try:
        answer = ai.call(
            body.settings(ai),
            feature="connection_test",
            system="",
            prompt="Reply with the single word OK.",
            user_id=user.user_id,
        )
    except (AIError, AISettingsError) as error:
        return AITestOut(ok=False, msg=str(error))
    return AITestOut(ok=True, msg=answer.strip()[:200])


@router.get("/people")
def people(request: Request) -> list[PersonOut]:
    """Active users, for names and avatars."""
    return _services(request).people()


@router.post("/tasks/{task_id}/complete")
def complete_task(
    task_id: int,
    body: VersionIn,
    request: Request,
    background: BackgroundTasks,
    user: User,
    service: Service,
) -> TaskOut:
    schedule = tell_chat(request, background, user.user_id, service.get_task(user.user_id, task_id))
    return TaskOut.of(
        schedule(
            service.complete_task(user.user_id, task_id, expected_version=body.expected_version)
        )
    )


@router.post("/tasks/{task_id}/reopen")
def reopen_task(
    task_id: int,
    body: VersionIn,
    request: Request,
    background: BackgroundTasks,
    user: User,
    service: Service,
) -> TaskOut:
    schedule = tell_chat(request, background, user.user_id, service.get_task(user.user_id, task_id))
    return TaskOut.of(
        schedule(service.reopen_task(user.user_id, task_id, expected_version=body.expected_version))
    )


def create_app(
    authenticator: ZulipSessionAuthenticator,
    transaction: Callable[[], AbstractContextManager[Connection]],
    access: AccessChecker,
    hub: TaskChangeHub,
    people: Callable[[], list[PersonOut]],
    chat: ChatSync | None = None,
    ui_dir: Path | None = None,
    due_soon_lead: timedelta = DEFAULT_DUE_SOON_LEAD,
    ai: AIService | None = None,
) -> FastAPI:
    app = FastAPI(
        title="Uway Chat Việc API",
        # The OpenAPI document is served by the router, behind authentication.
        openapi_url=None,
        docs_url=None,
        redoc_url=None,
    )
    app.state.services = Services(
        authenticator,
        transaction,
        access,
        hub,
        people,
        chat,
        due_soon_lead,
        ai or AIService(transaction, secret_box=None),
    )
    app.include_router(router)
    if ui_dir is not None:
        # The built web UI (nosa_agent/web_ui); mounted after the API so
        # that API routes match first.
        app.mount("/viec", StaticFiles(directory=ui_dir, html=True, check_dir=False), name="ui")

    @app.middleware("http")
    async def security_headers(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        response = await call_next(request)
        # docs/nosa/viec-auth.md: the app must not be framed.
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Content-Security-Policy"] = "frame-ancestors 'none'"
        # The page names its hashed scripts and styles, so browsers must
        # ask for it again to load a new build.
        if response.headers.get("content-type", "").startswith("text/html"):
            response.headers["Cache-Control"] = "no-cache"
        return response

    @app.exception_handler(ApiError)
    def handle_api_error(request: Request, error: ApiError) -> JSONResponse:
        return error_response(error.status, error.code, error.msg)

    @app.exception_handler(DomainError)
    def handle_domain_error(request: Request, error: DomainError) -> JSONResponse:
        for error_class, status, code in DOMAIN_ERRORS:
            if isinstance(error, error_class):
                if error_class in (NotVisibleError, NotFoundError):
                    # The domain's message names the channel; keep it to ourselves.
                    return error_response(status, code, "Not found")
                return error_response(status, code, str(error))
        raise AssertionError("DOMAIN_ERRORS ends with DomainError")

    @app.exception_handler(RequestValidationError)
    def handle_validation_error(request: Request, error: RequestValidationError) -> JSONResponse:
        first = error.errors()[0]
        where = ".".join(str(part) for part in first["loc"])
        return error_response(400, "BAD_REQUEST", f"{where}: {first['msg']}")

    @app.exception_handler(HTTPException)
    def handle_http_error(request: Request, error: HTTPException) -> JSONResponse:
        code = "NOT_FOUND" if error.status_code == 404 else "BAD_REQUEST"
        return error_response(error.status_code, code, str(error.detail))

    return app
