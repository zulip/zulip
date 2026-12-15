"""The morning summary the bot posts in each channel with a board (E3-T06).

From 8:00 each morning, every channel with an unarchived board whose
previous day had messages or task changes gets one message in its
"Tóm tắt hằng ngày" topic, most urgent first: the tasks overdue, due
or starting that day, created, and done, each with its assignee and
deadline.  When the organization's AI is on, it opens with a short
overview and lists the few messages worth attention: results, requests
or decisions, and risks.  Commands to the bot and small talk are
dropped before the AI sees the conversation.  Without AI, or when the
provider fails, the counts still go out with a note saying why the
conversation is not filtered (G4).

The bot reads only channels it belongs to (G5), which are the channels
with a board.  Claiming the day inserts a row in `daily_summaries` in
the same transaction as posting, so a restart or a second Agent process
never posts twice (AT-E3-09).
"""

import json
import logging
import re
import time
import urllib.parse
from collections.abc import Callable
from contextlib import AbstractContextManager
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from datetime import time as clock_time
from typing import Any

from sqlalchemy import Connection
from sqlalchemy.dialects.postgresql import insert as pg_insert

from nosa_agent import messages
from nosa_agent.ai import AIMode, AIService
from nosa_agent.commands import TIMEZONE, fold, is_done_message, strip_bot_mention
from nosa_agent.domain import AccessChecker, ChannelDay, TaskService, TaskSnapshot
from nosa_agent.store.models import DailySummary
from nosa_agent.zulip_api import ZulipClient, ZulipError

logger = logging.getLogger(__name__)

SUMMARY_TIME = clock_time(8, 0)
# A summary of yesterday is stale by the afternoon.
SUMMARY_UNTIL = clock_time(12, 0)
CHECK_INTERVAL_SECONDS = 60.0
MAX_MESSAGES = 500
# Keeps the prompt within what small local models accept.
MAX_PROMPT_CHARACTERS = 24_000
MAX_LISTED_TASKS = 10
MAX_HIGHLIGHTS = 5
# In the order listed, most urgent first.
HIGHLIGHT_KINDS = ("risk", "request", "report")
# Short messages made only of these words are small talk: "ok", "cảm ơn
# chị", "chào cả nhà"...
SMALL_TALK_WORDS = frozenset(
    {
        "ok",
        "oke",
        "oki",
        "okie",
        "okay",
        "uk",
        "um",
        "u",
        "uh",
        "vang",
        "da",
        "cam",
        "on",
        "thanks",
        "thank",
        "you",
        "tks",
        "thx",
        "chao",
        "hi",
        "hello",
        "nhe",
        "nha",
        "a",
        "anh",
        "chi",
        "em",
        "ca",
        "sep",
        "moi",
        "nguoi",
        "roi",
        "duoc",
        "dc",
        "good",
        "tot",
    }
)
SMALL_TALK_MAX_WORDS = 5
_MENTION_OR_EMOJI = re.compile(r"@_?\*\*[^*]+\*\*|:[a-z0-9_+-]+:")


def day_bounds(day: date) -> tuple[datetime, datetime]:
    start = datetime.combine(day, clock_time(0), TIMEZONE)
    return start, start + timedelta(days=1)


def is_noise(content: str, bot_name: str, bot_user_id: int) -> bool:
    """Whether a message needs no place in the summary.

    Commands to the bot and "xong" already show as task changes; small
    talk and emoji alone need nobody to act.
    """
    if strip_bot_mention(content, bot_name, bot_user_id) is not None:
        return True
    if is_done_message(content):
        return True
    words = re.findall(r"[a-z0-9]+", fold(_MENTION_OR_EMOJI.sub(" ", content)))
    return len(words) <= SMALL_TALK_MAX_WORDS and all(word in SMALL_TALK_WORDS for word in words)


def conversation_prompt(chat: list[dict[str, Any]]) -> str:
    """The day's messages as "[id] HH:MM Name (topic): text", keeping the latest if too long."""
    lines = [
        "[{id}] {at} {name}{topic}: {text}".format(
            id=message["id"],
            at=datetime.fromtimestamp(message["timestamp"], TIMEZONE).strftime("%H:%M"),
            name=message["sender_full_name"],
            topic=f" ({message['subject']})" if message.get("subject") else "",
            text=message["content"],
        )
        for message in chat
    ]
    kept: list[str] = []
    length = 0
    for line in reversed(lines):
        length += len(line) + 1
        if length > MAX_PROMPT_CHARACTERS:
            break
        kept.append(line)
    return "\n".join(reversed(kept))


@dataclass(frozen=True)
class Highlight:
    kind: str
    text: str
    message: dict[str, Any]


@dataclass(frozen=True)
class Filtered:
    """The AI's reading of the conversation."""

    headline: str | None
    highlights: list[Highlight]


def parse_filtered(answer: str, chat: list[dict[str, Any]]) -> Filtered | None:
    """Reads the AI's answer; None if it is not the JSON asked for, such as when cut off."""
    # Models often wrap JSON in a Markdown code block.
    answer = re.sub(r"^```(?:json)?\s*|\s*```$", "", answer.strip())
    try:
        data = json.loads(answer)
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict) or not isinstance(data.get("highlights"), list):
        return None
    by_id = {message["id"]: message for message in chat}
    highlights = []
    for raw in data["highlights"]:
        if not isinstance(raw, dict):
            continue
        kind, text, message_id = raw.get("type"), raw.get("text"), raw.get("message_id")
        # Each highlight links to its message, so it cannot be made up.
        if (
            kind in HIGHLIGHT_KINDS
            and isinstance(text, str)
            and text.strip()
            and type(message_id) is int
            and message_id in by_id
        ):
            highlights.append(Highlight(kind, " ".join(text.split()), by_id[message_id]))
    highlights = sorted(highlights[:MAX_HIGHLIGHTS], key=lambda h: HIGHLIGHT_KINDS.index(h.kind))
    headline = data.get("headline")
    return Filtered(
        " ".join(headline.split()) if isinstance(headline, str) and headline.strip() else None,
        highlights,
    )


@dataclass(frozen=True)
class Sections:
    """The tasks listed in each section, each task in the most urgent one only."""

    overdue: list[TaskSnapshot]
    next_day: list[TaskSnapshot]
    created: list[TaskSnapshot]
    done: list[TaskSnapshot]

    @classmethod
    def of(cls, tasks: ChannelDay) -> "Sections":
        overdue_ids = {task.id for task in tasks.overdue}
        next_day = [task for task in tasks.next_day if task.id not in overdue_ids]
        listed = overdue_ids | {task.id for task in next_day} | {task.id for task in tasks.done}
        created = [task for task in tasks.created if task.id not in listed]
        return cls(tasks.overdue, next_day, created, tasks.done)

    def counts_prompt(self) -> str:
        return (
            f"Tasks: {len(self.overdue)} overdue, {len(self.next_day)} due or starting today, "
            f"{len(self.created)} new, {len(self.done)} done"
        )


def hash_encode(text: str) -> str:
    """Zulip's encoding of a narrow URL component."""
    return urllib.parse.quote(text, safe="").replace(".", "%2E").replace("%", ".")


def topic_url(stream_id: int, stream_name: str, topic: str) -> str:
    slug = hash_encode(stream_name.replace(" ", "-"))
    return f"#narrow/channel/{stream_id}-{slug}/topic/{hash_encode(topic)}"


class DailySummarySender:
    def __init__(
        self,
        client: ZulipClient,
        transaction: Callable[[], AbstractContextManager[Connection]],
        access: AccessChecker,
        ai: AIService,
        language: Callable[[], str],
        now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
    ) -> None:
        self.client = client
        self.transaction = transaction
        self.access = access
        self.ai = ai
        self.language = language
        self.now = now
        # Channels found quiet, so they are not asked again every minute.
        self._quiet: set[tuple[int, date]] = set()
        self._own_user: dict[str, Any] | None = None

    def own_user(self) -> dict[str, Any]:
        if self._own_user is None:
            self._own_user = self.client.get_own_user()
        return self._own_user

    def due_day(self, now: datetime) -> date | None:
        """Yesterday, while it is time to summarize it."""
        local = now.astimezone(TIMEZONE)
        if not SUMMARY_TIME <= local.time() < SUMMARY_UNTIL:
            return None
        return local.date() - timedelta(days=1)

    def send_due(self) -> int:
        """Posts the summaries that are due; returns how many went out."""
        day = self.due_day(self.now())
        if day is None:
            return 0
        return self.send_day(day)

    def send_day(self, day: date) -> int:
        """Posts the summaries of `day` not posted yet, at any time of day."""
        with self.transaction() as connection:
            stream_ids = TaskService(connection, self.access).board_stream_ids()
        sent = 0
        for stream_id in stream_ids:
            try:
                if self.send_for(stream_id, day):
                    sent += 1
            except ZulipError as error:
                # Rolled back, so the next check tries again.
                logger.warning("Could not post a daily summary: %s", error.code)
        return sent

    def _human_chat(self, stream_id: int, day: date) -> list[dict[str, Any]]:
        since, until = day_bounds(day)
        return [
            message
            for message in self.client.get_channel_messages_since(stream_id, since, MAX_MESSAGES)
            if message["timestamp"] < until.timestamp()
            and message["sender_email"] != self.client.bot_email
        ]

    def send_for(self, stream_id: int, day: date) -> bool:
        if (stream_id, day) in self._quiet:
            return False
        since, until = day_bounds(day)
        with self.transaction() as connection:
            tasks = TaskService(connection, self.access).channel_day(stream_id, since, until)
        try:
            chat = self._human_chat(stream_id, day)
        except ZulipError as error:
            if error.code != "BAD_NARROW":
                raise
            # The bot left the channel, or it was deleted (G5).
            self._quiet.add((stream_id, day))
            return False
        bot = self.own_user()
        signal = [
            message
            for message in chat
            if not is_noise(message["content"], str(bot["full_name"]), int(bot["user_id"]))
        ]
        if not signal and not tasks.created and not tasks.done:
            # AT-E3-08: a quiet day gets no summary; small talk is not activity.
            self._quiet.add((stream_id, day))
            return False

        language = self.language()
        sections = Sections.of(tasks)
        filtered = None
        if signal:
            answer = self.ai.complete(
                "daily_summary",
                messages.text(language, "summary_ai_system"),
                sections.counts_prompt() + "\n\nMessages:\n" + conversation_prompt(signal),
            )
            if answer is not None:
                filtered = parse_filtered(answer, signal)
                if filtered is None:
                    logger.warning("Could not read the AI's daily summary")
        content = self.render(language, stream_id, day, chat, signal, sections, filtered)

        with self.transaction() as connection:
            claimed = connection.execute(
                pg_insert(DailySummary)
                .values(stream_id=stream_id, day=day, used_ai=filtered is not None)
                .on_conflict_do_nothing()
                .returning(DailySummary.id)
            ).scalar_one_or_none()
            if claimed is None:
                return False
            self.client.send_stream_message(
                stream_id, messages.text(language, "summary_topic"), content
            )
        return True

    def render(
        self,
        language: str,
        stream_id: int,
        day: date,
        chat: list[dict[str, Any]],
        signal: list[dict[str, Any]],
        sections: Sections,
        filtered: Filtered | None,
    ) -> str:
        stream_name = str(self.client.get_stream(stream_id)["name"])
        names = {int(user["user_id"]): str(user["full_name"]) for user in self.client.get_users()}
        header = messages.text(language, "summary_header", day=day.strftime("%d/%m/%Y"))
        headline = filtered.headline if filtered is not None else None
        headline = headline or self._counts(language, sections)
        parts = [header + (f"\n> {headline}" if headline else "")]
        today = day + timedelta(days=1)
        for key, listed in (
            ("summary_overdue", sections.overdue),
            ("summary_next_day", sections.next_day),
            ("summary_created", sections.created),
        ):
            if listed:
                lines = [messages.text(language, key, count=len(listed))]
                lines += self._task_lines(
                    language, key, stream_id, stream_name, listed, names, today
                )
                parts.append("\n".join(lines))
        if chat:
            parts.append(self._chat_section(language, stream_name, chat, signal, filtered))
        if sections.done:
            lines = self._task_lines(
                language, "summary_done", stream_id, stream_name, sections.done, names, today
            )
            title = messages.text(language, "summary_done", count=len(sections.done))
            parts.append(f"```spoiler {title}\n" + "\n".join(lines) + "\n```")
        return "\n\n".join(parts)

    def _counts(self, language: str, sections: Sections) -> str | None:
        """The overview without AI: how many tasks are in each section."""
        counts = [
            messages.text(language, key, count=len(listed))
            for key, listed in (
                ("summary_count_overdue", sections.overdue),
                ("summary_count_next_day", sections.next_day),
                ("summary_count_created", sections.created),
                ("summary_count_done", sections.done),
            )
            if listed
        ]
        return " · ".join(counts) + "." if counts else None

    def _chat_section(
        self,
        language: str,
        stream_name: str,
        chat: list[dict[str, Any]],
        signal: list[dict[str, Any]],
        filtered: Filtered | None,
    ) -> str:
        lines = [messages.text(language, "summary_chat", count=len(chat))]
        if not signal or (filtered is not None and not filtered.highlights):
            lines.append("- " + messages.text(language, "summary_no_highlights"))
        elif filtered is not None:
            for highlight in filtered.highlights:
                message = highlight.message
                link = f"#**{stream_name}>{message['subject']}@{message['id']}**"
                kind = messages.text(language, f"summary_{highlight.kind}")
                lines.append(f"- {kind}: {highlight.text} {link}")
        elif self.ai.settings().mode is AIMode.OFF:
            lines.append(messages.text(language, "summary_ai_off"))
        else:
            lines.append(messages.text(language, "summary_ai_failed"))
        return "\n".join(lines)

    def _task_lines(
        self,
        language: str,
        key: str,
        stream_id: int,
        stream_name: str,
        tasks: list[TaskSnapshot],
        names: dict[int, str],
        today: date,
    ) -> list[str]:
        # The summary is posted in the channel itself, so links omit its name.
        lines = []
        for task in tasks[:MAX_LISTED_TASKS]:
            url = topic_url(stream_id, stream_name, task.topic_name)
            parts = [f"[{task.topic_name}]({url})"]
            if task.assignee_zulip_id is None:
                parts.append("👤 " + messages.text(language, "summary_unassigned"))
            else:
                name = names.get(task.assignee_zulip_id, "")
                parts.append(f"👤 @_**{name}|{task.assignee_zulip_id}**")
            if key != "summary_done":
                parts.append(self._when(language, key, task, today))
            if task.priority in ("urgent", "high"):
                parts.append("🔥 " + messages.priority_label(language, task.priority))
            lines.append("- " + " · ".join(parts))
        if len(tasks) > MAX_LISTED_TASKS:
            lines.append(f"- … (+{len(tasks) - MAX_LISTED_TASKS})")
        return lines

    def _when(self, language: str, key: str, task: TaskSnapshot, today: date) -> str:
        due = task.due_at.astimezone(TIMEZONE) if task.due_at is not None else None
        if key == "summary_overdue" and due is not None:
            return messages.text(language, "summary_late", days=(today - due.date()).days)
        if key == "summary_next_day":
            if due is not None and due.date() == today:
                return messages.text(language, "summary_due", value=due.strftime("%H:%M"))
            start = task.start_at.astimezone(TIMEZONE) if task.start_at is not None else None
            if start is not None:
                return messages.text(language, "summary_starts", value=start.strftime("%H:%M"))
        if due is None:
            return messages.text(language, "summary_no_due")
        return messages.text(language, "summary_due", value=due.strftime("%d/%m %H:%M"))

    def run_forever(self, sleep: Callable[[float], None] = time.sleep) -> None:
        while True:
            try:
                sent = self.send_due()
                if sent:
                    logger.info("Posted %d daily summaries", sent)
            except Exception:
                logger.exception("Could not post daily summaries")
            sleep(CHECK_INTERVAL_SECONDS)
