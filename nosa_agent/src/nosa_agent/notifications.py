"""Digests of task changes, sent by the bot as direct messages (E2-T18).

The domain queues a row in `notifications` for each change that a
task's assignee and watchers should hear about, in the same transaction
as the change.  Five minutes after a recipient's oldest queued change,
the bot sends them one direct message with everything queued so far, so
a burst of edits arrives as a single message (AT-E2-37).

What a recipient gets depends on their level in `user_settings`, read
when the digest goes out, so changing it applies to queued changes too.
A change to a task in a channel the recipient can no longer see is
dropped (G8).
"""

import logging
import time
from collections.abc import Callable
from contextlib import AbstractContextManager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import Connection, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from nosa_agent import messages
from nosa_agent.bot import UserDirectory, topic_link
from nosa_agent.domain import AccessChecker, QueuedChange, TaskService
from nosa_agent.store.models import BoardColumn, NotificationLevel, UserSetting
from nosa_agent.zulip_api import ZulipClient, ZulipError

logger = logging.getLogger(__name__)

DIGEST_DELAY = timedelta(minutes=5)
CHECK_INTERVAL_SECONDS = 30.0
# Fields in the order the digest lists them.
FIELD_ORDER = ("assignee_zulip_id", "column_id", "due_at", "comment")


def notification_level(connection: Connection, user_id: int) -> NotificationLevel:
    level = connection.execute(
        select(UserSetting.notification_level).where(UserSetting.user_zulip_id == user_id)
    ).scalar_one_or_none()
    return NotificationLevel.ALL if level is None else NotificationLevel(level)


def set_notification_level(connection: Connection, user_id: int, level: NotificationLevel) -> None:
    connection.execute(
        pg_insert(UserSetting)
        .values(user_zulip_id=user_id, notification_level=level.value)
        .on_conflict_do_update(
            index_elements=[UserSetting.user_zulip_id],
            set_={"notification_level": level.value, "updated_at": func.now()},
        )
    )


@dataclass(frozen=True)
class ColumnName:
    name: str
    is_done_column: bool


class DigestSender:
    def __init__(
        self,
        client: ZulipClient,
        transaction: Callable[[], AbstractContextManager[Connection]],
        access: AccessChecker,
        language: Callable[[], str],
        directory: UserDirectory | None = None,
        now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
    ) -> None:
        self.client = client
        self.transaction = transaction
        self.access = access
        self.language = language
        self.directory = directory or UserDirectory(client)
        self.now = now
        self._stream_names: dict[int, str] = {}

    def send_due(self) -> int:
        """Sends every digest that is due; returns how many went out."""
        with self.transaction() as connection:
            recipients = TaskService(connection, self.access).due_notification_recipients(
                self.now() - DIGEST_DELAY
            )
        sent = 0
        for recipient in recipients:
            try:
                if self.send_digest(recipient):
                    sent += 1
            except ZulipError as error:
                # Left queued, so the next check tries again.
                logger.warning("Could not send a digest: %s", error.code)
        return sent

    def send_digest(self, recipient: int) -> bool:
        """Sends the recipient's queued changes that are for them; returns whether it sent."""
        with self.transaction() as connection:
            changes = TaskService(connection, self.access).take_notifications(recipient)
            wanted = self._wanted(connection, recipient, changes)
            # Changes that cancel out, such as a deadline set and then
            # set back, leave nothing to say.
            content = self.render(connection, wanted) if wanted else ""
            if content:
                self.client.send_direct_message([recipient], content)
        return bool(content)

    def _wanted(
        self, connection: Connection, recipient: int, changes: list[QueuedChange]
    ) -> list[QueuedChange]:
        level = notification_level(connection, recipient)
        if level == NotificationLevel.NONE:
            return []
        visible: dict[int, bool] = {}
        wanted = []
        for change in changes:
            stream_id = change.home_stream_id
            if stream_id not in visible:
                visible[stream_id] = self.access.can_view_stream(recipient, stream_id)
            if not visible[stream_id]:
                continue
            if (
                level == NotificationLevel.ASSIGNED
                and change.assignee_zulip_id != recipient
                # Losing a task is about the recipient's own work.
                and change.field != "assignee_zulip_id"
            ):
                continue
            wanted.append(change)
        return wanted

    def _stream_name(self, stream_id: int) -> str:
        if stream_id not in self._stream_names:
            self._stream_names[stream_id] = str(self.client.get_stream(stream_id)["name"])
        return self._stream_names[stream_id]

    def _name(self, user_id: int) -> str:
        """A silent mention: the digest itself already notifies the recipient."""
        found = self.directory.find("", user_id)
        name = found[0]["full_name"] if found else ""
        return f"@_**{name}|{user_id}**"

    def _names(self, user_ids: list[int]) -> str:
        return ", ".join(self._name(user_id) for user_id in dict.fromkeys(user_ids))

    def render(self, connection: Connection, changes: list[QueuedChange]) -> str:
        language = self.language()
        column_ids = {
            int(value)
            for change in changes
            if change.field == "column_id"
            for value in (change.old_value, change.new_value)
        }
        columns = {
            row.id: ColumnName(row.name, row.is_done_column)
            for row in connection.execute(
                select(BoardColumn.id, BoardColumn.name, BoardColumn.is_done_column).where(
                    BoardColumn.id.in_(column_ids)
                )
            )
        }
        by_task: dict[int, list[QueuedChange]] = {}
        for change in changes:
            by_task.setdefault(change.task_id, []).append(change)

        parts = [messages.text(language, "digest_header")]
        for task_changes in by_task.values():
            first = task_changes[0]
            lines = [topic_link(self._stream_name(first.home_stream_id), first.topic_name)]
            for field in FIELD_ORDER:
                same_field = [change for change in task_changes if change.field == field]
                if same_field:
                    line = self._describe(language, field, same_field, columns)
                    if line is not None:
                        lines.append(f"- {line}")
            if len(lines) > 1:
                parts.append("\n".join(lines))
        if len(parts) == 1:
            return ""
        parts.append(messages.text(language, "digest_footer"))
        return "\n\n".join(parts)

    def _describe(
        self,
        language: str,
        field: str,
        changes: list[QueuedChange],
        columns: dict[int, ColumnName],
    ) -> str | None:
        """One line for all of a task's changes to one field, from first to last."""
        actors = self._names([change.actor_zulip_id for change in changes])
        old, new = changes[0].old_value, changes[-1].new_value
        if field == "comment":
            return messages.text(language, "digest_comments", count=len(changes), actors=actors)
        if old == new:
            return None
        if field == "assignee_zulip_id":
            if new is None:
                return messages.text(language, "digest_unassigned", actors=actors)
            return messages.text(
                language, "digest_assigned", actors=actors, user=self._name(int(new))
            )
        if field == "column_id":
            # A deleted status takes its columns with it.
            before = columns.get(int(old), ColumnName("", is_done_column=False))
            after = columns.get(int(new))
            if after is None:
                return None
            if after.is_done_column and not before.is_done_column:
                return messages.text(language, "digest_completed", actors=actors)
            if before.is_done_column and not after.is_done_column:
                return messages.text(language, "digest_reopened", actors=actors, column=after.name)
            return messages.text(language, "digest_moved", actors=actors, column=after.name)
        return messages.text(
            language,
            "digest_due",
            actors=actors,
            old=self._when(language, old),
            new=self._when(language, new),
        )

    def _when(self, language: str, value: str | None) -> str:
        if value is None:
            return messages.text(language, "digest_no_date")
        return messages.format_when(datetime.fromisoformat(value))

    def run_forever(self, sleep: Callable[[float], None] = time.sleep) -> None:
        while True:
            try:
                sent = self.send_due()
                if sent:
                    logger.info("Sent %d notification digests", sent)
            except Exception:
                logger.exception("Could not send notification digests")
            sleep(CHECK_INTERVAL_SECONDS)
