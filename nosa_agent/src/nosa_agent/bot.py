"""Turns chat messages to the Trợ lý bot into actions."""

import logging
import time
from collections.abc import Callable
from contextlib import AbstractContextManager
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

from sqlalchemy import Connection

from nosa_agent import messages
from nosa_agent.commands import (
    TIMEZONE,
    AssignCommand,
    CommandError,
    fold,
    is_done_message,
    is_help_message,
    parse_assign,
    parse_my_tasks,
    render_error,
    strip_bot_mention,
)
from nosa_agent.domain import (
    AccessChecker,
    DomainError,
    PermissionDeniedError,
    ReadOnlyError,
    TaskService,
    TaskSnapshot,
)
from nosa_agent.events import TaskChange, notify_task_changed
from nosa_agent.zulip_api import ZulipClient, ZulipError

logger = logging.getLogger(__name__)

USERS_CACHE_SECONDS = 60.0
MY_TASKS_PAGE_SIZE = 20
# ✅ and ✔️; either one on a task card completes the task.
CHECK_EMOJI_CODES = {"2705", "2714"}
# Removing the reaction within this time reopens the task (AT-E1-18).
UNDO_WINDOW = timedelta(minutes=5)


@dataclass(frozen=True)
class Place:
    """Where a command was typed, which is where the bot replies."""

    stream_id: int | None
    topic: str | None
    user_ids: tuple[int, ...] = ()


class FreeTextHandler(Protocol):
    """Understands messages that are not commands, with AI (free_text.py)."""

    def ai_enabled(self) -> bool: ...

    def answer_pending(self, message: dict[str, Any], content: str, place: Place) -> bool: ...

    def understand(self, message: dict[str, Any], content: str, place: Place) -> str | None: ...


class UserDirectory:
    def __init__(self, client: ZulipClient, clock: Callable[[], float] = time.monotonic) -> None:
        self.client = client
        self.clock = clock
        self._users: list[dict[str, Any]] = []
        self._fetched_at: float | None = None

    def users(self) -> list[dict[str, Any]]:
        now = self.clock()
        if self._fetched_at is None or now - self._fetched_at > USERS_CACHE_SECONDS:
            self._users = self.client.get_users()
            self._fetched_at = now
        return self._users

    def find(self, name: str, user_id: int | None) -> list[dict[str, Any]]:
        if user_id is not None:
            return [user for user in self.users() if user["user_id"] == user_id]
        wanted = fold(name.strip())
        return [user for user in self.users() if fold(user["full_name"]) == wanted]


def mention(user: dict[str, Any]) -> str:
    return f"@**{user['full_name']}|{user['user_id']}**"


def silent_mention(user: dict[str, Any]) -> str:
    return f"@_**{user['full_name']}|{user['user_id']}**"


def topic_link(stream_name: str, topic: str) -> str:
    return f"#**{stream_name}>{topic}**"


class Bot:
    def __init__(
        self,
        client: ZulipClient,
        transaction: Callable[[], AbstractContextManager[Connection]],
        access: AccessChecker,
        language: Callable[[], str],
        now: Callable[[], datetime] = lambda: datetime.now(TIMEZONE),
        directory: UserDirectory | None = None,
    ) -> None:
        self.client = client
        self.transaction = transaction
        self.access = access
        self.language = language
        self.now = now
        self.directory = directory or UserDirectory(client)
        own = client.get_own_user()
        self.user_id = int(own["user_id"])
        self.name = str(own["full_name"])
        self._stream_names: dict[int, str] = {}
        # Set once the bot exists, since the handler uses it.
        self.free_text: FreeTextHandler | None = None

    def reply(self, place: Place, content: str) -> None:
        if place.stream_id is not None and place.topic is not None:
            self.client.send_stream_message(place.stream_id, place.topic, content)
        else:
            self.client.send_direct_message(place.user_ids, content)

    def handle(self, event: dict[str, Any]) -> None:
        handlers = {
            "reaction": self.handle_reaction,
            "update_message": self.handle_message_update,
            "delete_message": self.handle_message_delete,
            "stream": self.handle_stream_update,
        }
        if event.get("type") in handlers:
            handlers[event["type"]](event)
            return
        if event.get("type") != "message":
            return
        message = event["message"]
        if message["type"] == "stream" and not event.get("backfilled"):
            self.note_comment(message)
        sender_id = int(message["sender_id"])
        if sender_id == self.user_id:
            return
        content = strip_bot_mention(message["content"], self.name, self.user_id)
        if message["type"] == "stream":
            if content is None:
                if is_done_message(message["content"]):
                    self.complete_from_topic(message)
                return
            place = Place(int(message["stream_id"]), str(message["subject"]))
        else:
            if content is None:
                if len(message.get("display_recipient", [])) > 2:
                    # People talking among themselves with the bot listening.
                    return
                content = message["content"]
            place = Place(None, None, (sender_id,))

        language = self.language()
        if self.free_text is not None and self.free_text.answer_pending(message, content, place):
            return
        page = parse_my_tasks(content)
        if page is not None:
            # Always private, even when asked in a channel.
            self.client.send_direct_message([sender_id], self.my_tasks(sender_id, page, language))
            return
        if is_help_message(content) or not content.strip():
            self.reply(place, messages.text(language, "help", bot=self.name))
            return
        command = parse_assign(content, self.now())
        if command is None:
            answer = None
            if self.free_text is not None:
                answer = self.free_text.understand(message, content, place)
            if answer is not None:
                self.reply(place, answer)
                return
            # The message was addressed to the bot, so silence would
            # leave the sender guessing.
            ai_enabled = self.free_text is not None and self.free_text.ai_enabled()
            key = "not_understood" if ai_enabled else "not_understood_ai_off"
            self.reply(place, messages.text(language, key))
            return
        if isinstance(command, CommandError):
            self.reply(place, render_error(command, language))
            return
        if place.stream_id is None:
            self.reply(place, messages.text(language, "assign_in_channel"))
            return
        self.assign(command, message, place, place.stream_id, language)

    def note_comment(self, message: dict[str, Any]) -> None:
        """Tells others about a new message in a task's topic.

        Open Việc boards show it (E2-T16), and the task's people find it
        in their next digest (E2-T18).
        """
        with self.transaction() as connection:
            service = TaskService(connection, self.access)
            task = service.find_task_by_topic(int(message["stream_id"]), str(message["subject"]))
            if task is not None:
                sender_id = int(message["sender_id"])
                if sender_id != self.user_id:
                    service.note_comment(sender_id, task, int(message["id"]))
                notify_task_changed(
                    connection,
                    TaskChange(
                        task.id, task.board_id, task.version, task.home_stream_id, kind="comment"
                    ),
                )

    def post_in_task_topic(
        self, task: TaskSnapshot, key: str, user_id: int, **params: object
    ) -> None:
        user = self.directory.find("", user_id)
        name = mention(user[0]) if user else f"@**|{user_id}**"
        self.client.send_stream_message(
            task.home_stream_id,
            task.topic_name,
            messages.text(self.language(), key, user=name, **params),
        )

    def _complete(self, user_id: int, task: TaskSnapshot, place: Place | None = None) -> None:
        try:
            with self.transaction() as connection:
                TaskService(connection, self.access).complete_task(
                    user_id, task.id, expected_version=task.version
                )
        except ReadOnlyError:
            if place is not None:
                self.reply(place, messages.text(self.language(), "read_only", number=task.number))
            return
        except PermissionDeniedError:
            # AT-E1-17: only the task's people and moderators complete it.
            logger.info("Ignored completion of task #%d by a user without permission", task.number)
            return
        except DomainError as error:
            logger.info("Could not complete task #%d: %s", task.number, type(error).__name__)
            return
        self.post_in_task_topic(task, "completed", user_id)
        self.announce_next_occurrence(task)

    def announce_next_occurrence(self, task: TaskSnapshot) -> None:
        """Posts the card of a completed recurring task's next occurrence (E3-T05).

        Once it has a card, completing the task again announces nothing.
        """
        if task.recurrence_rule is None:
            return
        with self.transaction() as connection:
            next_task = TaskService(connection, self.access).next_occurrence_of(task.id)
        if next_task is not None and next_task.card_message_id is None:
            self.announce_task(next_task.creator_zulip_id, next_task)

    def complete_from_topic(self, message: dict[str, Any]) -> None:
        with self.transaction() as connection:
            task = TaskService(connection, self.access).find_task_by_topic(
                int(message["stream_id"]), str(message["subject"])
            )
        if task is not None and task.status != "done":
            place = Place(task.home_stream_id, task.topic_name)
            self._complete(int(message["sender_id"]), task, place)

    def handle_reaction(self, event: dict[str, Any]) -> None:
        user_id = int(event["user_id"])
        if user_id == self.user_id or event.get("emoji_code") not in CHECK_EMOJI_CODES:
            return
        with self.transaction() as connection:
            task = TaskService(connection, self.access).find_task_by_card(int(event["message_id"]))
        if task is None:
            return
        if event.get("op") == "add":
            if task.status != "done":
                self._complete(user_id, task)
            return
        if task.status != "done" or task.done_at is None:
            return
        if self.now() - task.done_at > UNDO_WINDOW:
            return
        try:
            with self.transaction() as connection:
                TaskService(connection, self.access).reopen_task(
                    user_id, task.id, expected_version=task.version
                )
        except DomainError as error:
            logger.info("Could not reopen task #%d: %s", task.number, type(error).__name__)
            return
        self.post_in_task_topic(task, "reopened", user_id)

    def handle_message_update(self, event: dict[str, Any]) -> None:
        if "orig_subject" not in event or event.get("propagate_mode") != "change_all":
            return
        old_stream_id = int(event["stream_id"])
        with self.transaction() as connection:
            task = TaskService(connection, self.access).sync_topic_move(
                int(event["user_id"]),
                old_stream_id=old_stream_id,
                old_topic=str(event["orig_subject"]),
                new_stream_id=int(event.get("new_stream_id", old_stream_id)),
                new_topic=str(event.get("subject", event["orig_subject"])),
            )
        if task is not None:
            logger.info("Task #%d follows its renamed topic", task.number)

    def handle_message_delete(self, event: dict[str, Any]) -> None:
        message_ids = event.get("message_ids") or [event.get("message_id")]
        with self.transaction() as connection:
            TaskService(connection, self.access).detach_card(
                [int(message_id) for message_id in message_ids if message_id is not None]
            )

    def handle_stream_update(self, event: dict[str, Any]) -> None:
        if event.get("op") != "update":
            return
        stream_id = int(event["stream_id"])
        if event.get("property") == "name":
            self._stream_names.pop(stream_id, None)
        elif event.get("property") == "is_archived":
            with self.transaction() as connection:
                TaskService(connection, self.access).set_stream_archived(
                    stream_id, bool(event["value"])
                )

    def stream_name(self, stream_id: int) -> str:
        if stream_id not in self._stream_names:
            self._stream_names[stream_id] = str(self.client.get_stream(stream_id)["name"])
        return self._stream_names[stream_id]

    def my_tasks(self, user_id: int, page: int, language: str) -> str:
        with self.transaction() as connection:
            tasks = TaskService(connection, self.access).open_tasks_assigned_to(user_id)
        if not tasks:
            return messages.text(language, "my_tasks_empty")
        pages = (len(tasks) + MY_TASKS_PAGE_SIZE - 1) // MY_TASKS_PAGE_SIZE
        page = min(page, pages)
        shown = tasks[(page - 1) * MY_TASKS_PAGE_SIZE : page * MY_TASKS_PAGE_SIZE]
        now = self.now()
        lines = [
            messages.text(language, "my_tasks_header", total=len(tasks), page=page, pages=pages)
        ]
        for index, task in enumerate(shown, start=(page - 1) * MY_TASKS_PAGE_SIZE + 1):
            parts = [topic_link(self.stream_name(task.home_stream_id), task.topic_name)]
            if task.due_at is not None:
                key = "my_tasks_overdue" if task.due_at < now else "my_tasks_due"
                parts.append(messages.text(language, key, value=messages.format_when(task.due_at)))
            parts.append(messages.priority_label(language, task.priority))
            lines.append(f"{index}. " + " · ".join(parts))
        if page < pages:
            lines.append(messages.text(language, "my_tasks_more", next=page + 1))
        return "\n".join(lines)

    def _resolve_assignee(
        self, command: AssignCommand, stream_id: int, language: str
    ) -> dict[str, Any] | str:
        """The assignee's user record, or the reply explaining why not."""
        matches = self.directory.find(command.assignee.name, command.assignee.user_id)
        name = command.assignee.name
        if not matches:
            return messages.text(language, "user_not_found", name=name)
        if len(matches) > 1:
            return messages.text(language, "user_ambiguous", name=name)
        user = matches[0]
        if not user.get("is_active", True):
            return messages.text(language, "user_deactivated", name=user["full_name"])
        if not self.access.can_view_stream(int(user["user_id"]), stream_id):
            return messages.text(language, "assignee_cannot_view", name=user["full_name"])
        return user

    def assign(
        self,
        command: AssignCommand,
        message: dict[str, Any],
        place: Place,
        stream_id: int,
        language: str,
    ) -> None:
        assignee = self._resolve_assignee(command, stream_id, language)
        if isinstance(assignee, str):
            self.reply(place, assignee)
            return
        sender_id = int(message["sender_id"])
        stream_name = str(message["display_recipient"])
        if self.client.get_stream(stream_id).get("is_archived"):
            # A command caught up after its channel was archived; also
            # records the archiving in case its event was missed.
            with self.transaction() as connection:
                TaskService(connection, self.access).set_stream_archived(stream_id, True)
            logger.info("Ignored a command in an archived channel")
            return
        try:
            with self.transaction() as connection:
                service = TaskService(connection, self.access)
                board_id = service.get_or_create_stream_board(sender_id, stream_id, stream_name)
                task, created = service.create_task(
                    sender_id,
                    board_id=board_id,
                    title=command.title,
                    home_stream_id=stream_id,
                    assignee_zulip_id=int(assignee["user_id"]),
                    priority=command.priority,
                    start_at=command.start_at,
                    due_at=command.due_at,
                    source_message_id=int(message["id"]),
                    recurrence_rule=command.recurrence,
                )
        except PermissionDeniedError:
            logger.info("Refused a task in a channel the sender cannot view")
            return
        if not created:
            return
        logger.info("Created task #%d", task.number)
        self.announce(task, message, place, stream_name, assignee, language)

    def ensure_member(self, stream_id: int) -> bool:
        """Joins the channel if needed; False if the bot cannot join it.

        Zulip delivers messages that @-mention the bot even in channels
        it is not in, so a task can be assigned there; but completing it
        by typing "xong" in its topic needs the bot to read the channel.
        """
        if self.client.is_subscribed(self.user_id, stream_id):
            return True
        try:
            self.client.subscribe_self(self.stream_name(stream_id))
        except ZulipError as error:
            logger.warning("Cannot join channel %d: %s", stream_id, error.code)
            return False
        logger.info("Joined channel %d, which has tasks", stream_id)
        return True

    def join_board_channels(self) -> None:
        """Joins every channel with an active board, for tasks made before joining."""
        with self.transaction() as connection:
            stream_ids = TaskService(connection, self.access).board_stream_ids()
        for stream_id in stream_ids:
            try:
                self.ensure_member(stream_id)
            except ZulipError as error:
                logger.warning("Cannot check channel %d: %s", stream_id, error.code)

    def _ensure_topics_allowed(self, stream_id: int) -> bool:
        """Lets the channel have topics, which task discussions need (ADR-013)."""
        stream = self.client.get_stream(stream_id)
        if stream.get("topics_policy") != "empty_topic_only":
            return True
        try:
            self.client.set_stream_topics_policy(stream_id, "allow_empty_topic")
        except ZulipError as error:
            logger.warning("Cannot enable topics in channel %d: %s", stream_id, error.code)
            return False
        return True

    def announce(
        self,
        task: TaskSnapshot,
        message: dict[str, Any],
        place: Place,
        stream_name: str,
        assignee: dict[str, Any],
        language: str,
    ) -> None:
        sender = {"full_name": message["sender_full_name"], "user_id": message["sender_id"]}
        if not self.post_card(task, sender, assignee, language):
            self.reply(place, messages.text(language, "topics_disabled", number=task.number))
            return
        link = topic_link(stream_name, task.topic_name)
        created = messages.text(language, "created", link=link, assignee=mention(assignee))
        if not self.ensure_member(task.home_stream_id):
            created += "\n\n" + messages.text(language, "not_member", bot=self.name)
        self.reply(place, created)
        self.notify_assignee(task, sender, assignee, stream_name, language)

    def person(self, user_id: int) -> dict[str, Any]:
        found = self.directory.find("", user_id)
        return found[0] if found else {"full_name": "", "user_id": user_id}

    def announce_task(self, actor_id: int, task: TaskSnapshot) -> None:
        """Posts a task created outside a chat command, and tells its assignee.

        Failures are logged: the task itself is already saved.
        """
        try:
            language = self.language()
            assignee = (
                self.person(task.assignee_zulip_id) if task.assignee_zulip_id is not None else None
            )
            creator = self.person(actor_id)
            if not self.ensure_member(task.home_stream_id):
                logger.warning("Task #%d is in a channel the bot cannot join", task.number)
            if not self.post_card(task, creator, assignee, language):
                logger.warning("Task #%d has no card: its channel has no topics", task.number)
                return
            if assignee is not None:
                stream_name = self.stream_name(task.home_stream_id)
                self.notify_assignee(task, creator, assignee, stream_name, language)
        except ZulipError as error:
            logger.warning("Could not announce task #%d: %s", task.number, error.code)

    def post_card(
        self,
        task: TaskSnapshot,
        creator: dict[str, Any],
        assignee: dict[str, Any] | None,
        language: str,
    ) -> bool:
        """Posts the task's card in its topic; False if the channel has no topics."""
        if not self._ensure_topics_allowed(task.home_stream_id):
            return False
        card = messages.text(
            language,
            "card",
            topic=task.topic_name,
            assignee=(
                mention(assignee) if assignee is not None else messages.text(language, "unassigned")
            ),
            # The creator is named without notifying them of their own task.
            creator=silent_mention(creator),
            dates=messages.format_dates(language, task.start_at, task.due_at)
            + messages.format_recurrence(language, task.recurrence_rule),
            priority=messages.priority_label(language, task.priority),
        )
        card_id = self.client.send_stream_message(task.home_stream_id, task.topic_name, card)
        with self.transaction() as connection:
            TaskService(connection, self.access).attach_card(task.id, card_id)
        return True

    def notify_assignee(
        self,
        task: TaskSnapshot,
        creator: dict[str, Any],
        assignee: dict[str, Any],
        stream_name: str,
        language: str,
    ) -> None:
        """DMs the assignee about the task, unless they assigned it themselves."""
        if int(assignee["user_id"]) == int(creator["user_id"]):
            return
        self.client.send_direct_message(
            [int(assignee["user_id"])],
            messages.text(
                language,
                "assigned_to_you",
                creator=mention(creator),
                link=topic_link(stream_name, task.topic_name),
                dates=messages.format_dates(language, task.start_at, task.due_at),
            ),
        )
