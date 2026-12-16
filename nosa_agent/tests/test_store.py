from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import (
    URL,
    Connection,
    Engine,
    Executable,
    insert,
    inspect,
    select,
    text,
    update,
)
from sqlalchemy.exc import DBAPIError, IntegrityError

from nosa_agent.store import db
from nosa_agent.store.models import Base, Board, BoardColumn, Status, StatusKind, Task, TaskEvent

NOW = datetime(2026, 12, 5, 9, 0, tzinfo=timezone(timedelta(hours=7)))


def test_upgrade_downgrade_upgrade(db_url: URL, migrated_engine: Engine) -> None:
    # AT-E1-03
    db.downgrade(db_url)
    tables = set(inspect(migrated_engine).get_table_names())
    assert tables <= {"alembic_version"}

    db.upgrade(db_url)
    tables = set(inspect(migrated_engine).get_table_names())
    assert {"boards", "board_columns", "tasks", "task_events", "agent_settings"} <= tables


def test_models_match_migrations(migrated_engine: Engine) -> None:
    with migrated_engine.connect() as connection:
        diff = compare_metadata(MigrationContext.configure(connection), Base.metadata)
    assert diff == []


def make_board(connection: Connection, stream_id: int = 10) -> tuple[int, int]:
    board_id = connection.execute(
        insert(Board).values(stream_id=stream_id, name="Bảng").returning(Board.id)
    ).scalar_one()
    column_id = connection.execute(
        insert(BoardColumn)
        .values(
            board_id=board_id,
            name="Cần làm",
            position=0,
            status_id=select(Status.id)
            .where(Status.kind == StatusKind.TODO.value)
            .scalar_subquery(),
        )
        .returning(BoardColumn.id)
    ).scalar_one()
    return board_id, column_id


def task_values(board_id: int, column_id: int, **overrides: Any) -> dict[str, Any]:
    values: dict[str, Any] = {
        "board_id": board_id,
        "column_id": column_id,
        "position": 0,
        "title": "Gửi báo giá",
        "creator_zulip_id": 1,
        "home_stream_id": 10,
        "topic_name": "#1 Gửi báo giá",
    }
    return values | overrides


def insert_task(connection: Connection, **values: Any) -> int:
    return connection.execute(insert(Task).values(**values).returning(Task.id)).scalar_one()


def assert_rejected(connection: Connection, statement: Any) -> None:
    with pytest.raises(IntegrityError), connection.begin_nested():
        connection.execute(statement)


def test_task_defaults(connection: Connection) -> None:
    board_id, column_id = make_board(connection)
    first = insert_task(connection, **task_values(board_id, column_id))
    second = insert_task(connection, **task_values(board_id, column_id, position=1))
    rows = connection.execute(
        select(Task.number, Task.status, Task.priority, Task.version).order_by(Task.id)
    ).all()
    assert [row.status for row in rows] == ["active", "active"]
    assert [row.priority for row in rows] == ["medium", "medium"]
    assert [row.version for row in rows] == [1, 1]
    assert rows[1].number == rows[0].number + 1
    assert first != second


@pytest.mark.parametrize(
    "overrides",
    [
        {"status": "finished"},
        {"priority": "critical"},
        {"start_at": NOW, "due_at": NOW - timedelta(minutes=1)},
        {"version": 0},
    ],
)
def test_task_constraints(connection: Connection, overrides: dict[str, Any]) -> None:
    # AT-E1-04
    board_id, column_id = make_board(connection)
    assert_rejected(
        connection, insert(Task).values(**task_values(board_id, column_id, **overrides))
    )


def test_start_equal_to_due_is_allowed(connection: Connection) -> None:
    board_id, column_id = make_board(connection)
    insert_task(connection, **task_values(board_id, column_id, start_at=NOW, due_at=NOW))


def test_board_needs_exactly_one_owner(connection: Connection) -> None:
    # AT-E1-04
    assert_rejected(connection, insert(Board).values(name="Không chủ"))
    assert_rejected(connection, insert(Board).values(name="Hai chủ", project_id=1, stream_id=2))
    connection.execute(insert(Board).values(name="Dự án", project_id=1))


def test_source_message_creates_one_task(connection: Connection) -> None:
    board_id, column_id = make_board(connection)
    insert_task(connection, **task_values(board_id, column_id, source_message_id=42))
    assert_rejected(
        connection,
        insert(Task).values(**task_values(board_id, column_id, position=1, source_message_id=42)),
    )


def test_task_events_are_append_only(connection: Connection) -> None:
    board_id, column_id = make_board(connection)
    task_id = insert_task(connection, **task_values(board_id, column_id))
    connection.execute(
        insert(TaskEvent).values(
            task_id=task_id,
            actor_zulip_id=1,
            kind="created",
            field=None,
            old_value=None,
            new_value={"title": "Gửi báo giá"},
        )
    )
    statements: list[Executable] = [
        update(TaskEvent).values(kind="edited"),
        text("DELETE FROM task_events"),
        text("TRUNCATE task_events"),
    ]
    for statement in statements:
        with (
            pytest.raises(DBAPIError, match="cannot be updated or deleted"),
            connection.begin_nested(),
        ):
            connection.execute(statement)
