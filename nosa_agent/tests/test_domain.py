import ast
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import Connection, func, select

from nosa_agent.domain import (
    MAX_TOPIC_LENGTH,
    InvalidChangeError,
    NotVisibleError,
    PermissionDeniedError,
    ReadOnlyError,
    TaskService,
    TaskSnapshot,
    VersionConflictError,
    next_occurrence,
    task_topic_name,
)
from nosa_agent.events import TaskChange
from nosa_agent.store.models import BoardColumn, Recurrence, Task, TaskEvent, TaskPriority

STREAM = 10
OTHER_STREAM = 20
ALICE = 1
BOB = 2
OUTSIDER = 3
CAROL = 4
MODERATOR = 5
VN = timezone(timedelta(hours=7))
BUILT_IN = ["Cần làm", "Đang làm", "Chờ duyệt", "Xong"]


class FakeAccess:
    def __init__(self, visible: set[tuple[int, int]]) -> None:
        self.visible = visible

    def can_view_stream(self, user_id: int, stream_id: int) -> bool:
        return (user_id, stream_id) in self.visible

    def is_moderator(self, user_id: int) -> bool:
        return user_id == MODERATOR


@pytest.fixture
def service(connection: Connection) -> TaskService:
    access = FakeAccess(
        {
            (ALICE, STREAM),
            (BOB, STREAM),
            (CAROL, STREAM),
            (MODERATOR, STREAM),
            (ALICE, OTHER_STREAM),
        }
    )
    return TaskService(connection, access)


@pytest.fixture
def board_id(service: TaskService) -> int:
    return service.get_or_create_stream_board(ALICE, STREAM, "Bảng kênh")


def column_ids(connection: Connection, board_id: int) -> list[int]:
    return list(
        connection.execute(
            select(BoardColumn.id)
            .where(BoardColumn.board_id == board_id)
            .order_by(BoardColumn.position)
        ).scalars()
    )


def events(connection: Connection, task_id: int) -> list[Any]:
    return list(
        connection.execute(
            select(TaskEvent.kind, TaskEvent.field, TaskEvent.old_value, TaskEvent.new_value)
            .where(TaskEvent.task_id == task_id)
            .order_by(TaskEvent.id)
        ).all()
    )


def task_count(connection: Connection) -> int:
    return connection.execute(select(func.count()).select_from(Task)).scalar_one()


def create(service: TaskService, board_id: int, **overrides: Any) -> TaskSnapshot:
    values: dict[str, Any] = {
        "board_id": board_id,
        "title": "Gửi báo giá",
        "home_stream_id": STREAM,
        "assignee_zulip_id": BOB,
    }
    task, _ = service.create_task(ALICE, **(values | overrides))
    return task


def test_stream_board_is_created_once_with_default_columns(
    service: TaskService, connection: Connection, board_id: int
) -> None:
    assert service.get_or_create_stream_board(ALICE, STREAM, "Khác") == board_id
    names = connection.execute(
        select(BoardColumn.name, BoardColumn.is_done_column)
        .where(BoardColumn.board_id == board_id)
        .order_by(BoardColumn.position)
    ).all()
    assert [name for name, _ in names] == BUILT_IN
    assert [is_done for _, is_done in names] == [False, False, False, True]


def test_create_task(service: TaskService, connection: Connection, board_id: int) -> None:
    due = datetime(2026, 12, 8, 17, 0, tzinfo=VN)
    task = create(service, board_id, priority=TaskPriority.HIGH, due_at=due)
    assert task.column_id == column_ids(connection, board_id)[0]
    assert task.status == "active"
    assert task.priority == "high"
    assert task.due_at == due
    assert task.version == 1
    [event] = events(connection, task.id)
    assert event.kind == "created"
    assert event.old_value is None
    assert event.new_value["title"] == "Gửi báo giá"
    assert event.new_value["due_at"] == due.isoformat()
    assert task.topic_name == f"#{task.number} Gửi báo giá"
    assert event.new_value["topic_name"] == task.topic_name


def test_long_titles_fit_in_a_topic() -> None:
    name = task_topic_name(1234, "Chuẩn bị hồ sơ " * 10)
    assert len(name) == MAX_TOPIC_LENGTH
    assert name.startswith("#1234 Chuẩn bị hồ sơ")
    assert name.endswith("…")


def test_create_task_is_idempotent_per_source_message(
    service: TaskService, connection: Connection, board_id: int
) -> None:
    first, first_created = service.create_task(
        ALICE, board_id=board_id, title="Gửi báo giá", home_stream_id=STREAM, source_message_id=500
    )
    second, second_created = service.create_task(
        ALICE, board_id=board_id, title="Khác", home_stream_id=STREAM, source_message_id=500
    )
    assert (first_created, second_created) == (True, False)
    assert second == first
    assert task_count(connection) == 1
    assert len(events(connection, first.id)) == 1


@pytest.mark.parametrize(
    "overrides",
    [
        # The actor cannot see the channel.
        {"home_stream_id": OTHER_STREAM, "assignee_zulip_id": None, "actor": BOB},
        # The assignee cannot see the channel (AT-E1-14).
        {"assignee_zulip_id": OUTSIDER},
    ],
)
def test_create_task_requires_channel_access(
    service: TaskService, connection: Connection, board_id: int, overrides: dict[str, Any]
) -> None:
    actor = overrides.pop("actor", ALICE)
    values: dict[str, Any] = {
        "board_id": board_id,
        "title": "Việc",
        "home_stream_id": STREAM,
        "assignee_zulip_id": BOB,
    }
    with pytest.raises(PermissionDeniedError):
        service.create_task(actor, **(values | overrides))
    assert task_count(connection) == 0


def test_create_task_rejects_start_after_due(service: TaskService, board_id: int) -> None:
    due = datetime(2026, 12, 8, tzinfo=VN)
    with pytest.raises(InvalidChangeError):
        create(service, board_id, start_at=due + timedelta(days=1), due_at=due)


def test_each_changed_field_gets_one_event(
    service: TaskService, connection: Connection, board_id: int
) -> None:
    # AT-E1-05
    task = create(service, board_id)
    todo, doing, _, _ = column_ids(connection, board_id)

    moved = service.move_task(BOB, task.id, expected_version=1, column_id=doing)
    assert moved.version == 2
    assert [tuple(e) for e in events(connection, task.id)[1:]] == [
        ("changed", "column_id", todo, doing)
    ]

    reassigned = service.assign_task(ALICE, task.id, expected_version=2, assignee_zulip_id=ALICE)
    assert reassigned.version == 3
    assert tuple(events(connection, task.id)[-1]) == ("changed", "assignee_zulip_id", BOB, ALICE)


def test_unchanged_value_records_nothing(
    service: TaskService, connection: Connection, board_id: int
) -> None:
    task = create(service, board_id)
    same = service.assign_task(ALICE, task.id, expected_version=1, assignee_zulip_id=BOB)
    assert same.version == 1
    assert len(events(connection, task.id)) == 1


def test_stale_version_is_rejected(
    service: TaskService, connection: Connection, board_id: int
) -> None:
    # AT-E1-06
    task = create(service, board_id)
    doing = column_ids(connection, board_id)[1]
    service.move_task(ALICE, task.id, expected_version=1, column_id=doing)

    with pytest.raises(VersionConflictError):
        service.assign_task(ALICE, task.id, expected_version=1, assignee_zulip_id=ALICE)
    current = service.get_task(ALICE, task.id)
    assert current.assignee_zulip_id == BOB
    assert current.version == 2
    assert len(events(connection, task.id)) == 2


def test_complete_and_reopen_returns_to_previous_column(
    service: TaskService, connection: Connection, board_id: int
) -> None:
    task = create(service, board_id)
    _, doing, _, done = column_ids(connection, board_id)
    service.move_task(BOB, task.id, expected_version=1, column_id=doing)

    completed = service.complete_task(BOB, task.id, expected_version=2)
    assert completed.status == "done"
    assert completed.column_id == done
    assert completed.done_at is not None
    assert {e.field for e in events(connection, task.id)[-3:]} == {
        "column_id",
        "status",
        "done_at",
    }

    reopened = service.reopen_task(BOB, task.id, expected_version=3)
    assert reopened.status == "active"
    assert reopened.column_id == doing
    assert reopened.done_at is None


def test_moving_into_and_out_of_done_column_updates_status(
    service: TaskService, connection: Connection, board_id: int
) -> None:
    task = create(service, board_id)
    todo, _, _, done = column_ids(connection, board_id)
    assert service.move_task(BOB, task.id, expected_version=1, column_id=done).status == "done"
    back = service.move_task(BOB, task.id, expected_version=2, column_id=todo)
    assert back.status == "active"
    assert back.done_at is None


def test_changes_require_channel_access(service: TaskService, board_id: int) -> None:
    task = create(service, board_id)
    with pytest.raises(PermissionDeniedError):
        service.complete_task(OUTSIDER, task.id, expected_version=1)
    with pytest.raises(PermissionDeniedError):
        service.get_task(OUTSIDER, task.id)


def test_reopen_requires_done_task(service: TaskService, board_id: int) -> None:
    task = create(service, board_id)
    with pytest.raises(InvalidChangeError):
        service.reopen_task(ALICE, task.id, expected_version=1)


def test_only_domain_uses_task_tables() -> None:
    # AT-E1-07
    package = Path(__file__).parent.parent / "src" / "nosa_agent"
    allowed = {package / "domain.py", package / "store" / "models.py"}
    offenders = []
    for path in package.rglob("*.py"):
        if path in allowed:
            continue
        for node in ast.walk(ast.parse(path.read_text())):
            if isinstance(node, ast.ImportFrom) and node.module == "nosa_agent.store.models":
                names = {alias.name for alias in node.names}
                if names & {"Task", "TaskEvent", "*"}:
                    offenders.append(str(path.relative_to(package)))
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                text = node.value.lower()
                if any(f"{verb} tasks" in text for verb in ("insert into", "update")):
                    offenders.append(str(path.relative_to(package)))
    assert offenders == []


def test_open_tasks_watched_by_and_done_tasks(
    service: TaskService, connection: Connection, board_id: int
) -> None:
    # Alice creates each task for Bob, so she follows them.
    late = create(service, board_id, title="Muộn", due_at=datetime(2026, 12, 9, tzinfo=VN))
    soon = create(service, board_id, title="Sớm", due_at=datetime(2026, 12, 7, tzinfo=VN))
    first_done = create(service, board_id, title="Xong trước")
    last_done = create(service, board_id, title="Xong sau")
    service.complete_task(BOB, first_done.id, expected_version=1)
    service.complete_task(BOB, last_done.id, expected_version=1)
    create(service, board_id, title="Của Alice", assignee_zulip_id=ALICE)

    titles = [task.title for task in service.open_tasks_watched_by(ALICE)]
    assert titles == [soon.title, late.title]
    assert service.open_tasks_watched_by(BOB) == []
    titles = [task.title for task in service.done_tasks_assigned_to(BOB, 10)]
    assert titles == [last_done.title, first_done.title]
    assert [task.title for task in service.done_tasks_assigned_to(BOB, 1)] == [last_done.title]


def test_open_tasks_assigned_to(
    service: TaskService, connection: Connection, board_id: int
) -> None:
    other_board = service.get_or_create_stream_board(ALICE, OTHER_STREAM, "Khác")
    due_late = datetime(2026, 12, 9, 17, 0, tzinfo=VN)
    due_soon = datetime(2026, 12, 7, 17, 0, tzinfo=VN)
    no_due_low = create(service, board_id, title="Không hạn", priority=TaskPriority.LOW)
    no_due_urgent = create(service, board_id, title="Không hạn gấp", priority=TaskPriority.URGENT)
    late = create(service, board_id, title="Muộn", due_at=due_late)
    soon_low = create(
        service, board_id, title="Sớm thấp", due_at=due_soon, priority=TaskPriority.LOW
    )
    soon_high = create(
        service, board_id, title="Sớm cao", due_at=due_soon, priority=TaskPriority.HIGH
    )
    done = create(service, board_id, title="Xong rồi")
    service.complete_task(BOB, done.id, expected_version=1)
    create(service, board_id, title="Của Alice", assignee_zulip_id=ALICE)
    # Bob cannot see OTHER_STREAM, so its task is hidden from him.
    service.create_task(ALICE, board_id=other_board, title="Kênh khác", home_stream_id=OTHER_STREAM)
    titles = [task.title for task in service.open_tasks_assigned_to(BOB)]
    assert titles == [
        soon_high.title,
        soon_low.title,
        late.title,
        no_due_urgent.title,
        no_due_low.title,
    ]


def test_only_task_people_and_moderators_complete(service: TaskService, board_id: int) -> None:
    task = create(service, board_id)
    with pytest.raises(PermissionDeniedError):
        service.complete_task(CAROL, task.id, expected_version=1)
    done = service.complete_task(MODERATOR, task.id, expected_version=1)
    with pytest.raises(PermissionDeniedError):
        service.reopen_task(CAROL, task.id, expected_version=done.version)
    # The creator can reopen it.
    service.reopen_task(ALICE, task.id, expected_version=done.version)


def test_find_task_by_card_and_topic(
    service: TaskService, connection: Connection, board_id: int
) -> None:
    task = create(service, board_id)
    service.attach_card(task.id, 777)
    found = service.find_task_by_card(777)
    assert found is not None
    assert found.id == task.id
    assert found.version == 1
    assert len(events(connection, task.id)) == 1
    assert service.find_task_by_card(778) is None
    assert service.find_task_by_topic(STREAM, task.topic_name) == found
    assert service.find_task_by_topic(STREAM, "khác") is None


def test_sync_topic_move(service: TaskService, connection: Connection, board_id: int) -> None:
    # AT-E1-19
    task = create(service, board_id)
    moved = service.sync_topic_move(
        CAROL,
        old_stream_id=STREAM,
        old_topic=task.topic_name,
        new_stream_id=STREAM,
        new_topic="#1 Báo giá khách A",
    )
    assert moved is not None
    assert moved.topic_name == "#1 Báo giá khách A"
    assert moved.version == 2
    assert tuple(events(connection, task.id)[-1]) == (
        "changed",
        "topic_name",
        task.topic_name,
        "#1 Báo giá khách A",
    )
    assert (
        service.sync_topic_move(
            CAROL, old_stream_id=STREAM, old_topic="khác", new_stream_id=STREAM, new_topic="x"
        )
        is None
    )


def test_archived_channel_tasks_are_read_only(service: TaskService, board_id: int) -> None:
    # AT-E1-20
    task = create(service, board_id)
    service.set_stream_archived(STREAM, True)
    with pytest.raises(ReadOnlyError):
        service.complete_task(BOB, task.id, expected_version=1)
    with pytest.raises(ReadOnlyError):
        service.assign_task(ALICE, task.id, expected_version=1, assignee_zulip_id=ALICE)
    assert service.get_task(BOB, task.id).status == "active"

    service.set_stream_archived(STREAM, False)
    assert service.complete_task(BOB, task.id, expected_version=1).status == "done"


def test_detach_card(service: TaskService, board_id: int) -> None:
    task = create(service, board_id)
    service.attach_card(task.id, 900)
    service.detach_card([899, 900])
    assert service.find_task_by_card(900) is None


def test_every_change_notifies_the_board(
    service: TaskService, board_id: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    """E2-T04: the Việc web app hears of creations and changes, not of no-ops."""
    sent: list[TaskChange] = []
    monkeypatch.setattr(
        "nosa_agent.domain.notify_task_changed", lambda connection, change: sent.append(change)
    )
    task = create(service, board_id)
    done = service.complete_task(BOB, task.id, expected_version=task.version)
    service.move_task(ALICE, task.id, expected_version=done.version, column_id=done.column_id)
    moved = service.sync_topic_move(
        ALICE,
        old_stream_id=STREAM,
        old_topic=done.topic_name,
        new_stream_id=OTHER_STREAM,
        new_topic=done.topic_name,
    )
    assert moved is not None
    assert sent == [
        TaskChange(task.id, board_id, 1, STREAM),
        TaskChange(task.id, board_id, 2, STREAM),
        TaskChange(task.id, board_id, 3, OTHER_STREAM, old_home_stream_id=STREAM),
    ]


def test_visible_boards_and_board_columns(service: TaskService, board_id: int) -> None:
    secret = service.get_or_create_stream_board(ALICE, OTHER_STREAM, "Bảng riêng")
    assert [board.id for board in service.visible_boards(ALICE)] == [board_id, secret]
    assert [board.id for board in service.visible_boards(BOB)] == [board_id]
    info, columns = service.get_board(BOB, board_id)
    assert info.name == "Bảng kênh"
    assert info.stream_id == STREAM
    assert [column.name for column in columns] == BUILT_IN
    assert [column.is_done_column for column in columns] == [False, False, False, True]
    with pytest.raises(NotVisibleError):
        service.get_board(BOB, secret)


def test_move_task_to_an_index(service: TaskService, connection: Connection, board_id: int) -> None:
    """AT-E2-11: cards keep the order they were dropped in."""
    first, second, third = (create(service, board_id, title=title) for title in "ABC")
    todo, doing, _, done = column_ids(connection, board_id)

    moved = service.move_task(ALICE, third.id, expected_version=1, column_id=todo, index=0)
    assert moved.version == 2
    tasks, _ = service.list_board_tasks(ALICE, board_id, offset=0, limit=10)
    assert [task.title for task in tasks] == ["C", "A", "B"]
    # Only the moved card gets a new version.
    assert [task.version for task in tasks] == [2, 1, 1]

    service.move_task(ALICE, first.id, expected_version=1, column_id=doing)
    service.move_task(ALICE, second.id, expected_version=1, column_id=doing, index=0)
    tasks, _ = service.list_board_tasks(ALICE, board_id, offset=0, limit=10)
    assert [(task.title, task.column_id) for task in tasks] == [
        ("C", todo),
        ("B", doing),
        ("A", doing),
    ]

    finished = service.move_task(ALICE, third.id, expected_version=2, column_id=done)
    assert finished.status == "done"
    assert finished.done_at is not None
    with pytest.raises(VersionConflictError):
        service.move_task(ALICE, third.id, expected_version=2, column_id=todo)


def test_update_task(service: TaskService, connection: Connection, board_id: int) -> None:
    task = create(service, board_id)
    due = datetime(2026, 12, 20, 17, tzinfo=VN)
    updated = service.update_task(
        BOB,
        task.id,
        expected_version=1,
        changes={"title": "  Gửi báo giá mới ", "description": "Gồm **VAT**", "due_at": due},
    )
    assert updated.title == "Gửi báo giá mới"
    assert updated.description == "Gồm **VAT**"
    assert updated.due_at == due
    assert updated.version == 2
    # The chat topic keeps its name.
    assert updated.topic_name == task.topic_name
    assert [entry.field for entry in service.task_history(BOB, task.id)] == [
        None,
        "title",
        "description",
        "due_at",
    ]

    with pytest.raises(InvalidChangeError):
        service.update_task(
            BOB, task.id, expected_version=2, changes={"start_at": due + timedelta(days=1)}
        )
    with pytest.raises(InvalidChangeError):
        service.update_task(BOB, task.id, expected_version=2, changes={"title": " "})
    with pytest.raises(InvalidChangeError):
        service.update_task(BOB, task.id, expected_version=2, changes={"priority": "huge"})
    with pytest.raises(InvalidChangeError):
        service.update_task(BOB, task.id, expected_version=2, changes={"status": "done"})
    with pytest.raises(NotVisibleError):
        service.task_history(OUTSIDER, task.id)


def test_only_task_people_complete_by_moving(
    service: TaskService, connection: Connection, board_id: int
) -> None:
    """Dragging into or out of a done column follows AT-E1-17, like ✅ in chat."""
    task = create(service, board_id)
    todo, doing, _, done = column_ids(connection, board_id)
    # Carol can see the channel but is neither the assignee nor the creator.
    moved = service.move_task(CAROL, task.id, expected_version=1, column_id=doing)
    with pytest.raises(PermissionDeniedError):
        service.move_task(CAROL, task.id, expected_version=moved.version, column_id=done)
    finished = service.move_task(MODERATOR, task.id, expected_version=moved.version, column_id=done)
    with pytest.raises(PermissionDeniedError):
        service.move_task(CAROL, task.id, expected_version=finished.version, column_id=todo)
    service.move_task(BOB, task.id, expected_version=finished.version, column_id=todo)


def test_creator_follows_tasks_given_to_others(
    service: TaskService, connection: Connection, board_id: int
) -> None:
    assert service.watchers(ALICE, create(service, board_id).id) == [ALICE]
    own = create(service, board_id, assignee_zulip_id=ALICE)
    assert service.watchers(ALICE, own.id) == []


def test_watchers_must_see_the_channel(service: TaskService, board_id: int) -> None:
    """AT-E2-25."""
    task = create(service, board_id)
    assert service.set_watching(BOB, task.id, CAROL, watching=True) == [ALICE, CAROL]
    # Following twice changes nothing.
    assert service.set_watching(CAROL, task.id, CAROL, watching=True) == [ALICE, CAROL]
    with pytest.raises(NotVisibleError):
        service.set_watching(ALICE, task.id, OUTSIDER, watching=True)
    with pytest.raises(NotVisibleError):
        service.set_watching(OUTSIDER, task.id, OUTSIDER, watching=True)
    with pytest.raises(NotVisibleError):
        service.watchers(OUTSIDER, task.id)
    assert service.set_watching(ALICE, task.id, ALICE, watching=False) == [CAROL]


def test_following_is_not_a_task_change(
    service: TaskService, connection: Connection, board_id: int
) -> None:
    task = create(service, board_id)
    service.set_watching(BOB, task.id, CAROL, watching=True)
    assert service.get_task(BOB, task.id).version == task.version
    assert [event.kind for event in events(connection, task.id)] == ["created"]


@pytest.mark.parametrize(
    ("rule", "after", "now", "expected"),
    [
        (
            Recurrence.DAILY,
            datetime(2026, 12, 7, 17, tzinfo=VN),
            datetime(2026, 12, 7, 18, tzinfo=VN),
            datetime(2026, 12, 8, 17, tzinfo=VN),
        ),
        # Done late: skips to the first step still ahead.
        (
            Recurrence.DAILY,
            datetime(2026, 12, 1, 17, tzinfo=VN),
            datetime(2026, 12, 7, 18, tzinfo=VN),
            datetime(2026, 12, 8, 17, tzinfo=VN),
        ),
        # Done early: still the next step, not the same deadline.
        (
            Recurrence.WEEKLY,
            datetime(2026, 12, 14, 17, tzinfo=VN),
            datetime(2026, 12, 9, 9, tzinfo=VN),
            datetime(2026, 12, 21, 17, tzinfo=VN),
        ),
        (
            Recurrence.MONTHLY,
            datetime(2027, 1, 31, 17, tzinfo=VN),
            datetime(2027, 1, 31, 18, tzinfo=VN),
            datetime(2027, 2, 28, 17, tzinfo=VN),
        ),
        (
            Recurrence.MONTHLY,
            datetime(2027, 1, 31, 17, tzinfo=VN),
            datetime(2027, 3, 1, 9, tzinfo=VN),
            datetime(2027, 3, 31, 17, tzinfo=VN),
        ),
        (
            Recurrence.MONTHLY,
            datetime(2026, 12, 15, 17, tzinfo=VN),
            datetime(2026, 12, 16, 9, tzinfo=VN),
            datetime(2027, 1, 15, 17, tzinfo=VN),
        ),
    ],
)
def test_next_occurrence(
    rule: Recurrence, after: datetime, now: datetime, expected: datetime
) -> None:
    assert next_occurrence(rule, after, now) == expected


def make_recurring(
    service: TaskService, board_id: int, rule: Recurrence = Recurrence.WEEKLY, **dates: Any
) -> TaskSnapshot:
    task, _ = service.create_task(
        ALICE,
        board_id=board_id,
        title="Gửi báo cáo tuần",
        home_stream_id=STREAM,
        assignee_zulip_id=BOB,
        priority=TaskPriority.HIGH,
        description="Theo mẫu chung",
        recurrence_rule=rule,
        **dates,
    )
    return task


def test_completing_a_recurring_task_creates_the_next_once(
    service: TaskService, board_id: int
) -> None:
    """AT-E3-07."""
    due = datetime.now(VN).replace(microsecond=0) + timedelta(days=2)
    task = make_recurring(service, board_id, start_at=due - timedelta(days=1), due_at=due)
    done = service.complete_task(BOB, task.id, expected_version=task.version)
    after = service.next_occurrence_of(task.id)
    assert after is not None
    assert after.id != task.id
    assert after.status == "active"
    assert after.column_id == column_ids(service.connection, board_id)[0]
    assert after.due_at == due + timedelta(weeks=1)
    assert after.start_at == due + timedelta(weeks=1) - timedelta(days=1)
    assert (after.title, after.description, after.priority) == (
        "Gửi báo cáo tuần",
        "Theo mẫu chung",
        "high",
    )
    assert (after.assignee_zulip_id, after.creator_zulip_id) == (BOB, ALICE)
    assert after.recurrence_rule == "weekly"
    assert after.card_message_id is None

    # Reopening and completing again does not create another.
    reopened = service.reopen_task(BOB, task.id, expected_version=done.version)
    service.complete_task(BOB, task.id, expected_version=reopened.version)
    count = service.connection.execute(
        select(func.count()).select_from(Task).where(Task.parent_task_id == task.id)
    ).scalar_one()
    assert count == 1


def test_recurring_task_without_dates_is_due_next_step(service: TaskService, board_id: int) -> None:
    task = make_recurring(service, board_id, Recurrence.DAILY)
    service.complete_task(BOB, task.id, expected_version=task.version)
    after = service.next_occurrence_of(task.id)
    assert after is not None
    assert after.start_at is None
    assert after.due_at is not None
    local_due = after.due_at.astimezone(VN)
    assert local_due.date() == datetime.now(VN).date() + timedelta(days=1)
    assert (local_due.hour, local_due.minute) == (17, 0)


def test_next_occurrence_drops_an_assignee_who_left(connection: Connection, board_id: int) -> None:
    access = FakeAccess({(ALICE, STREAM), (BOB, STREAM)})
    service = TaskService(connection, access)
    task = make_recurring(service, board_id)
    access.visible.discard((BOB, STREAM))
    service.complete_task(ALICE, task.id, expected_version=task.version)
    after = service.next_occurrence_of(task.id)
    assert after is not None
    assert after.assignee_zulip_id is None


def test_one_off_task_does_not_repeat(service: TaskService, board_id: int) -> None:
    task, _ = service.create_task(ALICE, board_id=board_id, title="Một lần", home_stream_id=STREAM)
    service.complete_task(ALICE, task.id, expected_version=task.version)
    assert service.next_occurrence_of(task.id) is None


def test_edit_recurrence(service: TaskService, board_id: int) -> None:
    task, _ = service.create_task(ALICE, board_id=board_id, title="Chốt sổ", home_stream_id=STREAM)
    task = service.update_task(
        ALICE, task.id, expected_version=task.version, changes={"recurrence_rule": "monthly"}
    )
    assert task.recurrence_rule == "monthly"
    with pytest.raises(InvalidChangeError):
        service.update_task(
            ALICE, task.id, expected_version=task.version, changes={"recurrence_rule": "yearly"}
        )
    task = service.update_task(
        ALICE, task.id, expected_version=task.version, changes={"recurrence_rule": None}
    )
    assert task.recurrence_rule is None


def board_column_names(service: TaskService, board_id: int) -> list[str]:
    return [column.name for column in service.get_board(ALICE, board_id)[1]]


def test_add_status_to_every_board(service: TaskService, board_id: int) -> None:
    with pytest.raises(PermissionDeniedError):
        service.add_status(ALICE, name="Backlog", position=0)
    backlog = service.add_status(MODERATOR, name=" Backlog ", position=0)
    service.add_status(MODERATOR, name="Đang test", position=3, color="#1a7f37")
    expected = ["Backlog", "Cần làm", "Đang làm", "Đang test", "Chờ duyệt", "Xong"]
    assert [status.name for status in service.statuses()] == expected
    assert board_column_names(service, board_id) == expected
    # Boards made later get them too.
    other = service.get_or_create_stream_board(ALICE, OTHER_STREAM, "Bảng khác")
    assert board_column_names(service, other) == expected
    assert not backlog.locked
    # New tasks still start in "Cần làm", not in the first column.
    task = create(service, board_id)
    todo = service.get_board(ALICE, board_id)[1][1]
    assert (todo.name, task.column_id) == ("Cần làm", todo.id)


def test_status_rules(service: TaskService, board_id: int) -> None:
    with pytest.raises(InvalidChangeError):
        service.add_status(MODERATOR, name="Sau cùng", position=4)
    with pytest.raises(InvalidChangeError):
        service.add_status(MODERATOR, name="can lam", position=0)
    with pytest.raises(InvalidChangeError):
        service.add_status(MODERATOR, name="Đẹp", position=0, color="red")
    todo = service.statuses()[0]
    assert todo.locked
    with pytest.raises(InvalidChangeError):
        service.update_status(MODERATOR, todo.id, name="Việc mới")
    with pytest.raises(InvalidChangeError):
        service.delete_status(MODERATOR, todo.id, move_to=service.statuses()[1].id)


def test_update_status(service: TaskService, board_id: int) -> None:
    testing = service.add_status(MODERATOR, name="Đang test", position=2)
    with pytest.raises(PermissionDeniedError):
        service.update_status(ALICE, testing.id, name="Kiểm thử")
    testing = service.update_status(
        MODERATOR, testing.id, name="Kiểm thử", color="#cf222e", position=0
    )
    assert (testing.name, testing.color, testing.position) == ("Kiểm thử", "#cf222e", 0)
    assert board_column_names(service, board_id) == ["Kiểm thử", *BUILT_IN]
    with pytest.raises(InvalidChangeError):
        # After "Xong".
        service.update_status(MODERATOR, testing.id, position=4)
    testing = service.update_status(MODERATOR, testing.id, clear_color=True, position=3)
    assert testing.color is None
    assert board_column_names(service, board_id) == [*BUILT_IN[:3], "Kiểm thử", "Xong"]


def test_delete_status_moves_its_tasks(service: TaskService, board_id: int) -> None:
    testing = service.add_status(MODERATOR, name="Đang test", position=2)
    testing_column = service.get_board(ALICE, board_id)[1][2]
    task = create(service, board_id)
    task = service.move_task(
        ALICE, task.id, expected_version=task.version, column_id=testing_column.id
    )
    done = service.statuses()[-1]
    with pytest.raises(InvalidChangeError):
        service.delete_status(MODERATOR, testing.id, move_to=testing.id)
    service.delete_status(MODERATOR, testing.id, move_to=done.id)
    assert [status.name for status in service.statuses()] == BUILT_IN
    assert board_column_names(service, board_id) == BUILT_IN
    moved = service.get_task(ALICE, task.id)
    assert moved.column_id == service.get_board(ALICE, board_id)[1][-1].id
    assert (moved.status, moved.done_at is not None) == ("done", True)
