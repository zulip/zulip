import json
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import datetime
from typing import Any

import httpx
import pytest
from sqlalchemy import Connection, select, update

from nosa_agent.ai import AIMode, AIService, AISettings
from nosa_agent.bot import Bot
from nosa_agent.commands import TIMEZONE
from nosa_agent.free_text import FreeText, UnreadableAnswerError, parse_answer
from nosa_agent.store.models import Task, TaskPriority
from test_bot import (
    IAGO,
    LAN,
    NOW,
    STREAM_ID,
    FakeZulip,
    direct_event,
    make_bot,
    stream_event,
)

LOCAL_AI = AISettings(
    mode=AIMode.LOCAL, base_url="http://ollama.internal:11434/v1", model="qwen-test"
)


class FakeModel:
    """Answers every prompt with `actions`, set once the test knows the task numbers."""

    def __init__(self, actions: list[dict[str, Any]] | None = None) -> None:
        self.actions = actions
        self.prompts: list[str] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if self.actions is None:
            raise AssertionError("AI must not be called")
        self.prompts.append(json.loads(request.content)["messages"][-1]["content"])
        content = json.dumps({"actions": self.actions})
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})


def no_ai_call(request: httpx.Request) -> httpx.Response:
    raise AssertionError("AI must not be called")


def with_ai(
    connection: Connection,
    zulip: FakeZulip,
    handler: Callable[[httpx.Request], httpx.Response],
    settings: AISettings | None = LOCAL_AI,
) -> Bot:
    @contextmanager
    def transaction() -> Iterator[Connection]:
        with connection.begin_nested():
            yield connection

    ai = AIService(transaction, None, httpx.Client(transport=httpx.MockTransport(handler)))
    if settings is not None:
        ai.save(settings, updated_by=IAGO["user_id"])
    bot = make_bot(connection, zulip)
    bot.free_text = FreeText(bot, ai)
    return bot


@pytest.fixture
def zulip() -> FakeZulip:
    return FakeZulip([IAGO, LAN])


def add_task(connection: Connection, bot: Bot, title: str, message_id: int) -> Any:
    bot.handle(stream_event(f"@**Trợ lý** giao @**Iago** {title} hạn mai 17h", message_id))
    return connection.execute(select(Task).where(Task.title == title)).one()


def test_free_text_changes_wait_for_confirmation(connection: Connection, zulip: FakeZulip) -> None:
    model = FakeModel()
    bot = with_ai(connection, zulip, model)
    first = add_task(connection, bot, "duyệt chiết khấu", 101)
    second = add_task(connection, bot, "kiểm thử giao việc", 102)
    new_due = datetime(2026, 12, 12, 17, 0, tzinfo=TIMEZONE)
    model.actions = [
        {"action": "set_due", "task": first.number, "when": "2026-12-12 17:00"},
        {"action": "complete", "task": second.number},
    ]
    zulip.sent.clear()

    bot.handle(direct_event(f"Gia hạn #{first.number} qua tuần sau. #{second.number} đã done"))

    # The model sees the sender's tasks, to read "#N" and "next week" against.
    assert f"#{first.number} duyệt chiết khấu (start none, due 2026-12-05 17:00" in model.prompts[0]
    [(kind, where, question)] = zulip.sent
    assert (kind, where) == ("direct", (IAGO["user_id"],))
    assert "Mình hiểu là:" in question
    assert (
        f"Đổi hạn **#{first.number} duyệt chiết khấu**: 05/12/2026 17:00 → **12/12/2026 17:00**"
        in question
    )
    assert f"Hoàn thành **#{second.number} kiểm thử giao việc**" in question
    # Nothing changes before the sender confirms.
    assert connection.execute(select(Task.status).where(Task.id == second.id)).scalar() == "active"

    zulip.sent.clear()
    bot.handle(direct_event("đồng ý"))

    assert connection.execute(select(Task.due_at).where(Task.id == first.id)).scalar() == new_due
    assert connection.execute(select(Task.status).where(Task.id == second.id)).scalar() == "done"
    completed = [sent for sent in zulip.sent if sent[1] == (STREAM_ID, second.topic_name)]
    assert ":check: @**Iago|1** đã hoàn thành việc này." in completed[0][2]
    result = zulip.sent[-1]
    assert result[:2] == ("direct", (IAGO["user_id"],))
    assert result[2].count(":check:") == 2

    # The question was answered; "đồng ý" again is not a confirmation.
    zulip.sent.clear()
    bot.handle(direct_event("đồng ý"))
    assert "Mình hiểu là:" in zulip.sent[-1][2]


def test_cancelling_changes_nothing(connection: Connection, zulip: FakeZulip) -> None:
    model = FakeModel()
    bot = with_ai(connection, zulip, model)
    task = add_task(connection, bot, "duyệt chiết khấu", 101)
    model.actions = [{"action": "complete", "task": task.number}]
    bot.handle(direct_event(f"#{task.number} xong rồi nhé"))
    zulip.sent.clear()

    bot.handle(direct_event("hủy"))

    assert zulip.sent == [("direct", (IAGO["user_id"],), "Đã hủy, mình không đổi gì.")]
    assert connection.execute(select(Task.status).where(Task.id == task.id)).scalar() == "active"


def test_typo_of_di_confirms(connection: Connection, zulip: FakeZulip) -> None:
    model = FakeModel()
    bot = with_ai(connection, zulip, model)
    task = add_task(connection, bot, "duyệt chiết khấu", 101)
    model.actions = [{"action": "complete", "task": task.number}]
    bot.handle(direct_event(f"#{task.number} xong rồi nhé"))

    bot.handle(direct_event("đy"))

    assert connection.execute(select(Task.status).where(Task.id == task.id)).scalar() == "done"


def test_unclear_reply_keeps_the_question(connection: Connection, zulip: FakeZulip) -> None:
    model = FakeModel()
    bot = with_ai(connection, zulip, model)
    task = add_task(connection, bot, "duyệt chiết khấu", 101)
    model.actions = [{"action": "complete", "task": task.number}]
    bot.handle(direct_event(f"#{task.number} xong rồi nhé"))
    model.actions = []
    zulip.sent.clear()

    bot.handle(direct_event("hmm"))

    [(_, _, reply)] = zulip.sent
    assert reply.startswith("Mình chưa hiểu tin này. Mình vẫn đang chờ bạn xác nhận:")
    assert f"- Hoàn thành **#{task.number} duyệt chiết khấu**" in reply
    bot.handle(direct_event("đồng ý"))
    assert connection.execute(select(Task.status).where(Task.id == task.id)).scalar() == "done"


def test_new_changes_replace_the_question(connection: Connection, zulip: FakeZulip) -> None:
    model = FakeModel()
    bot = with_ai(connection, zulip, model)
    task = add_task(connection, bot, "duyệt chiết khấu", 101)
    model.actions = [{"action": "complete", "task": task.number}]
    bot.handle(direct_event(f"#{task.number} xong rồi nhé"))
    model.actions = [{"action": "set_priority", "task": task.number, "priority": "urgent"}]
    bot.handle(direct_event(f"à không, #{task.number} gấp lắm"))

    bot.handle(direct_event("ok"))

    row = connection.execute(select(Task.status, Task.priority).where(Task.id == task.id)).one()
    assert tuple(row) == ("active", "urgent")


def test_ai_reads_the_recent_conversation(connection: Connection, zulip: FakeZulip) -> None:
    model = FakeModel([])
    bot = with_ai(connection, zulip, model)
    now = NOW.timestamp()
    zulip.history = [
        {
            "id": 150,
            "sender_full_name": "Iago",
            "content": "chuyện hôm qua",
            "timestamp": now - 7200,
        },
        {
            "id": 160,
            "sender_full_name": "Iago",
            "content": "nhờ Lan gửi\n báo giá mai nhé",
            "timestamp": now - 120,
        },
        {
            "id": 170,
            "sender_full_name": "Trợ lý",
            "content": "Mình chưa hiểu",
            "timestamp": now - 60,
        },
    ]

    bot.handle(direct_event("đy"))

    assert (
        "Recent conversation, oldest first:\n"
        "Iago: nhờ Lan gửi báo giá mai nhé\n"
        "Trợ lý: Mình chưa hiểu\n\n"
        "Message:\nđy"
    ) in model.prompts[0]
    assert "chuyện hôm qua" not in model.prompts[0]


def test_without_ai_the_bot_says_how_to_turn_it_on(
    connection: Connection, zulip: FakeZulip
) -> None:
    bot = with_ai(connection, zulip, no_ai_call, settings=None)
    bot.handle(direct_event("gia hạn #1 qua tuần sau"))
    [(_, _, reply)] = zulip.sent
    assert "chưa hiểu câu nói tự do" in reply
    assert "cần bật AI ở [Cài đặt AI](/viec/#/settings/ai)" in reply


@pytest.mark.parametrize(
    "answer",
    [
        "Xin lỗi, tôi không hiểu.",
        '{"actions": [{"action": "delete", "task": 1}]}',
        '{"actions": [{"action": "set_due", "task": 1, "when": "next week"}]}',
        '{"actions": []}',
        '{"actions": [], "reply": "  "}',
        '{"actions": [], "reply": 3}',
    ],
)
def test_unusable_answers_fall_back_to_help(
    connection: Connection, zulip: FakeZulip, answer: str
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"choices": [{"message": {"content": answer}}]})

    bot = with_ai(connection, zulip, handler)
    bot.handle(direct_event("làm gì đó đi"))
    [(_, _, reply)] = zulip.sent
    assert reply.startswith("Mình chưa hiểu tin này. Hãy nói rõ việc nào")


def test_unknown_task_is_refused(connection: Connection, zulip: FakeZulip) -> None:
    bot = with_ai(connection, zulip, FakeModel([{"action": "complete", "task": 999}]))
    bot.handle(direct_event("#999 xong"))
    [(_, _, reply)] = zulip.sent
    assert reply == "Không tìm thấy việc #999, hoặc bạn không xem được việc này."

    # No question is pending, so "ok" is just another message.
    zulip.sent.clear()
    bot.handle(direct_event("ok"))
    assert "Không tìm thấy việc #999" in zulip.sent[-1][2]


def test_task_edited_before_confirmation_is_not_changed(
    connection: Connection, zulip: FakeZulip
) -> None:
    model = FakeModel()
    bot = with_ai(connection, zulip, model)
    task = add_task(connection, bot, "duyệt chiết khấu", 101)
    model.actions = [{"action": "set_priority", "task": task.number, "priority": "urgent"}]
    bot.handle(direct_event(f"#{task.number} gấp lắm"))
    connection.execute(update(Task).where(Task.id == task.id).values(version=Task.version + 1))
    zulip.sent.clear()

    bot.handle(direct_event("ok"))

    assert "việc vừa được người khác sửa, hãy nhắn lại" in zulip.sent[-1][2]
    assert (
        connection.execute(select(Task.priority).where(Task.id == task.id)).scalar()
        == TaskPriority.MEDIUM.value
    )


def test_creating_a_task_needs_a_channel(connection: Connection, zulip: FakeZulip) -> None:
    create = {
        "action": "create",
        "title": "gửi báo giá",
        "person": LAN["user_id"],
        "due": "2026-12-05 17:00",
        "start": None,
        "priority": "high",
    }
    bot = with_ai(connection, zulip, FakeModel([create]))
    bot.handle(direct_event("nhờ Lan gửi báo giá mai nhé"))
    assert "Hãy giao việc trong một nhóm" in zulip.sent[-1][2]

    zulip.sent.clear()
    bot.handle(stream_event("@**Trợ lý** nhờ Lan gửi báo giá mai nhé"))
    assert (
        "Tạo việc **gửi báo giá** cho **Lan** · Cao · Hạn: 05/12/2026 17:00" in (zulip.sent[-1][2])
    )
    bot.handle(stream_event("@**Trợ lý** đồng ý", message_id=101))

    task = connection.execute(select(Task).where(Task.title == "gửi báo giá")).one()
    assert (task.assignee_zulip_id, task.priority) == (LAN["user_id"], "high")


def test_parse_answer_reads_code_blocks() -> None:
    [action] = parse_answer('```json\n{"actions": [{"action": "reopen", "task": 3}]}\n```').actions
    assert (action.kind, action.task_number) == ("reopen", 3)
    with pytest.raises(UnreadableAnswerError):
        parse_answer('{"actions": [{"action": "complete", "task": true}]}')


def test_questions_about_tasks_are_answered(connection: Connection, zulip: FakeZulip) -> None:
    prompts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        prompts.append(json.loads(request.content)["messages"][-1]["content"])
        content = json.dumps({"actions": [], "reply": "- #1 gửi báo giá, hạn 17:00"})
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    bot = with_ai(connection, zulip, handler)
    add_task(connection, bot, "gửi báo giá", 100)
    zulip.sent.clear()
    bot.handle(direct_event("việc nào cần tôi làm hôm nay?"))
    [(_, _, reply)] = zulip.sent
    assert reply == "- #1 gửi báo giá, hạn 17:00"
    assert "gửi báo giá (start none, due " in prompts[-1]
