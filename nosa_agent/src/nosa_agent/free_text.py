"""Free-text requests to the Trợ lý bot, understood by AI (E3-T08).

When a message to the bot is not a command, AI turns it into task
changes ("Gia hạn #3 qua tuần sau. #11 đã done"), or answers questions
about the sender's tasks ("việc nào cần làm hôm nay?").  The bot
describes changes and only makes them once the sender confirms, since AI may
misread the request.  "#<number>" always means the task with that code.

Without AI the bot answers as before: it does not understand.
"""

import json
import logging
import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from nosa_agent import messages
from nosa_agent.ai import AIMode, AIService, AISettingsError
from nosa_agent.bot import Bot, Place
from nosa_agent.chat_sync import ChatSync
from nosa_agent.commands import TIMEZONE, AssignCommand, Mention, fold
from nosa_agent.domain import (
    DomainError,
    NotFoundError,
    PermissionDeniedError,
    ReadOnlyError,
    TaskService,
    TaskSnapshot,
    VersionConflictError,
)
from nosa_agent.store.models import Recurrence, TaskPriority
from nosa_agent.zulip_api import ZulipError

logger = logging.getLogger(__name__)

# How long the bot waits for the sender to confirm.
CONFIRM_SECONDS = 600.0
MAX_ACTIONS = 10
# Includes common typos, like "đy" for "đi".
_CONFIRM = re.compile(
    r"(?:dong y|ok|oke|oki|okie|okay|ok di|co|u|uh|uk|dung|dung roi|duoc|dc|chot"
    r"|di|dy|lam di|lam dy|yes|y)"
)
_CANCEL = re.compile(r"(?:huy|thoi|khong|ko|sai|no|cancel)")
_WHEN_FORMAT = "%Y-%m-%d %H:%M"
# The earlier messages the AI reads, to understand replies like "đi" or
# "việc đó"; older ones are likely about something else.
HISTORY_MESSAGES = 10
HISTORY_SECONDS = 3600
HISTORY_MESSAGE_CHARS = 500

SYSTEM_PROMPT = """\
You turn a chat message to a task-tracking bot into task changes, or answer
the sender's question about their tasks.
Answer with JSON only, no other text: {"actions": [...], "reply": "..." or null}.
Each action is one of:
{"action": "complete", "task": N}
{"action": "reopen", "task": N}
{"action": "set_due", "task": N, "when": "YYYY-MM-DD HH:MM" or null to remove}
{"action": "set_start", "task": N, "when": "YYYY-MM-DD HH:MM" or null to remove}
{"action": "assign", "task": N, "person": user id or null to unassign}
{"action": "set_priority", "task": N, "priority": "urgent" | "high" | "medium" | "low"}
{"action": "rename", "task": N, "title": "new title"}
{"action": "set_recurrence", "task": N, "recurrence": "daily" | "weekly" | "monthly" | null}
{"action": "move", "task": N, "column": "column name"}
{"action": "create", "title": "...", "person": user id, "due": "YYYY-MM-DD HH:MM" or null,
 "start": "YYYY-MM-DD HH:MM" or null, "priority": "urgent" | "high" | "medium" | "low"}
Rules:
- "#N" is always the code of task N, never a position in a list.
- The recent conversation, if any, explains what the message refers to
  ("do it", "that task", "same for Lan"); act only on what the message asks.
- Times are local (Asia/Ho_Chi_Minh). A deadline without a time is at 17:00,
  a start without a time at 08:00.
- "Extend by a week" moves the task's current deadline by 7 days; "until next week"
  without a day means the same weekday next week.
- Only use user ids from the people list.
- If the message is a question about the sender's tasks (what to do today, what is
  overdue, what is due this week, ...), answer {"actions": [], "reply": "..."}.
  Answer only from the sender's open tasks listed below, in the message's language,
  short, as a Markdown list naming each task "#N title" with its deadline.
  If no task fits, say so.
- If the message asks for nothing you can do, answer {"actions": [], "reply": null}.
"""


@dataclass(frozen=True)
class Action:
    kind: str
    # Unused by "create".
    task_number: int = 0
    when: datetime | None = None
    person_id: int | None = None
    text: str = ""
    priority: TaskPriority = TaskPriority.MEDIUM
    recurrence: Recurrence | None = None
    # For "create".
    start: datetime | None = None


@dataclass(frozen=True)
class Answer:
    actions: list[Action]
    # The answer to a question, when the message asks for no change.
    reply: str | None = None


class UnreadableAnswerError(Exception):
    pass


class RefusedError(Exception):
    """A change the bot cannot make; the message is the reply."""


def _when(value: object) -> datetime | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise UnreadableAnswerError(f"Bad time {value!r}")
    try:
        return datetime.strptime(value.strip(), _WHEN_FORMAT).replace(tzinfo=TIMEZONE)
    except ValueError as error:
        raise UnreadableAnswerError(f"Bad time {value!r}") from error


def _int(value: object) -> int:
    # JSON has no int type of its own; bool is an int in Python.
    if isinstance(value, bool) or not isinstance(value, int):
        raise UnreadableAnswerError(f"Bad number {value!r}")
    return value


def _text(value: object) -> str:
    if not isinstance(value, str) or not value.strip():
        raise UnreadableAnswerError(f"Bad text {value!r}")
    return " ".join(value.split())


def parse_answer(answer: str) -> Answer:
    """Reads the AI's answer; raises UnreadableAnswerError."""
    # Models often wrap JSON in a Markdown code block.
    answer = re.sub(r"^```(?:json)?\s*|\s*```$", "", answer.strip())
    try:
        data = json.loads(answer)
    except json.JSONDecodeError as error:
        raise UnreadableAnswerError("Not JSON") from error
    if not isinstance(data, dict) or not isinstance(data.get("actions"), list):
        raise UnreadableAnswerError("No action list")
    raw_actions: list[object] = data["actions"]
    if len(raw_actions) > MAX_ACTIONS:
        raise UnreadableAnswerError("Too many actions")
    actions = []
    for raw in raw_actions:
        if not isinstance(raw, dict):
            raise UnreadableAnswerError("Action is not an object")
        try:
            actions.append(_action(raw))
        except (KeyError, ValueError) as error:
            raise UnreadableAnswerError(str(error)) from error
    reply = data.get("reply")
    if reply is not None and not isinstance(reply, str):
        raise UnreadableAnswerError("Reply is not text")
    return Answer(actions, reply.strip() if reply and reply.strip() else None)


# JSON values from the AI are checked field by field below.
def _action(raw: dict[str, Any]) -> Action:
    kind = raw["action"]
    if kind == "create":
        person = raw.get("person")
        return Action(
            kind,
            text=_text(raw["title"]),
            person_id=_int(person),
            when=_when(raw.get("due")),
            start=_when(raw.get("start")),
            priority=TaskPriority(raw.get("priority") or "medium"),
        )
    number = _int(raw["task"])
    if kind in ("complete", "reopen"):
        return Action(kind, number)
    if kind in ("set_due", "set_start"):
        return Action(kind, number, when=_when(raw["when"]))
    if kind == "assign":
        person = raw["person"]
        return Action(kind, number, person_id=None if person is None else _int(person))
    if kind == "set_priority":
        return Action(kind, number, priority=TaskPriority(raw["priority"]))
    if kind == "rename":
        return Action(kind, number, text=_text(raw["title"]))
    if kind == "set_recurrence":
        rule = raw["recurrence"]
        return Action(kind, number, recurrence=None if rule is None else Recurrence(rule))
    if kind == "move":
        return Action(kind, number, text=_text(raw["column"]))
    raise UnreadableAnswerError(f"Unknown action {kind!r}")


def _prompt_when(value: datetime | None) -> str:
    return "none" if value is None else value.astimezone(TIMEZONE).strftime(_WHEN_FORMAT)


def build_prompt(
    content: str,
    now: datetime,
    tasks: list[TaskSnapshot],
    people: list[dict[str, Any]],
    history: list[str] | None = None,
) -> str:
    lines = [f"Now: {now.strftime('%A %Y-%m-%d %H:%M')}", "", "The sender's open tasks:"]
    for task in tasks:
        lines.append(
            f"#{task.number} {task.title} (start {_prompt_when(task.start_at)}, "
            f"due {_prompt_when(task.due_at)}, priority {task.priority})"
        )
    lines += ["", "People (user id: name):"]
    lines += [f"{person['user_id']}: {person['full_name']}" for person in people]
    if history:
        lines += ["", "Recent conversation, oldest first:", *history]
    lines += ["", "Message:", content]
    return "\n".join(lines)


@dataclass
class Pending:
    """Changes waiting for the sender's confirmation."""

    actions: list[Action]
    # The task versions the changes were described against.
    versions: dict[int, int]
    message: dict[str, Any]
    place: Place
    asked_at: float
    lines: list[str] = field(default_factory=list)


class FreeText:
    def __init__(
        self, bot: Bot, ai: AIService, clock: Callable[[], float] = time.monotonic
    ) -> None:
        self.bot = bot
        self.ai = ai
        self.clock = clock
        self.chat = ChatSync(bot)
        self._pending: dict[int, Pending] = {}

    def ai_enabled(self) -> bool:
        try:
            return self.ai.settings().mode is not AIMode.OFF
        except AISettingsError:
            return False

    def answer_pending(self, message: dict[str, Any], content: str, place: Place) -> bool:
        """Handles a reply to the bot's question; False if it is not one."""
        sender_id = int(message["sender_id"])
        pending = self._pending.get(sender_id)
        if pending is None or pending.place != place:
            return False
        if self.clock() - pending.asked_at > CONFIRM_SECONDS:
            del self._pending[sender_id]
            return False
        reply = fold(content.strip()).strip(" .!")
        if _CONFIRM.fullmatch(reply):
            del self._pending[sender_id]
            self.bot.reply(place, self._apply(sender_id, pending))
            return True
        if _CANCEL.fullmatch(reply):
            del self._pending[sender_id]
            self.bot.reply(place, messages.text(self.bot.language(), "free_text_cancelled"))
            return True
        # Anything else is a new request; the question stays open unless
        # the request asks for other changes.
        return False

    def _waiting(self, sender_id: int, place: Place) -> Pending | None:
        pending = self._pending.get(sender_id)
        if pending is None or pending.place != place:
            return None
        if self.clock() - pending.asked_at > CONFIRM_SECONDS:
            return None
        return pending

    def _still_waiting(self, pending: Pending) -> str:
        return messages.text(
            self.bot.language(),
            "free_text_still_waiting",
            actions="\n".join(f"- {line}" for line in pending.lines),
        )

    def understand(self, message: dict[str, Any], content: str, place: Place) -> str | None:
        """Asks AI about the message; the bot's reply, or None if AI cannot help."""
        sender_id = int(message["sender_id"])
        language = self.bot.language()
        with self.bot.transaction() as connection:
            tasks = TaskService(connection, self.bot.access).open_tasks_assigned_to(sender_id)
        people = [
            user
            for user in self.bot.directory.users()
            if user.get("is_active", True) and not user.get("is_bot", False)
        ]
        answer = self.ai.complete(
            "free_text",
            SYSTEM_PROMPT,
            build_prompt(content, self.bot.now(), tasks, people, self._history(message, place)),
            user_id=sender_id,
        )
        waiting = self._waiting(sender_id, place)
        if answer is None:
            return None if waiting is None else self._still_waiting(waiting)
        try:
            parsed = parse_answer(answer)
        except UnreadableAnswerError as error:
            logger.warning("Could not read the AI's answer: %s", error)
            return None if waiting is None else self._still_waiting(waiting)
        actions = parsed.actions
        if not actions:
            if parsed.reply is None and waiting is not None:
                return self._still_waiting(waiting)
            return parsed.reply
        versions: dict[int, int] = {}
        try:
            lines = [
                self._describe(sender_id, action, place, language, versions) for action in actions
            ]
        except RefusedError as error:
            return str(error)
        self._pending[sender_id] = Pending(actions, versions, message, place, self.clock(), lines)
        return messages.text(
            language,
            "free_text_confirm",
            actions="\n".join(f"- {line}" for line in lines),
        )

    def _history(self, message: dict[str, Any], place: Place) -> list[str]:
        """The conversation's recent messages before this one, as "Name: text" lines."""
        narrow: list[dict[str, Any]]
        if place.stream_id is not None:
            narrow = [
                {"operator": "channel", "operand": place.stream_id},
                {"operator": "topic", "operand": place.topic},
            ]
        else:
            narrow = [{"operator": "dm", "operand": list(place.user_ids)}]
        try:
            earlier = self.bot.client.get_messages_before(
                int(message["id"]), narrow, HISTORY_MESSAGES
            )
        except ZulipError as error:
            logger.info("Cannot read the conversation: %s", error.code)
            return []
        cutoff = self.bot.now().timestamp() - HISTORY_SECONDS
        return [
            f"{earlier_message['sender_full_name']}: "
            + " ".join(earlier_message["content"].split())[:HISTORY_MESSAGE_CHARS]
            for earlier_message in earlier
            if earlier_message["timestamp"] >= cutoff
        ]

    def _task(self, sender_id: int, number: int) -> TaskSnapshot | None:
        try:
            with self.bot.transaction() as connection:
                return TaskService(connection, self.bot.access).find_task_by_number(
                    sender_id, number
                )
        except (NotFoundError, PermissionDeniedError):
            return None

    def _describe(
        self,
        sender_id: int,
        action: Action,
        place: Place,
        language: str,
        versions: dict[int, int],
    ) -> str:
        """What the action will do; raises RefusedError."""
        text = messages.text
        if action.kind == "create":
            if place.stream_id is None:
                raise RefusedError(text(language, "assign_in_channel"))
            person = self._person(action.person_id)
            if person is None:
                raise RefusedError(text(language, "free_text_no_person"))
            dates = messages.format_dates(language, action.start, action.when).strip()
            return text(
                language,
                "free_text_create",
                title=action.text,
                user=person["full_name"],
                priority=messages.priority_label(language, action.priority.value),
                dates=" · " + dates.replace("\n", " · ") if dates else "",
            )
        task = self._task(sender_id, action.task_number)
        if task is None:
            raise RefusedError(text(language, "free_text_no_task", number=action.task_number))
        versions.setdefault(task.id, task.version)
        name = f"#{task.number} {task.title}"
        if action.kind in ("complete", "reopen"):
            return text(language, f"free_text_{action.kind}", task=name)
        if action.kind in ("set_due", "set_start"):
            old = task.due_at if action.kind == "set_due" else task.start_at
            return text(
                language,
                f"free_text_{action.kind}",
                task=name,
                old=self._when_text(language, old),
                new=self._when_text(language, action.when),
            )
        if action.kind == "assign":
            if action.person_id is None:
                return text(language, "free_text_unassign", task=name)
            person = self._person(action.person_id)
            if person is None:
                raise RefusedError(text(language, "free_text_no_person"))
            return text(language, "free_text_assign", task=name, user=person["full_name"])
        if action.kind == "set_priority":
            return text(
                language,
                "free_text_priority",
                task=name,
                priority=messages.priority_label(language, action.priority.value),
            )
        if action.kind == "rename":
            return text(language, "free_text_rename", task=name, title=action.text)
        if action.kind == "set_recurrence":
            value = (
                text(language, "free_text_no_recurrence")
                if action.recurrence is None
                else text(language, action.recurrence.value)
            )
            return text(language, "free_text_recurrence", task=name, value=value)
        if self._column(sender_id, task, action.text) is None:
            raise RefusedError(text(language, "free_text_no_column", column=action.text))
        return text(language, "free_text_move", task=name, column=action.text)

    def _when_text(self, language: str, value: datetime | None) -> str:
        if value is None:
            return messages.text(language, "free_text_no_date")
        return messages.format_when(value)

    def _person(self, user_id: int | None) -> dict[str, Any] | None:
        if user_id is None:
            return None
        matches = self.bot.directory.find("", user_id)
        if not matches or not matches[0].get("is_active", True):
            return None
        return matches[0]

    def _column(self, sender_id: int, task: TaskSnapshot, name: str) -> int | None:
        with self.bot.transaction() as connection:
            _, columns = TaskService(connection, self.bot.access).get_board(
                sender_id, task.board_id
            )
        wanted = fold(name.strip())
        return next((column.id for column in columns if fold(column.name) == wanted), None)

    def _apply(self, sender_id: int, pending: Pending) -> str:
        language = self.bot.language()
        results = []
        for action, line in zip(pending.actions, pending.lines, strict=True):
            error = self._apply_one(sender_id, action, pending)
            if error is None:
                results.append(f"- :check: {line}")
            else:
                results.append(f"- :cross_mark: {line}: {messages.text(language, error)}")
        return messages.text(language, "free_text_done", actions="\n".join(results))

    def _apply_one(self, sender_id: int, action: Action, pending: Pending) -> str | None:
        """Makes the change; the text key of why it failed, or None."""
        if action.kind == "create":
            person = self._person(action.person_id)
            if person is None or pending.place.stream_id is None:
                return "free_text_failed"
            command = AssignCommand(
                Mention(person["full_name"], int(person["user_id"])),
                action.text,
                action.start,
                action.when,
                action.priority,
            )
            self.bot.assign(
                command,
                pending.message,
                pending.place,
                pending.place.stream_id,
                self.bot.language(),
            )
            return None
        before = self._task(sender_id, action.task_number)
        if before is None:
            return "free_text_failed_missing"
        # Later actions on the same task build on the earlier ones.
        expected = pending.versions[before.id]
        try:
            with self.bot.transaction() as connection:
                after = self._change(
                    TaskService(connection, self.bot.access), sender_id, action, before, expected
                )
        except VersionConflictError:
            return "free_text_failed_conflict"
        except ReadOnlyError:
            return "free_text_failed_read_only"
        except PermissionDeniedError:
            return "free_text_failed_permission"
        except DomainError as error:
            logger.info("Could not change task #%d: %s", before.number, type(error).__name__)
            return "free_text_failed"
        pending.versions[before.id] = after.version
        self.chat.task_changed(sender_id, before, after)
        return None

    def _change(
        self,
        service: TaskService,
        sender_id: int,
        action: Action,
        task: TaskSnapshot,
        expected: int,
    ) -> TaskSnapshot:
        if action.kind == "complete":
            return service.complete_task(sender_id, task.id, expected_version=expected)
        if action.kind == "reopen":
            return service.reopen_task(sender_id, task.id, expected_version=expected)
        if action.kind == "assign":
            return service.assign_task(
                sender_id, task.id, expected_version=expected, assignee_zulip_id=action.person_id
            )
        if action.kind == "move":
            column_id = self._column(sender_id, task, action.text)
            if column_id is None:
                raise NotFoundError(f"No column {action.text!r}")
            return service.move_task(
                sender_id, task.id, expected_version=expected, column_id=column_id
            )
        changes: dict[str, object]
        if action.kind == "set_due":
            changes = {"due_at": action.when}
        elif action.kind == "set_start":
            changes = {"start_at": action.when}
        elif action.kind == "set_priority":
            changes = {"priority": action.priority.value}
        elif action.kind == "rename":
            changes = {"title": action.text}
        else:
            changes = {"recurrence_rule": action.recurrence and action.recurrence.value}
        return service.update_task(sender_id, task.id, expected_version=expected, changes=changes)
