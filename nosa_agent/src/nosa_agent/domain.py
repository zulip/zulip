"""Business rules for tasks.

This is the only module that writes to `tasks` and `task_events`
(AT-E1-07).  Every change:

- checks that the acting user can see the task's home channel (G8),
- applies only if the caller's `expected_version` is current, then
  increments `version` (ADR-012),
- records one `task_events` row per changed field, in the same
  transaction as the change (AT-E1-05),
- notifies the Việc web app's open boards once the transaction commits
  (E2-T04).
"""

import calendar
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Protocol

from sqlalchemy import (
    ColumnElement,
    Connection,
    Select,
    and_,
    case,
    delete,
    func,
    insert,
    or_,
    select,
    update,
)
from sqlalchemy.dialects.postgresql import insert as pg_insert

from nosa_agent.commands import DEFAULT_DUE_TIME, TIMEZONE, fold
from nosa_agent.events import TaskChange, notify_task_changed
from nosa_agent.store.models import (
    Board,
    BoardColumn,
    Notification,
    Recurrence,
    Status,
    StatusKind,
    Task,
    TaskEvent,
    TaskPriority,
    TaskStatus,
    TaskWatcher,
)


@dataclass(frozen=True)
class BoardInfo:
    id: int
    name: str
    stream_id: int | None
    archived: bool


@dataclass(frozen=True)
class ColumnInfo:
    id: int
    name: str
    position: int
    is_done_column: bool
    wip_limit: int | None
    status_id: int
    # A StatusKind's value.
    kind: str
    color: str | None


@dataclass(frozen=True)
class StatusInfo:
    id: int
    name: str
    position: int
    kind: str
    color: str | None

    @property
    def locked(self) -> bool:
        return self.kind != StatusKind.CUSTOM.value


@dataclass(frozen=True)
class HistoryEntry:
    id: int
    actor_zulip_id: int
    kind: str
    field: str | None
    # JSON values as stored in task_events.
    old_value: Any
    new_value: Any
    created_at: datetime


# Fields that the Việc web app edits directly (E2-T11).
EDITABLE_FIELDS = ("title", "description", "priority", "start_at", "due_at", "recurrence_rule")
# Changes that the task's people hear about in their digest (E2-T18).
NOTIFIED_FIELDS = ("assignee_zulip_id", "due_at", "column_id")

# A custom status's color, as the Việc app's color picker gives it.
STATUS_COLOR = re.compile(r"#[0-9a-f]{6}")
# Zulip's default max_topic_length.
MAX_TOPIC_LENGTH = 60


def next_occurrence(rule: Recurrence, after: datetime, now: datetime) -> datetime:
    """The first date later than `now` that `rule` steps to from `after`.

    Months step by calendar month in Vietnam's time zone, keeping the
    day of the month where it exists (31/1 → 28/2 → 31/3).
    """
    local = after.astimezone(TIMEZONE)
    steps = 0
    while True:
        steps += 1
        if rule is Recurrence.DAILY:
            candidate = local + timedelta(days=steps)
        elif rule is Recurrence.WEEKLY:
            candidate = local + timedelta(weeks=steps)
        else:
            month_index = local.month - 1 + steps
            year, month = local.year + month_index // 12, month_index % 12 + 1
            day = min(local.day, calendar.monthrange(year, month)[1])
            candidate = local.replace(year=year, month=month, day=day)
        if candidate > now:
            return candidate


def task_topic_name(number: int, title: str) -> str:
    """The home channel topic holding the task's discussion (ADR-008)."""
    name = f"#{number} {title}"
    if len(name) <= MAX_TOPIC_LENGTH:
        return name
    return name[: MAX_TOPIC_LENGTH - 1].rstrip() + "…"


class AccessChecker(Protocol):
    """Answers visibility and role questions from Zulip's point of view."""

    def can_view_stream(self, user_id: int, stream_id: int) -> bool: ...

    def is_moderator(self, user_id: int) -> bool:
        """Whether the user is an organization moderator or above."""
        ...


class DomainError(Exception):
    pass


class PermissionDeniedError(DomainError):
    pass


class NotVisibleError(PermissionDeniedError):
    """The user cannot see the home channel, so must not learn the task exists."""


class NotFoundError(DomainError):
    pass


class VersionConflictError(DomainError):
    """The task changed since the caller read it."""


class InvalidChangeError(DomainError):
    pass


class ReadOnlyError(DomainError):
    """The task's channel is archived."""


@dataclass(frozen=True)
class TaskSnapshot:
    id: int
    number: int
    board_id: int
    column_id: int
    position: int
    title: str
    description: str
    assignee_zulip_id: int | None
    creator_zulip_id: int
    priority: str
    start_at: datetime | None
    due_at: datetime | None
    status: str
    home_stream_id: int
    topic_name: str
    done_at: datetime | None
    card_message_id: int | None
    recurrence_rule: str | None
    version: int
    created_at: datetime


@dataclass(frozen=True)
class ChannelDay:
    """What happened to a channel's tasks in a day, for the morning summary (E3-T06)."""

    created: list[TaskSnapshot]
    done: list[TaskSnapshot]
    overdue: list[TaskSnapshot]
    # Open tasks due or starting the day after, when the summary is read.
    next_day: list[TaskSnapshot]


@dataclass(frozen=True)
class DatedTask:
    """An open task's dates and the people to remind about them (E3)."""

    id: int
    number: int
    assignee_zulip_id: int | None
    creator_zulip_id: int
    start_at: datetime | None
    due_at: datetime | None
    home_stream_id: int
    topic_name: str
    created_at: datetime


_DATED_TASK_COLUMNS = (
    Task.id,
    Task.number,
    Task.assignee_zulip_id,
    Task.creator_zulip_id,
    Task.start_at,
    Task.due_at,
    Task.home_stream_id,
    Task.topic_name,
    Task.created_at,
)


@dataclass(frozen=True)
class QueuedChange:
    """A change waiting for a recipient's digest, with the task it is about."""

    id: int
    task_id: int
    actor_zulip_id: int
    field: str
    # JSON values as stored in task_events.
    old_value: Any
    new_value: Any
    number: int
    home_stream_id: int
    topic_name: str
    assignee_zulip_id: int | None


def _to_json(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat()
    return value


_SNAPSHOT_COLUMNS = (
    Task.id,
    Task.number,
    Task.board_id,
    Task.column_id,
    Task.position,
    Task.title,
    Task.description,
    Task.assignee_zulip_id,
    Task.creator_zulip_id,
    Task.priority,
    Task.start_at,
    Task.due_at,
    Task.status,
    Task.home_stream_id,
    Task.topic_name,
    Task.done_at,
    Task.card_message_id,
    Task.recurrence_rule,
    Task.version,
    Task.created_at,
)

_PRIORITY_ORDER = case(
    {priority.value: rank for rank, priority in enumerate(TaskPriority)}, value=Task.priority
)


def _snapshot(connection: Connection, task_id: int, *, for_update: bool = False) -> TaskSnapshot:
    query = select(*_SNAPSHOT_COLUMNS).where(Task.id == task_id)
    if for_update:
        query = query.with_for_update()
    row = connection.execute(query).one_or_none()
    if row is None:
        raise NotFoundError(f"Task {task_id} does not exist")
    return TaskSnapshot(**row._asdict())


class TaskService:
    def __init__(self, connection: Connection, access: AccessChecker) -> None:
        self.connection = connection
        self.access = access

    def _require_view(self, user_id: int, stream_id: int) -> None:
        if not self.access.can_view_stream(user_id, stream_id):
            raise NotVisibleError(f"User {user_id} cannot view stream {stream_id}")

    def _columns(self, board_id: int) -> list[tuple[int, bool]]:
        rows = self.connection.execute(
            select(BoardColumn.id, BoardColumn.is_done_column)
            .where(BoardColumn.board_id == board_id)
            .order_by(BoardColumn.position)
        ).all()
        return [(row.id, row.is_done_column) for row in rows]

    def _todo_column(self, board_id: int) -> int:
        """The column where new and reopened tasks go."""
        column_id = self.connection.execute(
            select(BoardColumn.id)
            .join(Status, Status.id == BoardColumn.status_id)
            .where(BoardColumn.board_id == board_id, Status.kind == StatusKind.TODO.value)
        ).scalar_one_or_none()
        if column_id is None:
            raise NotFoundError(f"Board {board_id} has no to-do column")
        return column_id

    def _next_position(self, column_id: int) -> int:
        current = self.connection.execute(
            select(func.max(Task.position)).where(Task.column_id == column_id)
        ).scalar_one()
        return 0 if current is None else current + 1

    def require_board_view(self, actor_id: int, board_id: int) -> None:
        stream_id = self.connection.execute(
            select(Board.stream_id).where(Board.id == board_id)
        ).scalar_one_or_none()
        if stream_id is None:
            raise NotFoundError(f"Board {board_id} does not exist")
        self._require_view(actor_id, stream_id)

    def visible_boards(self, actor_id: int) -> list[BoardInfo]:
        """Channel boards whose channel the user can see, by name."""
        rows = self.connection.execute(
            select(Board.id, Board.name, Board.stream_id, Board.archived_at).order_by(
                Board.name, Board.id
            )
        ).all()
        return [
            BoardInfo(row.id, row.name, row.stream_id, row.archived_at is not None)
            for row in rows
            if row.stream_id is not None and self.access.can_view_stream(actor_id, row.stream_id)
        ]

    def board_stream_ids(self) -> list[int]:
        """Channels with a board that is not archived."""
        stream_ids = self.connection.execute(
            select(Board.stream_id).where(Board.archived_at.is_(None)).order_by(Board.stream_id)
        ).scalars()
        return [stream_id for stream_id in stream_ids if stream_id is not None]

    # Statuses: the columns every board has, in the same order.

    def statuses(self) -> list[StatusInfo]:
        rows = self.connection.execute(
            select(Status.id, Status.name, Status.position, Status.kind, Status.color).order_by(
                Status.position
            )
        ).all()
        return [StatusInfo(**row._asdict()) for row in rows]

    def _custom_status(self, actor_id: int, status_id: int) -> tuple[StatusInfo, list[StatusInfo]]:
        """Checks that the actor may change this status, and returns it with every status."""
        if not self.access.is_moderator(actor_id):
            raise PermissionDeniedError(f"User {actor_id} cannot manage statuses")
        statuses = self.statuses()
        status = next((status for status in statuses if status.id == status_id), None)
        if status is None:
            raise NotFoundError(f"No status {status_id}")
        if status.locked:
            raise InvalidChangeError(f"Status {status_id} is built in")
        return status, statuses

    def _status_name(self, name: str, statuses: list[StatusInfo], except_id: int | None) -> str:
        clean = " ".join(name.split())
        if not clean:
            raise InvalidChangeError("A status needs a name")
        # The bot finds a column by its name typed without diacritics.
        if any(fold(status.name) == fold(clean) and status.id != except_id for status in statuses):
            raise InvalidChangeError(f"There is already a status named {clean!r}")
        return clean

    @staticmethod
    def _status_color(color: str | None) -> str | None:
        if color is not None and STATUS_COLOR.fullmatch(color) is None:
            raise InvalidChangeError(f"{color!r} is not a color")
        return color

    def _order_statuses(self, order: list[int]) -> None:
        """Puts the statuses, and every board's columns, in this order."""
        # Out of the way of the unique positions first.
        self.connection.execute(update(Status).values(position=-Status.position - 1))
        self.connection.execute(update(BoardColumn).values(position=-BoardColumn.position - 1))
        for position, status_id in enumerate(order):
            self.connection.execute(
                update(Status).where(Status.id == status_id).values(position=position)
            )
            self.connection.execute(
                update(BoardColumn)
                .where(BoardColumn.status_id == status_id)
                .values(position=position)
            )

    @staticmethod
    def _check_position(position: int, statuses: list[StatusInfo]) -> None:
        # "Xong" stays last, so the new list must leave it there.
        if not 0 <= position < len(statuses):
            raise InvalidChangeError(f"A status can't go at position {position}")

    def add_status(
        self, actor_id: int, *, name: str, position: int, color: str | None = None
    ) -> StatusInfo:
        """Adds a status at `position`, before "Xong", to every board."""
        if not self.access.is_moderator(actor_id):
            raise PermissionDeniedError(f"User {actor_id} cannot manage statuses")
        with self.connection.begin_nested():
            statuses = self.statuses()
            clean = self._status_name(name, statuses, None)
            self._check_position(position, statuses)
            status_id = self.connection.execute(
                insert(Status)
                .values(name=clean, position=len(statuses), color=self._status_color(color))
                .returning(Status.id)
            ).scalar_one()
            board_ids = self.connection.execute(select(Board.id)).scalars().all()
            if board_ids:
                self.connection.execute(
                    insert(BoardColumn),
                    [
                        {
                            "board_id": board_id,
                            "name": clean,
                            "position": len(statuses),
                            "status_id": status_id,
                        }
                        for board_id in board_ids
                    ],
                )
            order = [status.id for status in statuses]
            order.insert(position, status_id)
            self._order_statuses(order)
        return next(status for status in self.statuses() if status.id == status_id)

    def update_status(
        self,
        actor_id: int,
        status_id: int,
        *,
        name: str | None = None,
        color: str | None = None,
        clear_color: bool = False,
        position: int | None = None,
    ) -> StatusInfo:
        """Renames, recolors or moves a custom status, on every board."""
        with self.connection.begin_nested():
            status, statuses = self._custom_status(actor_id, status_id)
            if name is not None:
                clean = self._status_name(name, statuses, status_id)
                self.connection.execute(
                    update(Status).where(Status.id == status_id).values(name=clean)
                )
                self.connection.execute(
                    update(BoardColumn).where(BoardColumn.status_id == status_id).values(name=clean)
                )
            if color is not None or clear_color:
                self.connection.execute(
                    update(Status)
                    .where(Status.id == status_id)
                    .values(color=None if clear_color else self._status_color(color))
                )
            if position is not None and position != status.position:
                # Its old place no longer counts, so "Xong" is one place nearer.
                self._check_position(position, statuses[:-1])
                order = [other.id for other in statuses if other.id != status_id]
                order.insert(position, status_id)
                self._order_statuses(order)
        return next(status for status in self.statuses() if status.id == status_id)

    def delete_status(self, actor_id: int, status_id: int, *, move_to: int) -> None:
        """Deletes a custom status, moving its tasks on every board to `move_to`."""
        with self.connection.begin_nested():
            _status, statuses = self._custom_status(actor_id, status_id)
            if move_to == status_id or all(status.id != move_to for status in statuses):
                raise InvalidChangeError(f"Can't move the status's tasks to {move_to}")
            columns = self.connection.execute(
                select(BoardColumn.board_id, BoardColumn.id, BoardColumn.status_id).where(
                    BoardColumn.status_id.in_((status_id, move_to))
                )
            ).all()
            targets = {row.board_id: row.id for row in columns if row.status_id == move_to}
            for row in columns:
                if row.status_id != status_id:
                    continue
                task_ids = (
                    self.connection.execute(
                        select(Task.id).where(Task.column_id == row.id).order_by(Task.position)
                    )
                    .scalars()
                    .all()
                )
                target = targets[row.board_id]
                into_done = next(status for status in statuses if status.id == move_to).kind
                for task_id in task_ids:
                    # Without move_task's checks: the actor manages the
                    # statuses, not necessarily the channels.
                    task = _snapshot(self.connection, task_id, for_update=True)
                    changes: dict[str, Any] = {
                        "column_id": target,
                        "position": self._next_position(target),
                    }
                    if into_done == StatusKind.DONE.value and task.status != TaskStatus.DONE.value:
                        changes |= {
                            "status": TaskStatus.DONE.value,
                            "done_at": datetime.now(timezone.utc),
                        }
                    self._apply(actor_id, task, task.version, changes)
            self.connection.execute(delete(BoardColumn).where(BoardColumn.status_id == status_id))
            self.connection.execute(delete(Status).where(Status.id == status_id))
            self._order_statuses([status.id for status in statuses if status.id != status_id])

    def get_board(self, actor_id: int, board_id: int) -> tuple[BoardInfo, list[ColumnInfo]]:
        self.require_board_view(actor_id, board_id)
        row = self.connection.execute(
            select(Board.id, Board.name, Board.stream_id, Board.archived_at).where(
                Board.id == board_id
            )
        ).one()
        columns = self.connection.execute(
            select(
                BoardColumn.id,
                BoardColumn.name,
                BoardColumn.position,
                BoardColumn.is_done_column,
                BoardColumn.wip_limit,
                BoardColumn.status_id,
                Status.kind,
                Status.color,
            )
            .join(Status, Status.id == BoardColumn.status_id)
            .where(BoardColumn.board_id == board_id)
            .order_by(BoardColumn.position)
        ).all()
        return (
            BoardInfo(row.id, row.name, row.stream_id, row.archived_at is not None),
            [ColumnInfo(**column._asdict()) for column in columns],
        )

    def task_history(self, actor_id: int, task_id: int) -> list[HistoryEntry]:
        self.get_task(actor_id, task_id)
        rows = self.connection.execute(
            select(
                TaskEvent.id,
                TaskEvent.actor_zulip_id,
                TaskEvent.kind,
                TaskEvent.field,
                TaskEvent.old_value,
                TaskEvent.new_value,
                TaskEvent.created_at,
            )
            .where(TaskEvent.task_id == task_id)
            .order_by(TaskEvent.id)
        ).all()
        return [HistoryEntry(**row._asdict()) for row in rows]

    def list_board_tasks(
        self, actor_id: int, board_id: int, *, offset: int, limit: int
    ) -> tuple[list[TaskSnapshot], bool]:
        """A page of the board's tasks in column, then card order.

        Returns the tasks and whether more follow.
        """
        self.require_board_view(actor_id, board_id)
        rows = self.connection.execute(
            select(*_SNAPSHOT_COLUMNS)
            .join(BoardColumn, BoardColumn.id == Task.column_id)
            .where(Task.board_id == board_id)
            .order_by(BoardColumn.position, Task.position, Task.id)
            .offset(offset)
            .limit(limit + 1)
        ).all()
        tasks = [TaskSnapshot(**row._asdict()) for row in rows[:limit]]
        return tasks, len(rows) > limit

    def get_task(self, actor_id: int, task_id: int) -> TaskSnapshot:
        task = _snapshot(self.connection, task_id)
        self._require_view(actor_id, task.home_stream_id)
        return task

    def find_task_by_number(self, actor_id: int, number: int) -> TaskSnapshot:
        """The task shown to users as #<number>."""
        task_id = self.connection.execute(
            select(Task.id).where(Task.number == number)
        ).scalar_one_or_none()
        if task_id is None:
            raise NotFoundError(f"No task #{number}")
        return self.get_task(actor_id, task_id)

    def _require_can_complete(self, actor_id: int, task: TaskSnapshot) -> None:
        """Completing or reopening is for the task's people and moderators."""
        if actor_id in (task.assignee_zulip_id, task.creator_zulip_id):
            return
        if self.access.is_moderator(actor_id):
            return
        raise PermissionDeniedError(f"User {actor_id} cannot complete task {task.id}")

    def find_task_by_card(self, message_id: int) -> TaskSnapshot | None:
        task_id = self.connection.execute(
            select(Task.id).where(Task.card_message_id == message_id)
        ).scalar_one_or_none()
        return None if task_id is None else _snapshot(self.connection, task_id)

    def find_task_by_topic(self, stream_id: int, topic_name: str) -> TaskSnapshot | None:
        task_id = self.connection.execute(
            select(Task.id).where(Task.home_stream_id == stream_id, Task.topic_name == topic_name)
        ).scalar_one_or_none()
        return None if task_id is None else _snapshot(self.connection, task_id)

    def attach_card(self, task_id: int, message_id: int) -> None:
        """Records the bot's card message for the task.

        This is a reference to a Zulip message, not a task field users
        see or edit, so it neither bumps the version nor adds history.
        """
        self.connection.execute(
            update(Task).where(Task.id == task_id).values(card_message_id=message_id)
        )

    def open_tasks_assigned_to(self, user_id: int) -> list[TaskSnapshot]:
        """The user's active tasks in channels they can still see.

        Sorted by deadline (none last), then priority, then age.
        """
        return self._visible_snapshots(
            user_id,
            select(*_SNAPSHOT_COLUMNS)
            .where(Task.assignee_zulip_id == user_id, Task.status == TaskStatus.ACTIVE.value)
            .order_by(Task.due_at.asc().nulls_last(), _PRIORITY_ORDER, Task.id),
        )

    def open_tasks_watched_by(self, user_id: int) -> list[TaskSnapshot]:
        """The active tasks the user follows, sorted as open_tasks_assigned_to."""
        return self._visible_snapshots(
            user_id,
            select(*_SNAPSHOT_COLUMNS)
            .join(TaskWatcher, TaskWatcher.task_id == Task.id)
            .where(TaskWatcher.user_zulip_id == user_id, Task.status == TaskStatus.ACTIVE.value)
            .order_by(Task.due_at.asc().nulls_last(), _PRIORITY_ORDER, Task.id),
        )

    def done_tasks_assigned_to(self, user_id: int, limit: int) -> list[TaskSnapshot]:
        """The user's `limit` most recently done tasks."""
        return self._visible_snapshots(
            user_id,
            select(*_SNAPSHOT_COLUMNS)
            .where(Task.assignee_zulip_id == user_id, Task.status == TaskStatus.DONE.value)
            .order_by(Task.done_at.desc(), Task.id.desc())
            .limit(limit),
        )

    def _visible_snapshots(self, user_id: int, query: Select[Any]) -> list[TaskSnapshot]:
        """The query's tasks in channels the user can still see."""
        visible: dict[int, bool] = {}
        tasks = []
        for row in self.connection.execute(query).all():
            stream_id = row.home_stream_id
            if stream_id not in visible:
                visible[stream_id] = self.access.can_view_stream(user_id, stream_id)
            if visible[stream_id]:
                tasks.append(TaskSnapshot(**row._asdict()))
        return tasks

    def open_dated_tasks(
        self, *, start_from: datetime, start_to: datetime, due_from: datetime, due_to: datetime
    ) -> list[DatedTask]:
        """Active tasks in unarchived boards starting or due in the given ranges.

        Each range excludes its start and includes its end.
        """
        rows = self.connection.execute(
            select(*_DATED_TASK_COLUMNS)
            .join(Board, Board.id == Task.board_id)
            .where(
                Task.status == TaskStatus.ACTIVE.value,
                Board.archived_at.is_(None),
                or_(
                    and_(Task.start_at > start_from, Task.start_at <= start_to),
                    and_(Task.due_at > due_from, Task.due_at <= due_to),
                ),
            )
            .order_by(Task.id)
        )
        return [DatedTask(**row._asdict()) for row in rows]

    def channel_day(self, stream_id: int, since: datetime, until: datetime) -> ChannelDay:
        """Tasks of a channel created or done in [since, until), those overdue at
        `until`, and those due or starting in the day after `until`."""

        def tasks(*conditions: ColumnElement[bool]) -> list[TaskSnapshot]:
            rows = self.connection.execute(
                select(*_SNAPSHOT_COLUMNS)
                .where(Task.home_stream_id == stream_id, *conditions)
                .order_by(Task.number)
            )
            return [TaskSnapshot(**row._asdict()) for row in rows]

        return ChannelDay(
            created=tasks(Task.created_at >= since, Task.created_at < until),
            done=tasks(
                Task.status == TaskStatus.DONE.value, Task.done_at >= since, Task.done_at < until
            ),
            overdue=tasks(Task.status == TaskStatus.ACTIVE.value, Task.due_at < until),
            next_day=tasks(
                Task.status == TaskStatus.ACTIVE.value,
                or_(
                    and_(Task.due_at >= until, Task.due_at < until + timedelta(days=1)),
                    and_(Task.start_at >= until, Task.start_at < until + timedelta(days=1)),
                ),
            ),
        )

    def open_dated_task(self, task_id: int) -> DatedTask | None:
        """The task's dates, or None once it is no longer active."""
        row = self.connection.execute(
            select(*_DATED_TASK_COLUMNS).where(
                Task.id == task_id, Task.status == TaskStatus.ACTIVE.value
            )
        ).one_or_none()
        return None if row is None else DatedTask(**row._asdict())

    def get_or_create_stream_board(self, actor_id: int, stream_id: int, name: str) -> int:
        """Returns the channel's board, creating it with default columns."""
        self._require_view(actor_id, stream_id)
        with self.connection.begin_nested():
            board_id = self.connection.execute(
                select(Board.id).where(Board.stream_id == stream_id)
            ).scalar_one_or_none()
            if board_id is not None:
                return board_id
            board_id = self.connection.execute(
                insert(Board).values(stream_id=stream_id, name=name).returning(Board.id)
            ).scalar_one()
            self.connection.execute(
                insert(BoardColumn),
                [
                    {
                        "board_id": board_id,
                        "name": status.name,
                        "position": status.position,
                        "is_done_column": status.kind == StatusKind.DONE.value,
                        "status_id": status.id,
                    }
                    for status in self.statuses()
                ],
            )
            return board_id

    def create_task(
        self,
        actor_id: int,
        *,
        board_id: int,
        title: str,
        home_stream_id: int,
        assignee_zulip_id: int | None = None,
        priority: TaskPriority = TaskPriority.MEDIUM,
        start_at: datetime | None = None,
        due_at: datetime | None = None,
        source_message_id: int | None = None,
        description: str = "",
        recurrence_rule: Recurrence | None = None,
        parent_task_id: int | None = None,
    ) -> tuple[TaskSnapshot, bool]:
        """Creates a task in the board's "Cần làm" column.

        Returns the task and whether it was created now.  If a task
        already exists for `source_message_id`, returns it unchanged, so
        a redelivered chat event is harmless (AT-E1-13).
        """
        self._require_view(actor_id, home_stream_id)
        if assignee_zulip_id is not None:
            self._require_view(assignee_zulip_id, home_stream_id)
        clean_title = title.strip()
        if not clean_title:
            raise InvalidChangeError("A task needs a title")
        if start_at is not None and due_at is not None and start_at > due_at:
            raise InvalidChangeError("The start must not be after the due date")

        with self.connection.begin_nested():
            if source_message_id is not None:
                existing = self.connection.execute(
                    select(Task.id).where(Task.source_message_id == source_message_id)
                ).scalar_one_or_none()
                if existing is not None:
                    return _snapshot(self.connection, existing), False

            todo_column_id = self._todo_column(board_id)
            values = {
                "board_id": board_id,
                "column_id": todo_column_id,
                "position": self._next_position(todo_column_id),
                "title": clean_title,
                "description": description,
                "assignee_zulip_id": assignee_zulip_id,
                "creator_zulip_id": actor_id,
                "priority": priority.value,
                "start_at": start_at,
                "due_at": due_at,
                "status": TaskStatus.ACTIVE.value,
                "home_stream_id": home_stream_id,
                # Replaced below, once the task number is known.
                "topic_name": "",
                "source_message_id": source_message_id,
                "recurrence_rule": None if recurrence_rule is None else recurrence_rule.value,
                "parent_task_id": parent_task_id,
            }
            task_id, number = self.connection.execute(
                insert(Task).values(**values).returning(Task.id, Task.number)
            ).one()
            values["topic_name"] = task_topic_name(number, clean_title)
            self.connection.execute(
                update(Task).where(Task.id == task_id).values(topic_name=values["topic_name"])
            )
            if assignee_zulip_id != actor_id:
                # Whoever hands a task to someone else follows its progress.
                self.connection.execute(
                    insert(TaskWatcher).values(task_id=task_id, user_zulip_id=actor_id)
                )
            self.connection.execute(
                insert(TaskEvent).values(
                    task_id=task_id,
                    actor_zulip_id=actor_id,
                    kind="created",
                    field=None,
                    old_value=None,
                    new_value={key: _to_json(value) for key, value in values.items()},
                )
            )
            task = _snapshot(self.connection, task_id)
            notify_task_changed(
                self.connection,
                TaskChange(task.id, task.board_id, task.version, task.home_stream_id),
            )
            return task, True

    def _apply(
        self,
        actor_id: int,
        task: TaskSnapshot,
        expected_version: int,
        changes: Mapping[str, Any],
    ) -> TaskSnapshot:
        """Writes the fields that actually change, with one event each."""
        if task.version != expected_version:
            raise VersionConflictError(
                f"Task {task.id} is at version {task.version}, not {expected_version}"
            )
        changed = {
            field: value for field, value in changes.items() if getattr(task, field) != value
        }
        if not changed:
            return task
        result = self.connection.execute(
            update(Task)
            .where(Task.id == task.id, Task.version == expected_version)
            .values(**changed, version=Task.version + 1, updated_at=func.now())
        )
        if result.rowcount != 1:
            raise VersionConflictError(f"Task {task.id} changed concurrently")
        self.connection.execute(
            insert(TaskEvent),
            [
                {
                    "task_id": task.id,
                    "actor_zulip_id": actor_id,
                    "kind": "changed",
                    "field": field,
                    "old_value": _to_json(getattr(task, field)),
                    "new_value": _to_json(value),
                }
                for field, value in changed.items()
            ],
        )
        for field in NOTIFIED_FIELDS:
            if field in changed:
                self._queue_notifications(
                    actor_id, task, field, _to_json(getattr(task, field)), _to_json(changed[field])
                )
        updated = _snapshot(self.connection, task.id)
        notify_task_changed(
            self.connection,
            TaskChange(
                updated.id,
                updated.board_id,
                updated.version,
                updated.home_stream_id,
                old_home_stream_id=(
                    task.home_stream_id if task.home_stream_id != updated.home_stream_id else None
                ),
            ),
        )
        return updated

    def _load_for_change(self, actor_id: int, task_id: int) -> TaskSnapshot:
        task = _snapshot(self.connection, task_id, for_update=True)
        self._require_view(actor_id, task.home_stream_id)
        archived = self.connection.execute(
            select(Board.archived_at).where(Board.id == task.board_id)
        ).scalar_one()
        if archived is not None:
            raise ReadOnlyError(f"Task {task_id} is in an archived channel")
        return task

    def sync_topic_move(
        self,
        actor_id: int,
        *,
        old_stream_id: int,
        old_topic: str,
        new_stream_id: int,
        new_topic: str,
    ) -> TaskSnapshot | None:
        """Follows a whole task topic renamed or moved in Zulip (AT-E1-19).

        The move already happened in Zulip, so this records it without
        permission or version checks.
        """
        with self.connection.begin_nested():
            task = self.find_task_by_topic(old_stream_id, old_topic)
            if task is None:
                return None
            return self._apply(
                actor_id,
                task,
                task.version,
                {"topic_name": new_topic, "home_stream_id": new_stream_id},
            )

    def set_stream_archived(self, stream_id: int, archived: bool) -> None:
        """Makes the channel's board read-only while it is archived (AT-E1-20)."""
        self.connection.execute(
            update(Board)
            .where(Board.stream_id == stream_id)
            .values(archived_at=func.now() if archived else None)
        )

    def detach_card(self, message_ids: list[int]) -> None:
        """Forgets task cards whose messages were deleted."""
        self.connection.execute(
            update(Task).where(Task.card_message_id.in_(message_ids)).values(card_message_id=None)
        )

    def move_task(
        self,
        actor_id: int,
        task_id: int,
        *,
        expected_version: int,
        column_id: int,
        index: int | None = None,
    ) -> TaskSnapshot:
        """Moves the task to a column, at `index` among its cards (default: last)."""
        with self.connection.begin_nested():
            task = self._load_for_change(actor_id, task_id)
            columns = dict(self._columns(task.board_id))
            if column_id not in columns:
                raise InvalidChangeError(f"Column {column_id} is not on board {task.board_id}")
            if task.version != expected_version:
                raise VersionConflictError(
                    f"Task {task.id} is at version {task.version}, not {expected_version}"
                )
            if columns[column_id] != (task.status == TaskStatus.DONE.value):
                # Moving into or out of a done column completes or reopens it.
                self._require_can_complete(actor_id, task)
            position = self._make_room(column_id, task.id, index)
            if columns[column_id]:
                changes: dict[str, Any] = {
                    "column_id": column_id,
                    "position": position,
                    "status": TaskStatus.DONE.value,
                }
                if task.status != TaskStatus.DONE.value:
                    changes["done_at"] = datetime.now(timezone.utc)
                return self._apply(actor_id, task, expected_version, changes)
            changes = {"column_id": column_id, "position": position}
            if task.status == TaskStatus.DONE.value:
                changes |= {"status": TaskStatus.ACTIVE.value, "done_at": None}
            return self._apply(actor_id, task, expected_version, changes)

    def _make_room(self, column_id: int, task_id: int, index: int | None) -> int:
        """Renumbers the column's other cards around `index`; returns the task's position.

        Other cards only change place, which nobody edits, so they keep
        their version and history.
        """
        others = list(
            self.connection.execute(
                select(Task.id)
                .where(Task.column_id == column_id, Task.id != task_id)
                .order_by(Task.position, Task.id)
            ).scalars()
        )
        if index is None or index > len(others):
            index = len(others)
        index = max(index, 0)
        for position, other_id in enumerate([*others[:index], None, *others[index:]]):
            if other_id is not None:
                self.connection.execute(
                    update(Task)
                    .where(Task.id == other_id, Task.position != position)
                    .values(position=position)
                )
        return index

    def update_task(
        self,
        actor_id: int,
        task_id: int,
        *,
        expected_version: int,
        changes: Mapping[str, Any],
    ) -> TaskSnapshot:
        """Edits the fields in EDITABLE_FIELDS (E2-T11)."""
        unknown = set(changes) - set(EDITABLE_FIELDS)
        if unknown:
            raise InvalidChangeError(f"Cannot edit {', '.join(sorted(unknown))}")
        with self.connection.begin_nested():
            task = self._load_for_change(actor_id, task_id)
            values = dict(changes)
            if "title" in values:
                values["title"] = str(values["title"]).strip()
                if not values["title"]:
                    raise InvalidChangeError("A task needs a title")
            if "priority" in values:
                try:
                    values["priority"] = TaskPriority(values["priority"]).value
                except ValueError as error:
                    raise InvalidChangeError(f"Unknown priority {values['priority']!r}") from error
            if values.get("recurrence_rule") is not None:
                try:
                    values["recurrence_rule"] = Recurrence(values["recurrence_rule"]).value
                except ValueError as error:
                    raise InvalidChangeError(
                        f"Unknown recurrence {values['recurrence_rule']!r}"
                    ) from error
            start_at = values.get("start_at", task.start_at)
            due_at = values.get("due_at", task.due_at)
            if start_at is not None and due_at is not None and start_at > due_at:
                raise InvalidChangeError("The start must not be after the due date")
            return self._apply(actor_id, task, expected_version, values)

    def assign_task(
        self,
        actor_id: int,
        task_id: int,
        *,
        expected_version: int,
        assignee_zulip_id: int | None,
    ) -> TaskSnapshot:
        with self.connection.begin_nested():
            task = self._load_for_change(actor_id, task_id)
            if assignee_zulip_id is not None:
                self._require_view(assignee_zulip_id, task.home_stream_id)
            return self._apply(
                actor_id, task, expected_version, {"assignee_zulip_id": assignee_zulip_id}
            )

    def _queue_notifications(
        self, actor_id: int, task: TaskSnapshot, field: str, old_value: Any, new_value: Any
    ) -> None:
        """Queues the change for the task's assignee and watchers (E2-T18).

        Nobody hears about their own changes (AT-E2-38).  A new assignee
        is told at once by the bot, so their digest skips the
        assignment; the previous assignee hears that they lost the task.
        """
        people = set(self._watcher_ids(task.id))
        if task.assignee_zulip_id is not None:
            people.add(task.assignee_zulip_id)
        if field == "assignee_zulip_id":
            people.discard(new_value)
        people.discard(actor_id)
        if not people:
            return
        self.connection.execute(
            insert(Notification),
            [
                {
                    "recipient_zulip_id": recipient,
                    "task_id": task.id,
                    "actor_zulip_id": actor_id,
                    "field": field,
                    "old_value": old_value,
                    "new_value": new_value,
                }
                for recipient in sorted(people)
            ],
        )

    def note_comment(self, actor_id: int, task: TaskSnapshot, message_id: int) -> None:
        """Queues a new message in the task's topic for the task's people."""
        self._queue_notifications(actor_id, task, "comment", None, message_id)

    def due_notification_recipients(self, queued_before: datetime) -> list[int]:
        """Recipients whose oldest queued change is older than `queued_before`."""
        return list(
            self.connection.execute(
                select(Notification.recipient_zulip_id)
                .where(Notification.sent_at.is_(None))
                .group_by(Notification.recipient_zulip_id)
                .having(func.min(Notification.created_at) <= queued_before)
                .order_by(Notification.recipient_zulip_id)
            ).scalars()
        )

    def take_notifications(self, recipient: int) -> list[QueuedChange]:
        """The recipient's queued changes, oldest first, marked as sent.

        The rows stay locked until the transaction ends, so a digest
        that fails to send rolls back and stays queued.
        """
        rows = self.connection.execute(
            select(
                Notification.id,
                Notification.task_id,
                Notification.actor_zulip_id,
                Notification.field,
                Notification.old_value,
                Notification.new_value,
                Task.number,
                Task.home_stream_id,
                Task.topic_name,
                Task.assignee_zulip_id,
            )
            .join(Task, Task.id == Notification.task_id)
            .where(Notification.recipient_zulip_id == recipient, Notification.sent_at.is_(None))
            .order_by(Notification.id)
            .with_for_update(of=Notification, skip_locked=True)
        ).all()
        changes = [QueuedChange(**row._asdict()) for row in rows]
        self.connection.execute(
            update(Notification)
            .where(Notification.id.in_([change.id for change in changes]))
            .values(sent_at=func.now())
        )
        return changes

    def _watcher_ids(self, task_id: int) -> list[int]:
        return list(
            self.connection.execute(
                select(TaskWatcher.user_zulip_id)
                .where(TaskWatcher.task_id == task_id)
                .order_by(TaskWatcher.created_at, TaskWatcher.user_zulip_id)
            ).scalars()
        )

    def watchers(self, actor_id: int, task_id: int) -> list[int]:
        """Who follows the task, in the order they started (E2-T13)."""
        self.get_task(actor_id, task_id)
        return self._watcher_ids(task_id)

    def set_watching(self, actor_id: int, task_id: int, user_id: int, watching: bool) -> list[int]:
        """Adds or removes a watcher; returns the watchers.

        Anyone who can see the task may change who follows it, as with
        the assignee; only people who can see its channel may follow it
        (G8, AT-E2-25).  Following is not a change to the task, so it
        neither bumps the version nor adds history.
        """
        with self.connection.begin_nested():
            task = self._load_for_change(actor_id, task_id)
            if watching:
                self._require_view(user_id, task.home_stream_id)
                self.connection.execute(
                    pg_insert(TaskWatcher)
                    .values(task_id=task_id, user_zulip_id=user_id)
                    .on_conflict_do_nothing()
                )
            else:
                self.connection.execute(
                    delete(TaskWatcher).where(
                        TaskWatcher.task_id == task_id, TaskWatcher.user_zulip_id == user_id
                    )
                )
            return self._watcher_ids(task_id)

    def _complete(
        self, actor_id: int, task: TaskSnapshot, expected_version: int, done_column_id: int
    ) -> TaskSnapshot:
        changes: dict[str, Any] = {"column_id": done_column_id, "status": TaskStatus.DONE.value}
        if task.status != TaskStatus.DONE.value:
            changes["done_at"] = datetime.now(timezone.utc)
        return self._apply(actor_id, task, expected_version, changes)

    def complete_task(self, actor_id: int, task_id: int, *, expected_version: int) -> TaskSnapshot:
        with self.connection.begin_nested():
            task = self._load_for_change(actor_id, task_id)
            self._require_can_complete(actor_id, task)
            done_columns = [cid for cid, is_done in self._columns(task.board_id) if is_done]
            if not done_columns:
                raise InvalidChangeError(f"Board {task.board_id} has no done column")
            completed = self._complete(actor_id, task, expected_version, done_columns[0])
            if task.recurrence_rule is not None and task.status != TaskStatus.DONE.value:
                self._repeat(actor_id, completed)
            return completed

    def next_occurrence_of(self, task_id: int) -> TaskSnapshot | None:
        """The task created when this recurring task was completed, if any."""
        next_id = self.connection.execute(
            select(Task.id).where(Task.parent_task_id == task_id)
        ).scalar_one_or_none()
        return None if next_id is None else _snapshot(self.connection, next_id)

    def _repeat(self, actor_id: int, task: TaskSnapshot) -> None:
        """Creates the next occurrence of a completed recurring task, once (AT-E3-07).

        Its dates move by the same amount, to the first step of the rule
        later than now; a task without dates is due at the next step
        from today, at the usual deadline time.
        """
        if self.next_occurrence_of(task.id) is not None:
            return
        rule = Recurrence(task.recurrence_rule)
        now = datetime.now(timezone.utc)
        anchor = task.due_at or task.start_at
        start_at: datetime | None
        due_at: datetime | None
        if anchor is None:
            today = now.astimezone(TIMEZONE).date()
            anchor = datetime.combine(today, DEFAULT_DUE_TIME, TIMEZONE)
            shift = next_occurrence(rule, anchor, now) - anchor
            start_at, due_at = None, anchor + shift
        else:
            shift = next_occurrence(rule, anchor, now) - anchor
            start_at = None if task.start_at is None else task.start_at + shift
            due_at = None if task.due_at is None else task.due_at + shift
        # The creator keeps following the task, unless they lost access
        # to its channel; then whoever completed it creates the next one.
        creator = task.creator_zulip_id
        if not self.access.can_view_stream(creator, task.home_stream_id):
            creator = actor_id
        assignee = task.assignee_zulip_id
        if assignee is not None and not self.access.can_view_stream(assignee, task.home_stream_id):
            assignee = None
        self.create_task(
            creator,
            board_id=task.board_id,
            title=task.title,
            home_stream_id=task.home_stream_id,
            assignee_zulip_id=assignee,
            priority=TaskPriority(task.priority),
            start_at=start_at,
            due_at=due_at,
            description=task.description,
            recurrence_rule=rule,
            parent_task_id=task.id,
        )

    def reopen_task(self, actor_id: int, task_id: int, *, expected_version: int) -> TaskSnapshot:
        """Moves a done task back to the column it was completed from."""
        with self.connection.begin_nested():
            task = self._load_for_change(actor_id, task_id)
            self._require_can_complete(actor_id, task)
            if task.status != TaskStatus.DONE.value:
                raise InvalidChangeError(f"Task {task_id} is not done")
            columns = self._columns(task.board_id)
            open_columns = {cid for cid, is_done in columns if not is_done}
            previous = self.connection.execute(
                select(TaskEvent.old_value)
                .where(TaskEvent.task_id == task_id, TaskEvent.field == "column_id")
                .order_by(TaskEvent.id.desc())
                .limit(1)
            ).scalar_one_or_none()
            column_id = previous if previous in open_columns else self._todo_column(task.board_id)
            return self._apply(
                actor_id,
                task,
                expected_version,
                {"column_id": column_id, "status": TaskStatus.ACTIVE.value, "done_at": None},
            )
