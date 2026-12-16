import logging
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from sqlalchemy import Connection, func, select

from nosa_agent.bot import Bot
from nosa_agent.commands import TIMEZONE
from nosa_agent.domain import TaskService
from nosa_agent.store.models import Board, BoardColumn, Notification, Task
from nosa_agent.zulip_api import ZulipError

BOT: dict[str, Any] = {"user_id": 29, "full_name": "Trợ lý", "is_active": True}
IAGO: dict[str, Any] = {"user_id": 1, "full_name": "Iago", "is_active": True}
LAN: dict[str, Any] = {"user_id": 2, "full_name": "Lan", "is_active": True}
LAN_2: dict[str, Any] = {"user_id": 3, "full_name": "Lan", "is_active": True}
GONE: dict[str, Any] = {"user_id": 4, "full_name": "Old Staff", "is_active": False}
OUTSIDER: dict[str, Any] = {"user_id": 5, "full_name": "Khách", "is_active": True}
COLLEAGUE: dict[str, Any] = {"user_id": 6, "full_name": "Đồng Nghiệp", "is_active": True}
STREAM_ID = 10
NOW = datetime(2026, 12, 4, 10, 0, tzinfo=TIMEZONE)


class FakeZulip:
    def __init__(self, users: list[dict[str, Any]], topics_policy: str = "inherit") -> None:
        self.users = users
        self.topics_policy = topics_policy
        self.can_change_policy = True
        self.archived = False
        self.sent: list[tuple[str, Any, str]] = []
        # Channels the bot is in, and whether it may join the others.
        self.member_of = {STREAM_ID}
        self.can_join = True
        # Earlier messages of every conversation.
        self.history: list[dict[str, Any]] = []

    def get_own_user(self) -> dict[str, Any]:
        return BOT

    def get_users(self) -> list[dict[str, Any]]:
        return self.users

    def get_stream(self, stream_id: int) -> dict[str, Any]:
        return {
            "stream_id": stream_id,
            "name": "Kinh doanh",
            "topics_policy": self.topics_policy,
            "is_archived": self.archived,
        }

    def is_subscribed(self, user_id: int, stream_id: int) -> bool:
        assert user_id == BOT["user_id"]
        return stream_id in self.member_of

    def subscribe_self(self, stream_name: str) -> None:
        if not self.can_join:
            raise ZulipError("BAD_REQUEST", "Invalid channel name")
        self.member_of.add(STREAM_ID)

    def set_stream_topics_policy(self, stream_id: int, topics_policy: str) -> None:
        if not self.can_change_policy:
            raise ZulipError("UNAUTHORIZED_PRINCIPAL", "Insufficient permission")
        self.topics_policy = topics_policy

    def get_messages_before(
        self, anchor: int, narrow: list[dict[str, Any]], limit: int
    ) -> list[dict[str, Any]]:
        return [message for message in self.history if message["id"] < anchor][-limit:]

    def send_stream_message(self, stream_id: int, topic: str, content: str) -> int:
        self.sent.append(("stream", (stream_id, topic), content))
        return len(self.sent)

    def send_direct_message(self, user_ids: Any, content: str) -> int:
        self.sent.append(("direct", tuple(user_ids), content))
        return len(self.sent)


class FakeAccess:
    def can_view_stream(self, user_id: int, stream_id: int) -> bool:
        return user_id in {
            BOT["user_id"],
            IAGO["user_id"],
            LAN["user_id"],
            LAN_2["user_id"],
            COLLEAGUE["user_id"],
        }

    def is_moderator(self, user_id: int) -> bool:
        return False


def make_bot(connection: Connection, zulip: FakeZulip, language: str = "vi") -> Bot:
    @contextmanager
    def transaction() -> Iterator[Connection]:
        with connection.begin_nested():
            yield connection

    return Bot(
        zulip,  # type: ignore[arg-type]
        transaction=transaction,
        access=FakeAccess(),
        language=lambda: language,
        now=lambda: NOW,
    )


def stream_event(content: str, message_id: int = 100, sender: dict[str, Any] = IAGO) -> Any:
    return {
        "type": "message",
        "message": {
            "id": message_id,
            "type": "stream",
            "stream_id": STREAM_ID,
            "display_recipient": "Kinh doanh",
            "subject": "chung",
            "sender_id": sender["user_id"],
            "sender_full_name": sender["full_name"],
            "content": content,
        },
    }


def direct_event(content: str, sender: dict[str, Any] = IAGO) -> Any:
    return {
        "type": "message",
        "message": {
            "id": 200,
            "type": "private",
            "display_recipient": [{"id": sender["user_id"]}, {"id": BOT["user_id"]}],
            "sender_id": sender["user_id"],
            "sender_full_name": sender["full_name"],
            "content": content,
        },
    }


def tasks(connection: Connection) -> list[Any]:
    return list(connection.execute(select(Task.number, Task.title, Task.topic_name)).all())


@pytest.fixture
def zulip() -> FakeZulip:
    return FakeZulip([BOT, IAGO, LAN, GONE, OUTSIDER, COLLEAGUE])


def test_assign_creates_task_card_reply_and_dm(connection: Connection, zulip: FakeZulip) -> None:
    bot = make_bot(connection, zulip)
    bot.handle(stream_event("@**Trợ lý** giao @**Lan** gửi báo giá hạn mai 17h !cao"))

    [task] = tasks(connection)
    assert task.title == "gửi báo giá"
    topic = f"#{task.number} gửi báo giá"
    assert task.topic_name == topic
    board_count = connection.execute(select(func.count()).select_from(Board)).scalar_one()
    assert board_count == 1

    card, created, dm = zulip.sent
    assert card[:2] == ("stream", (STREAM_ID, topic))
    assert "Người phụ trách: @**Lan|2**" in card[2]
    assert "Người giao: @_**Iago|1**" in card[2]
    assert "Hạn: 05/12/2026 17:00" in card[2]
    assert "Ưu tiên: Cao" in card[2]
    assert created[:2] == ("stream", (STREAM_ID, "chung"))
    assert f"#**Kinh doanh>{topic}**" in created[2]
    assert dm[:2] == ("direct", (LAN["user_id"],))
    assert "@**Iago|1** giao cho bạn việc" in dm[2]


def test_redelivered_command_creates_one_task(connection: Connection, zulip: FakeZulip) -> None:
    # AT-E1-13
    bot = make_bot(connection, zulip)
    event = stream_event("@**Trợ lý** giao @**Lan** gửi báo giá")
    bot.handle(event)
    sent = len(zulip.sent)
    bot.handle(event)
    assert len(tasks(connection)) == 1
    assert len(zulip.sent) == sent


def test_assigning_yourself_sends_no_dm(connection: Connection, zulip: FakeZulip) -> None:
    make_bot(connection, zulip).handle(stream_event("@**Trợ lý** giao @**Iago** tự nhắc"))
    assert [kind for kind, _, _ in zulip.sent] == ["stream", "stream"]


@pytest.mark.parametrize(
    ("content", "expected"),
    [
        # AT-E1-14
        ("@**Trợ lý** giao @**Old Staff** việc", "Old Staff đã bị vô hiệu hóa"),
        ("@**Trợ lý** giao @**Khách** việc", "Khách không xem được nhóm này"),
        ("@**Trợ lý** giao @**Ai Đó** việc", "Không tìm thấy người dùng `Ai Đó`"),
        ("@**Trợ lý** giao Lan việc", "Bạn chưa @nhắc người nhận việc"),
    ],
)
def test_refused_assignments_reply_without_task(
    connection: Connection, zulip: FakeZulip, content: str, expected: str
) -> None:
    make_bot(connection, zulip).handle(stream_event(content))
    assert tasks(connection) == []
    [(kind, where, reply)] = zulip.sent
    assert (kind, where) == ("stream", (STREAM_ID, "chung"))
    assert expected in reply


def test_ambiguous_name_asks_to_pick(connection: Connection) -> None:
    zulip = FakeZulip([BOT, IAGO, LAN, LAN_2])
    bot = make_bot(connection, zulip)
    bot.handle(stream_event("@**Trợ lý** giao @**Lan** việc"))
    assert "Có nhiều người tên `Lan`" in zulip.sent[0][2]
    bot.handle(stream_event("@**Trợ lý** giao @**Lan|3** việc", message_id=101))
    assert len(tasks(connection)) == 1


def test_english_organization_gets_english_replies(
    connection: Connection, zulip: FakeZulip
) -> None:
    # AT-E0-18, at the organization level.
    make_bot(connection, zulip, language="en").handle(
        stream_event("@**Trợ lý** giao @**Lan** task hạn mai")
    )
    card, created, _ = zulip.sent
    assert "Assignee: @**Lan|2**" in card[2]
    assert created[2].startswith("Created task")


def test_direct_message_asks_to_use_a_channel(connection: Connection, zulip: FakeZulip) -> None:
    make_bot(connection, zulip).handle(direct_event("giao @**Lan** việc"))
    assert tasks(connection) == []
    [(kind, where, reply)] = zulip.sent
    assert (kind, where) == ("direct", (IAGO["user_id"],))
    assert "Hãy giao việc trong một nhóm" in reply


def test_messages_without_bot_mention_are_ignored(connection: Connection, zulip: FakeZulip) -> None:
    bot = make_bot(connection, zulip)
    bot.handle(stream_event("giao @**Lan** việc"))
    bot.handle(stream_event("@**Trợ lý** giao @**Lan** việc", sender=BOT, message_id=102))
    assert zulip.sent == []
    assert tasks(connection) == []


@pytest.mark.parametrize("content", ["@**Trợ lý** trợ giúp", "@**Trợ lý** giúp?", "@**Trợ lý**"])
def test_help_lists_the_commands(connection: Connection, zulip: FakeZulip, content: str) -> None:
    make_bot(connection, zulip).handle(stream_event(content))
    [(kind, where, reply)] = zulip.sent
    assert (kind, where) == ("stream", (STREAM_ID, "chung"))
    assert reply.startswith("Mình là **Trợ lý**")
    assert "`việc của tôi`" in reply
    assert "[ứng dụng Việc](/viec/)" in reply


def test_messages_the_bot_does_not_understand_point_to_help(
    connection: Connection, zulip: FakeZulip
) -> None:
    bot = make_bot(connection, zulip)
    bot.handle(stream_event("@**Trợ lý** nhờ anh Bảo gửi lại file hợp đồng trước thứ 4 nhé"))
    bot.handle(direct_event("giúp"))
    bot.handle(direct_event("hôm nay tôi có những việc gì?"))
    replies = [(kind, reply.split("\n")[0]) for kind, _, reply in zulip.sent]
    not_understood = (
        "Mình chưa hiểu tin này: mình chỉ hiểu các lệnh, chưa hiểu câu nói tự do. "
        "Gõ `trợ giúp` để xem các lệnh."
    )
    assert replies == [
        ("stream", not_understood),
        ("direct", "Mình là **Trợ lý**, hiện hiểu các lệnh sau:"),
        ("direct", not_understood),
    ]
    # The full help is only sent when asked for, not repeated with
    # every message the bot does not understand.
    assert "Giao việc" not in zulip.sent[0][2]
    assert tasks(connection) == []


def test_group_direct_messages_need_a_mention(connection: Connection, zulip: FakeZulip) -> None:
    bot = make_bot(connection, zulip)
    event = direct_event("Lan ơi chiều nay họp nhé")
    event["message"]["display_recipient"].append({"id": LAN["user_id"]})
    bot.handle(event)
    assert zulip.sent == []
    event["message"]["content"] = "@**Trợ lý** trợ giúp"
    bot.handle(event)
    assert len(zulip.sent) == 1


def test_bot_joins_the_channel_of_a_new_task(connection: Connection, zulip: FakeZulip) -> None:
    zulip.member_of = set()
    make_bot(connection, zulip).handle(stream_event("@**Trợ lý** giao @**Lan** gửi báo giá"))
    assert zulip.member_of == {STREAM_ID}
    reply = next(content for kind, where, content in zulip.sent if where == (STREAM_ID, "chung"))
    assert "chưa ở trong nhóm" not in reply


def test_task_in_a_channel_the_bot_cannot_join_says_so(
    connection: Connection, zulip: FakeZulip
) -> None:
    zulip.member_of = set()
    zulip.can_join = False
    make_bot(connection, zulip).handle(stream_event("@**Trợ lý** giao @**Lan** gửi báo giá"))
    assert len(tasks(connection)) == 1
    reply = next(content for kind, where, content in zulip.sent if where == (STREAM_ID, "chung"))
    assert reply.startswith("Đã tạo việc")
    assert "Trợ lý chưa ở trong nhóm này" in reply


def test_bot_joins_channels_with_boards_on_start(connection: Connection, zulip: FakeZulip) -> None:
    bot = make_bot(connection, zulip)
    bot.handle(stream_event("@**Trợ lý** giao @**Lan** gửi báo giá"))
    zulip.member_of = set()
    bot.join_board_channels()
    assert zulip.member_of == {STREAM_ID}


def test_enables_topics_in_general_chat_channels(connection: Connection) -> None:
    # ADR-013
    zulip = FakeZulip([BOT, IAGO, LAN], topics_policy="empty_topic_only")
    make_bot(connection, zulip).handle(stream_event("@**Trợ lý** giao @**Lan** việc"))
    assert zulip.topics_policy == "allow_empty_topic"
    assert zulip.sent[0][1][1].startswith("#")


def test_reports_when_topics_cannot_be_enabled(connection: Connection) -> None:
    zulip = FakeZulip([BOT, IAGO, LAN], topics_policy="empty_topic_only")
    zulip.can_change_policy = False
    make_bot(connection, zulip).handle(stream_event("@**Trợ lý** giao @**Lan** việc"))
    [task] = tasks(connection)
    [(_, where, reply)] = zulip.sent
    assert where == (STREAM_ID, "chung")
    assert f"Đã tạo việc #{task.number}" in reply
    assert "đang tắt chủ đề" in reply


def assign_many(bot: Bot, count: int, assignee: str = "Lan") -> None:
    for index in range(count):
        bot.handle(
            stream_event(
                f"@**Trợ lý** giao @**{assignee}** việc số {index + 1} hạn {index % 28 + 1}/1",
                message_id=1000 + index,
            )
        )


def test_my_tasks_lists_only_own_tasks(connection: Connection, zulip: FakeZulip) -> None:
    # AT-E1-15
    bot = make_bot(connection, zulip)
    assign_many(bot, 2, "Lan")
    bot.handle(stream_event("@**Trợ lý** giao @**Iago** việc của Iago", message_id=999))
    zulip.sent.clear()

    bot.handle(direct_event("việc của tôi", sender=LAN))
    [(kind, where, reply)] = zulip.sent
    assert (kind, where) == ("direct", (LAN["user_id"],))
    assert "(2 việc đang mở, trang 1/1)" in reply
    assert "việc số 1" in reply
    assert "việc số 2" in reply
    assert "Iago" not in reply
    assert "hạn 01/01/2027 17:00" in reply


def test_my_tasks_paginates(connection: Connection, zulip: FakeZulip) -> None:
    # AT-E1-16
    bot = make_bot(connection, zulip)
    assign_many(bot, 45)
    zulip.sent.clear()

    bot.handle(direct_event("việc của tôi", sender=LAN))
    first = zulip.sent[-1][2]
    assert "(45 việc đang mở, trang 1/3)" in first
    assert first.count("\n") == 21
    assert "Gõ `việc của tôi 2`" in first
    assert len(first) < 10000

    bot.handle(direct_event("việc của tôi 3", sender=LAN))
    last = zulip.sent[-1][2]
    assert "trang 3/3" in last
    assert last.splitlines()[1].startswith("41. ")
    assert "Gõ `việc của tôi" not in last


def test_my_tasks_in_a_channel_replies_privately(connection: Connection, zulip: FakeZulip) -> None:
    make_bot(connection, zulip).handle(stream_event("@**Trợ lý** việc của tôi"))
    [(kind, where, reply)] = zulip.sent
    assert (kind, where) == ("direct", (IAGO["user_id"],))
    assert reply == "Bạn không có việc nào đang mở."


def reaction(message_id: int, user: dict[str, Any], op: str = "add", code: str = "2705") -> Any:
    return {
        "type": "reaction",
        "op": op,
        "message_id": message_id,
        "user_id": user["user_id"],
        "emoji_code": code,
        "emoji_name": "check",
    }


def created_task(connection: Connection, zulip: FakeZulip) -> tuple[Bot, Any, int]:
    """A bot with one task for Lan; returns the bot, the task and its card id."""
    bot = make_bot(connection, zulip)
    bot.handle(stream_event("@**Trợ lý** giao @**Lan** gửi báo giá"))
    card_id = 1
    task = connection.execute(select(Task.id, Task.topic_name, Task.card_message_id)).one()
    assert task.card_message_id == card_id
    return bot, task, card_id


def status_and_column(connection: Connection) -> tuple[str, str]:
    row = connection.execute(
        select(Task.status, BoardColumn.name).join(BoardColumn, Task.column_id == BoardColumn.id)
    ).one()
    return row.status, row.name


def test_check_reaction_completes_task(connection: Connection, zulip: FakeZulip) -> None:
    bot, task, card_id = created_task(connection, zulip)
    zulip.sent.clear()
    bot.handle(reaction(card_id, LAN))
    assert status_and_column(connection) == ("done", "Xong")
    [(_, where, reply)] = zulip.sent
    assert where == (STREAM_ID, task.topic_name)
    assert reply == ":check: @**Lan|2** đã hoàn thành việc này."


def test_reaction_without_permission_changes_nothing(
    connection: Connection, zulip: FakeZulip
) -> None:
    # AT-E1-17
    bot, _, card_id = created_task(connection, zulip)
    zulip.sent.clear()
    bot.handle(reaction(card_id, COLLEAGUE))
    assert status_and_column(connection) == ("active", "Cần làm")
    assert zulip.sent == []


def test_other_reactions_are_ignored(connection: Connection, zulip: FakeZulip) -> None:
    bot, _, card_id = created_task(connection, zulip)
    bot.handle(reaction(card_id, LAN, code="1f44d"))
    bot.handle(reaction(card_id + 100, LAN))
    assert status_and_column(connection) == ("active", "Cần làm")


def test_removing_check_within_five_minutes_reopens(
    connection: Connection, zulip: FakeZulip
) -> None:
    # AT-E1-18
    bot, task, card_id = created_task(connection, zulip)
    doing = connection.execute(
        select(BoardColumn.id).where(BoardColumn.name == "Đang làm")
    ).scalar_one()
    with connection.begin_nested():
        TaskService(connection, FakeAccess()).move_task(
            LAN["user_id"], task.id, expected_version=1, column_id=doing
        )
    bot.handle(reaction(card_id, LAN))
    zulip.sent.clear()

    bot.now = lambda: datetime.now(timezone.utc) + timedelta(minutes=4)
    bot.handle(reaction(card_id, LAN, op="remove"))
    assert status_and_column(connection) == ("active", "Đang làm")
    assert "đã mở lại việc này" in zulip.sent[-1][2]


def test_removing_check_later_keeps_task_done(connection: Connection, zulip: FakeZulip) -> None:
    bot, _, card_id = created_task(connection, zulip)
    bot.handle(reaction(card_id, LAN))
    bot.now = lambda: datetime.now(timezone.utc) + timedelta(minutes=6)
    bot.handle(reaction(card_id, LAN, op="remove"))
    assert status_and_column(connection) == ("done", "Xong")


@pytest.mark.parametrize("word", ["xong", "Xong!", "đã xong", "xong rồi", "done"])
def test_done_message_in_task_topic_completes(
    connection: Connection, zulip: FakeZulip, word: str
) -> None:
    bot, task, _ = created_task(connection, zulip)
    event = stream_event(word, message_id=500, sender=LAN)
    event["message"]["subject"] = task.topic_name
    bot.handle(event)
    assert status_and_column(connection) == ("done", "Xong")


def test_done_message_elsewhere_is_ignored(connection: Connection, zulip: FakeZulip) -> None:
    bot, _, _ = created_task(connection, zulip)
    bot.handle(stream_event("xong", message_id=500, sender=LAN))
    assert status_and_column(connection) == ("active", "Cần làm")


def test_renamed_task_topic_is_followed(connection: Connection, zulip: FakeZulip) -> None:
    # AT-E1-19
    bot, task, card_id = created_task(connection, zulip)
    rename = {
        "type": "update_message",
        "user_id": IAGO["user_id"],
        "stream_id": STREAM_ID,
        "orig_subject": task.topic_name,
        "subject": "#1 Báo giá khách A",
        "propagate_mode": "change_all",
        "message_ids": [card_id],
    }
    bot.handle(rename | {"propagate_mode": "change_one", "subject": "khác"})
    assert connection.execute(select(Task.topic_name)).scalar_one() == task.topic_name

    bot.handle(rename)
    assert connection.execute(select(Task.topic_name)).scalar_one() == "#1 Báo giá khách A"

    # "xong" in the new topic still completes the task.
    event = stream_event("xong", message_id=500, sender=LAN)
    event["message"]["subject"] = "#1 Báo giá khách A"
    bot.handle(event)
    assert status_and_column(connection) == ("done", "Xong")


def test_archived_channel_explains_read_only(connection: Connection, zulip: FakeZulip) -> None:
    # AT-E1-20
    bot, task, _ = created_task(connection, zulip)
    archive = {"type": "stream", "op": "update", "stream_id": STREAM_ID}
    bot.handle(archive | {"property": "is_archived", "value": True})
    zulip.sent.clear()

    event = stream_event("xong", message_id=500, sender=LAN)
    event["message"]["subject"] = task.topic_name
    bot.handle(event)
    assert status_and_column(connection) == ("active", "Cần làm")
    [(_, where, reply)] = zulip.sent
    assert where == (STREAM_ID, task.topic_name)
    assert "đã được lưu trữ" in reply

    bot.handle(archive | {"property": "is_archived", "value": False})
    bot.handle(event | {"message": event["message"] | {"id": 501}})
    assert status_and_column(connection) == ("done", "Xong")


def test_deleted_card_no_longer_completes(connection: Connection, zulip: FakeZulip) -> None:
    bot, _, card_id = created_task(connection, zulip)
    bot.handle({"type": "delete_message", "message_ids": [card_id]})
    bot.handle(reaction(card_id, LAN))
    assert status_and_column(connection) == ("active", "Cần làm")


def test_command_in_archived_channel_creates_nothing(
    connection: Connection, zulip: FakeZulip
) -> None:
    # A command fetched after the agent was down, when the channel has
    # since been archived.
    zulip.archived = True
    make_bot(connection, zulip).handle(stream_event("@**Trợ lý** giao @**Lan** việc"))
    assert tasks(connection) == []
    assert zulip.sent == []
    assert connection.execute(select(func.count()).select_from(Board)).scalar_one() == 0


def test_command_in_archived_channel_marks_existing_board(
    connection: Connection, zulip: FakeZulip
) -> None:
    bot, _, _ = created_task(connection, zulip)
    zulip.archived = True
    bot.handle(stream_event("@**Trợ lý** giao @**Lan** việc khác", message_id=101))
    assert len(tasks(connection)) == 1
    assert connection.execute(select(Board.archived_at)).scalar_one() is not None


def test_info_logs_contain_no_message_or_task_content(
    connection: Connection, zulip: FakeZulip, caplog: pytest.LogCaptureFixture
) -> None:
    # AT-E1-22
    caplog.set_level(logging.INFO)
    zulip.users.append({"user_id": 7, "full_name": "Bí Mật", "is_active": True})
    bot, task, card_id = created_task(connection, zulip)
    private_title = "hợp đồng mật số 42"
    bot.handle(stream_event(f"@**Trợ lý** giao @**Lan** {private_title} hạn mai", message_id=301))
    bot.handle(stream_event(f"@**Trợ lý** giao @**Bí Mật** {private_title}", message_id=302))
    bot.handle(stream_event(f"@**Trợ lý** giao @**Lan** {private_title} hạn 32/13", message_id=303))
    bot.handle(direct_event("việc của tôi", sender=LAN))
    bot.handle(reaction(card_id, COLLEAGUE))
    bot.handle(reaction(card_id, LAN))
    assert caplog.records, "expected some INFO logs"
    logged = "\n".join(record.getMessage() for record in caplog.records)
    for content in [private_title, "gửi báo giá", task.topic_name, "Bí Mật", "Lan"]:
        assert content not in logged


def test_messages_in_task_topics_are_queued_for_digests(
    connection: Connection, zulip: FakeZulip
) -> None:
    bot, task, _ = created_task(connection, zulip)

    def in_topic(sender: dict[str, Any], message_id: int) -> Any:
        event = stream_event("Đã gửi bản nháp", message_id, sender)
        event["message"]["subject"] = task.topic_name
        return event

    bot.handle(in_topic(LAN, 300))
    bot.handle(in_topic(BOT, 301))
    queued = connection.execute(
        select(Notification.recipient_zulip_id, Notification.actor_zulip_id, Notification.field)
    ).all()
    # Iago assigned the task, so follows it; the bot's own posts are not comments.
    assert [tuple(row) for row in queued] == [(IAGO["user_id"], LAN["user_id"], "comment")]


def test_completing_a_recurring_task_posts_the_next_card(
    connection: Connection, zulip: FakeZulip
) -> None:
    """E3-T05."""
    bot = make_bot(connection, zulip)
    bot.handle(stream_event("@**Trợ lý** giao @**Lan** gửi báo cáo hạn thứ 2 hằng tuần"))
    first = connection.execute(select(Task.id, Task.card_message_id)).one()
    [card] = [content for _, _, content in zulip.sent if content.startswith("**#")]
    assert "Lặp lại: Hằng tuần" in card
    zulip.sent.clear()

    bot.handle(reaction(first.card_message_id, LAN))
    following = connection.execute(
        select(Task.id, Task.topic_name, Task.card_message_id).where(
            Task.parent_task_id == first.id
        )
    ).one()
    assert following.card_message_id is not None
    places = [where for _, where, _ in zulip.sent]
    assert (STREAM_ID, following.topic_name) in places

    # Completing the first task again after reopening posts no second card.
    zulip.sent.clear()
    bot.handle(reaction(first.card_message_id, LAN, op="remove"))
    bot.handle(reaction(first.card_message_id, LAN))
    assert (STREAM_ID, following.topic_name) not in [where for _, where, _ in zulip.sent]
