"""Tables in the nosa_agent database (NOSA_PLAN.md section 2.2).

Zulip objects are referenced by their Zulip IDs (users, streams,
messages); there are no foreign keys into the Zulip database (G2).
Only the domain layer writes to `tasks` (AT-E1-07).
"""

import enum
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    Integer,
    MetaData,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


class TaskStatus(enum.Enum):
    PENDING_CONFIRM = "pending_confirm"
    ACTIVE = "active"
    DONE = "done"
    CANCELLED = "cancelled"


class TaskPriority(enum.Enum):
    URGENT = "urgent"
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


class Recurrence(enum.Enum):
    """How often a recurring task comes back once done (E3-T05)."""

    DAILY = "daily"
    WEEKLY = "weekly"
    MONTHLY = "monthly"


def _in_values(column: str, values: type[enum.Enum]) -> str:
    quoted = ", ".join(f"'{member.value}'" for member in values)
    return f"{column} IN ({quoted})"


class Board(Base):
    """A kanban board, owned by exactly one project or one channel."""

    __tablename__ = "boards"
    __table_args__ = (
        CheckConstraint("(project_id IS NULL) <> (stream_id IS NULL)", name="exactly_one_owner"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    # References projects.id, which arrives with E2.
    project_id: Mapped[int | None] = mapped_column(BigInteger, unique=True)
    stream_id: Mapped[int | None] = mapped_column(BigInteger, unique=True)
    name: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # Set while the board's channel is archived; its tasks are read-only.
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class StatusKind(enum.Enum):
    """The organization's four built-in statuses, and the ones it adds."""

    TODO = "todo"
    DOING = "doing"
    REVIEW = "review"
    DONE = "done"
    CUSTOM = "custom"


class Status(Base):
    """A status that every board has as a column, in this order.

    Administrators and moderators add custom statuses; the built-in
    ones can't be renamed, moved or deleted, and "done" stays last.
    """

    __tablename__ = "statuses"
    __table_args__ = (
        Index("uq_statuses_position", "position", unique=True),
        Index(
            "uq_statuses_kind",
            "kind",
            unique=True,
            postgresql_where=text("kind <> 'custom'"),
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    name: Mapped[str] = mapped_column(Text)
    position: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(Text, server_default=StatusKind.CUSTOM.value)
    # A CSS color; built-in statuses use the app's own colors.
    color: Mapped[str | None] = mapped_column(Text)


class BoardColumn(Base):
    __tablename__ = "board_columns"
    __table_args__ = (
        CheckConstraint("wip_limit IS NULL OR wip_limit > 0", name="wip_limit_positive"),
        Index("uq_board_columns_board_id_position", "board_id", "position", unique=True),
        Index("uq_board_columns_board_id_status_id", "board_id", "status_id", unique=True),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    board_id: Mapped[int] = mapped_column(ForeignKey("boards.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(Text)
    position: Mapped[int] = mapped_column(Integer)
    is_done_column: Mapped[bool] = mapped_column(Boolean, server_default="false")
    wip_limit: Mapped[int | None] = mapped_column(Integer)
    status_id: Mapped[int] = mapped_column(ForeignKey("statuses.id"))


class Task(Base):
    __tablename__ = "tasks"
    __table_args__ = (
        CheckConstraint(_in_values("status", TaskStatus), name="status_valid"),
        CheckConstraint(_in_values("priority", TaskPriority), name="priority_valid"),
        CheckConstraint(_in_values("recurrence_rule", Recurrence), name="recurrence_rule_valid"),
        CheckConstraint(
            "start_at IS NULL OR due_at IS NULL OR start_at <= due_at", name="start_before_due"
        ),
        CheckConstraint("version > 0", name="version_positive"),
        Index("ix_tasks_board_id_column_id_position", "board_id", "column_id", "position"),
        Index("ix_tasks_assignee_zulip_id_status", "assignee_zulip_id", "status"),
        Index("ix_tasks_parent_task_id", "parent_task_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    board_id: Mapped[int] = mapped_column(ForeignKey("boards.id"))
    column_id: Mapped[int] = mapped_column(ForeignKey("board_columns.id"))
    position: Mapped[int] = mapped_column(Integer)
    # The task code shown to users (#<number>), unique per installation.
    number: Mapped[int] = mapped_column(BigInteger, Identity(), unique=True)
    title: Mapped[str] = mapped_column(Text)
    description: Mapped[str] = mapped_column(Text, server_default="")
    assignee_zulip_id: Mapped[int | None] = mapped_column(BigInteger)
    creator_zulip_id: Mapped[int] = mapped_column(BigInteger)
    priority: Mapped[str] = mapped_column(Text, server_default=TaskPriority.MEDIUM.value)
    start_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(Text, server_default=TaskStatus.ACTIVE.value)
    home_stream_id: Mapped[int] = mapped_column(BigInteger)
    topic_name: Mapped[str] = mapped_column(Text)
    # The chat message that created the task; unique so a redelivered
    # event cannot create it twice (AT-E1-13).
    source_message_id: Mapped[int | None] = mapped_column(BigInteger, unique=True)
    # The bot's task card in the topic; reacting to it completes the task.
    card_message_id: Mapped[int | None] = mapped_column(BigInteger, unique=True)
    # For a recurring task, the occurrence it was created from (E3-T05).
    parent_task_id: Mapped[int | None] = mapped_column(ForeignKey("tasks.id"))
    recurrence_rule: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Optimistic locking (ADR-012).
    version: Mapped[int] = mapped_column(Integer, server_default="1")


class TaskWatcher(Base):
    """People who follow a task besides its assignee (E2-T13)."""

    __tablename__ = "task_watchers"

    task_id: Mapped[int] = mapped_column(
        ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True
    )
    user_zulip_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class NotificationLevel(enum.Enum):
    # Changes to tasks the user is assigned or follows.
    ALL = "all"
    # Changes to tasks the user is assigned.
    ASSIGNED = "assigned"
    # Only the direct message when someone assigns them a task.
    NONE = "none"


class Notification(Base):
    """A change waiting to go out in a recipient's next digest (E2-T18)."""

    __tablename__ = "notifications"
    __table_args__ = (
        Index(
            "ix_notifications_pending",
            "recipient_zulip_id",
            "created_at",
            postgresql_where="sent_at IS NULL",
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    recipient_zulip_id: Mapped[int] = mapped_column(BigInteger)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    actor_zulip_id: Mapped[int] = mapped_column(BigInteger)
    # A task field from task_events, or "comment" for a new message in
    # the task's topic.
    field: Mapped[str] = mapped_column(Text)
    old_value: Mapped[Any] = mapped_column(JSONB)
    new_value: Mapped[Any] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ReminderKind(enum.Enum):
    # The morning of the task's start day.
    START = "start"
    # Some hours before the deadline.
    DUE_SOON = "due_soon"
    # Once the deadline has passed.
    OVERDUE = "overdue"


class ReminderSent(Base):
    """A reminder the bot sent, so it goes out once per date (E3-T03, E3-T04).

    `about_at` is the start or deadline the reminder was about; changing
    that date makes a new reminder due.
    """

    __tablename__ = "reminders_sent"
    __table_args__ = (
        CheckConstraint(_in_values("kind", ReminderKind), name="kind_valid"),
        Index(
            "uq_reminders_sent_once",
            "task_id",
            "kind",
            "recipient_zulip_id",
            "about_at",
            unique=True,
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(Text)
    recipient_zulip_id: Mapped[int] = mapped_column(BigInteger)
    about_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class UserSetting(Base):
    """Per-user choices in the Việc web app."""

    __tablename__ = "user_settings"
    __table_args__ = (
        CheckConstraint(
            _in_values("notification_level", NotificationLevel), name="notification_level_valid"
        ),
    )

    user_zulip_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    notification_level: Mapped[str] = mapped_column(
        Text, server_default=NotificationLevel.ALL.value
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TaskEvent(Base):
    """History of every change to a task.

    Rows are never updated or deleted; a database trigger enforces this.
    """

    __tablename__ = "task_events"
    __table_args__ = (Index("ix_task_events_task_id_created_at", "task_id", "created_at"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id"))
    actor_zulip_id: Mapped[int] = mapped_column(BigInteger)
    kind: Mapped[str] = mapped_column(Text)
    field: Mapped[str | None] = mapped_column(Text)
    old_value: Mapped[Any] = mapped_column(JSONB)
    new_value: Mapped[Any] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AgentSetting(Base):
    __tablename__ = "agent_settings"

    key: Mapped[str] = mapped_column(Text, primary_key=True)
    value: Mapped[Any] = mapped_column(JSONB)
    updated_by: Mapped[int | None] = mapped_column(BigInteger)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class DailySummary(Base):
    """A morning summary the bot posted, so each channel gets one a day (E3-T06)."""

    __tablename__ = "daily_summaries"
    __table_args__ = (Index("uq_daily_summaries_once", "stream_id", "day", unique=True),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    stream_id: Mapped[int] = mapped_column(BigInteger)
    # The day summarized, in Asia/Ho_Chi_Minh.
    day: Mapped[date] = mapped_column(Date)
    # Whether the AI wrote a summary of the conversation.
    used_ai: Mapped[bool] = mapped_column(Boolean)
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AIUsage(Base):
    """One call to the organization's AI provider (E3-T01).

    Only counts are kept, never the prompt or the answer.
    """

    __tablename__ = "ai_usage"

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    feature: Mapped[str] = mapped_column(Text)
    # The user the call was made for, if any.
    user_zulip_id: Mapped[int | None] = mapped_column(BigInteger)
    provider: Mapped[str] = mapped_column(Text)
    model: Mapped[str] = mapped_column(Text)
    input_tokens: Mapped[int | None] = mapped_column(Integer)
    output_tokens: Mapped[int | None] = mapped_column(Integer)
    ok: Mapped[bool] = mapped_column(Boolean)
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
