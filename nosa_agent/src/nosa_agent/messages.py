"""Texts the bot posts, in Vietnamese and English (AT-E0-18).

Zulip's API does not expose other users' language settings, so the
bot writes in the organization's default language.
"""

from datetime import datetime

from nosa_agent.commands import TIMEZONE
from nosa_agent.store.models import Recurrence, TaskPriority

TEXTS = {
    "vi": {
        "card": (
            "**{topic}**\n"
            "Người phụ trách: {assignee}\n"
            "Người giao: {creator}\n"
            "{dates}"
            "Ưu tiên: {priority}\n\n"
            "Thả :check: vào tin này hoặc gõ `xong` trong chủ đề khi hoàn thành."
        ),
        "unassigned": "Chưa giao",
        "start": "Bắt đầu: {value}\n",
        "due": "Hạn: {value}\n",
        "repeats": "Lặp lại: {value}\n",
        "daily": "Hằng ngày",
        "weekly": "Hằng tuần",
        "monthly": "Hằng tháng",
        "created": "Đã tạo việc {link} cho {assignee}.",
        "assigned_to_you": "{creator} giao cho bạn việc {link}.\n{dates}",
        "assign_in_channel": (
            "Hãy giao việc trong một nhóm có Trợ lý, để mọi người trong nhóm cùng theo dõi."
        ),
        "user_not_found": "Không tìm thấy người dùng `{name}`.",
        "user_ambiguous": (
            "Có nhiều người tên `{name}`. Hãy chọn đúng người trong gợi ý khi gõ `@`."
        ),
        "user_deactivated": "{name} đã bị vô hiệu hóa, không thể nhận việc.",
        "assignee_cannot_view": (
            "{name} không xem được nhóm này nên không thể nhận việc ở đây. "
            "Hãy thêm {name} vào nhóm trước."
        ),
        "topics_disabled": (
            "Đã tạo việc #{number}, nhưng nhóm này đang tắt chủ đề nên Trợ lý chưa đăng "
            "được thẻ việc. Quản trị viên hãy bật chủ đề cho nhóm, hoặc cho Trợ lý quyền "
            "đổi chế độ chủ đề (xem docs/nosa/org-setup.md)."
        ),
        "my_tasks_header": "**Việc của bạn** ({total} việc đang mở, trang {page}/{pages})",
        "my_tasks_empty": "Bạn không có việc nào đang mở.",
        "my_tasks_more": "Gõ `việc của tôi {next}` để xem trang sau.",
        "my_tasks_due": "hạn {value}",
        "my_tasks_overdue": "**quá hạn** {value}",
        "completed": ":check: {user} đã hoàn thành việc này.",
        "reopened": "↩️ {user} đã mở lại việc này.",
        "moved": "➡️ {user} đã chuyển việc này sang cột **{column}**.",
        "not_member": (
            "Lưu ý: {bot} chưa ở trong nhóm này nên chưa đọc được tin `xong` trong chủ đề "
            "việc. Hãy thêm {bot} vào nhóm (Cài đặt nhóm → Thành viên). Trong lúc chờ, "
            "bấm Hoàn thành trong [ứng dụng Việc](/viec/)."
        ),
        "help": (
            "Mình là **{bot}**, hiện hiểu các lệnh sau:\n"
            "- **Giao việc** trong một nhóm: `@{bot} giao @người <nội dung> "
            "[từ <thời điểm>] [hạn <thời điểm>] [!khẩn|!cao]`\n"
            "  Ví dụ: `@{bot} giao @Lan gửi báo giá cho khách hạn mai 17h !cao`\n"
            "- **Xem việc của mình**: nhắn riêng cho {bot} `việc của tôi`\n"
            "- **Hoàn thành việc**: gõ `xong` trong chủ đề của việc, hoặc thả :check: "
            "vào thẻ việc\n"
            "- **Xem hướng dẫn này**: `trợ giúp`\n\n"
            "Xem bảng, sửa việc và bình luận ở [ứng dụng Việc](/viec/)."
        ),
        "not_understood": (
            "Mình chưa hiểu tin này. Hãy nói rõ việc nào (`#mã việc`) và cần làm gì, "
            "hoặc gõ `trợ giúp` để xem các lệnh."
        ),
        "not_understood_ai_off": (
            "Mình chưa hiểu tin này: mình chỉ hiểu các lệnh, chưa hiểu câu nói tự do. "
            "Gõ `trợ giúp` để xem các lệnh.\n"
            "*Hiểu câu nói tự do cần bật AI ở [Cài đặt AI](/viec/#/settings/ai).*"
        ),
        "free_text_confirm": (
            "Mình hiểu là:\n{actions}\n\nTrả lời `đồng ý` để làm, hoặc `hủy` để bỏ."
        ),
        "free_text_done": "Kết quả:\n{actions}",
        "free_text_cancelled": "Đã hủy, mình không đổi gì.",
        "free_text_still_waiting": (
            "Mình chưa hiểu tin này. Mình vẫn đang chờ bạn xác nhận:\n{actions}\n\n"
            "Trả lời `đồng ý` để làm, hoặc `hủy` để bỏ."
        ),
        "free_text_complete": "Hoàn thành **{task}**",
        "free_text_reopen": "Mở lại **{task}**",
        "free_text_set_due": "Đổi hạn **{task}**: {old} → **{new}**",
        "free_text_set_start": "Đổi ngày bắt đầu **{task}**: {old} → **{new}**",
        "free_text_assign": "Giao **{task}** cho **{user}**",
        "free_text_unassign": "Bỏ người phụ trách **{task}**",
        "free_text_priority": "Đổi ưu tiên **{task}** thành **{priority}**",
        "free_text_rename": "Đổi tên **{task}** thành **{title}**",
        "free_text_recurrence": "Đặt lặp lại **{task}**: **{value}**",
        "free_text_no_recurrence": "Không lặp lại",
        "free_text_move": "Chuyển **{task}** sang cột **{column}**",
        "free_text_create": "Tạo việc **{title}** cho **{user}** · {priority}{dates}",
        "free_text_no_date": "không có",
        "free_text_no_task": "Không tìm thấy việc #{number}, hoặc bạn không xem được việc này.",
        "free_text_no_person": "Mình không chắc bạn nói tới ai. Hãy @nhắc đúng người.",
        "free_text_no_column": "Bảng việc này không có cột `{column}`.",
        "free_text_failed": "không làm được",
        "free_text_failed_missing": "không còn tìm thấy việc",
        "free_text_failed_conflict": "việc vừa được người khác sửa, hãy nhắn lại",
        "free_text_failed_read_only": "nhóm đã được lưu trữ",
        "free_text_failed_permission": (
            "chỉ người phụ trách, người giao hoặc điều hành viên được làm"
        ),
        "read_only": "Nhóm này đã được lưu trữ nên việc #{number} chỉ xem được, không đổi được.",
        "digest_header": "**Cập nhật các việc của bạn**",
        "digest_assigned": "{actors} giao việc cho {user}",
        "digest_unassigned": "{actors} bỏ người phụ trách",
        "digest_moved": "{actors} chuyển sang cột **{column}**",
        "digest_completed": "{actors} đã hoàn thành",
        "digest_reopened": "{actors} đã mở lại, việc ở cột **{column}**",
        "digest_due": "{actors} đổi hạn: {old} → {new}",
        "digest_no_date": "không có hạn",
        "digest_comments": "{count} bình luận mới của {actors}",
        "digest_footer": ("Chọn mức nhận thông báo ở [ứng dụng Việc](/viec/) → **Thông báo**."),
        "reminder_header": "**Nhắc việc**",
        "reminder_start": "bắt đầu hôm nay, lúc {when}",
        "reminder_due_soon": "đến hạn lúc {when}",
        "reminder_overdue": "**đã quá hạn** từ {when}",
        "reminder_assignee": "người phụ trách: {user}",
        "reminder_footer": (
            "Gõ `xong` trong chủ đề của việc khi hoàn thành, hoặc đổi hạn ở "
            "[ứng dụng Việc](/viec/)."
        ),
        "summary_topic": "Tóm tắt hằng ngày",
        "summary_header": "📋 **Tóm tắt ngày {day}**",
        "summary_overdue": "🔴 **Quá hạn** ({count})",
        "summary_next_day": "📌 **Hôm nay cần làm** ({count})",
        "summary_created": "🆕 **Việc mới giao** ({count})",
        "summary_chat": "💬 **Cập nhật từ nhóm** *(lọc từ {count} tin)*",
        "summary_done": "✅ Đã xong ({count})",
        "summary_no_highlights": "Không có trao đổi cần chú ý.",
        "summary_ai_off": ("*Lọc trao đổi cần bật AI ở [Cài đặt AI](/viec/#/settings/ai).*"),
        "summary_ai_failed": "*AI không trả lời được nên hôm nay chưa lọc được trao đổi.*",
        "summary_report": "📣 Báo cáo",
        "summary_request": "❓ Cần quyết định",
        "summary_risk": "⚠️ Vướng mắc",
        "summary_unassigned": "chưa giao",
        "summary_late": "⏰ trễ {days} ngày",
        "summary_due": "⏰ hạn {value}",
        "summary_no_due": "⏰ chưa có hạn",
        "summary_starts": "▶️ bắt đầu {value}",
        "summary_count_overdue": "{count} việc quá hạn cần xử lý ngay",
        "summary_count_next_day": "{count} việc cần làm hôm nay",
        "summary_count_created": "{count} việc mới",
        "summary_count_done": "{count} việc xong",
        "summary_ai_system": (
            "Bạn lọc trao đổi hôm qua của một nhóm chat công việc cho bản tin sáng. "
            "Chỉ trả lời JSON, không thêm chữ nào khác: "
            '{{"headline": "...", "highlights": [{{"type": "report" | "request" | "risk", '
            '"text": "...", "message_id": N}}]}}\n'
            "- headline: tối đa 2 câu tiếng Việt cho biết tình hình chung, đọc trong 5 giây; "
            "nêu việc quá hạn và rủi ro trước; dùng đúng các con số được cho, bỏ qua số 0.\n"
            "- highlights: tối đa 5 tin đáng chú ý, mỗi mục tối đa 20 từ tiếng Việt, "
            "nêu tên người. report: báo cáo kết quả; request: yêu cầu hoặc quyết định; "
            "risk: rủi ro hoặc vướng mắc. message_id là số trong ngoặc vuông của tin đó.\n"
            "- Bỏ qua tin xã giao và tin không cần ai làm gì. Không có tin nào đáng chú ý "
            "thì để highlights rỗng.\n"
            "- Chỉ dùng thông tin có trong tin nhắn, không suy đoán."
        ),
        "urgent": "Khẩn",
        "high": "Cao",
        "medium": "Trung bình",
        "low": "Thấp",
    },
    "en": {
        "card": (
            "**{topic}**\n"
            "Assignee: {assignee}\n"
            "Assigned by: {creator}\n"
            "{dates}"
            "Priority: {priority}\n\n"
            "React with :check: to this message or type `xong` in this topic when done."
        ),
        "start": "Starts: {value}\n",
        "due": "Due: {value}\n",
        "repeats": "Repeats: {value}\n",
        "daily": "Daily",
        "weekly": "Weekly",
        "monthly": "Monthly",
        "created": "Created task {link} for {assignee}.",
        "unassigned": "Unassigned",
        "assigned_to_you": "{creator} assigned you {link}.\n{dates}",
        "assign_in_channel": (
            "Please assign tasks in a channel that Trợ lý is in, so everyone there can follow."
        ),
        "user_not_found": "I can't find a user called `{name}`.",
        "user_ambiguous": (
            "Several people are called `{name}`. Pick the right one from the `@` suggestions."
        ),
        "user_deactivated": "{name} is deactivated and can't receive tasks.",
        "assignee_cannot_view": (
            "{name} can't see this channel, so they can't get tasks here. "
            "Add {name} to the channel first."
        ),
        "topics_disabled": (
            "Created task #{number}, but this channel doesn't allow topics, so I couldn't "
            "post the task card. An administrator can enable topics for the channel or let "
            "Trợ lý change the topics setting (see docs/nosa/org-setup.md)."
        ),
        "my_tasks_header": "**Your tasks** ({total} open, page {page}/{pages})",
        "my_tasks_empty": "You have no open tasks.",
        "my_tasks_more": "Type `việc của tôi {next}` for the next page.",
        "my_tasks_due": "due {value}",
        "my_tasks_overdue": "**overdue** {value}",
        "completed": ":check: {user} completed this task.",
        "reopened": "↩️ {user} reopened this task.",
        "moved": "➡️ {user} moved this task to **{column}**.",
        "not_member": (
            "Note: {bot} isn't in this channel, so it can't read `xong` in task topics. "
            "Add {bot} to the channel (channel settings → Subscribers). Until then, click "
            "Hoàn thành in the [Việc app](/viec/)."
        ),
        "help": (
            "I'm **{bot}**, and I understand these commands:\n"
            "- **Assign a task** in a channel: `@{bot} giao @person <task> "
            "[từ <when>] [hạn <when>] [!khẩn|!cao]`\n"
            "  Example: `@{bot} giao @Lan send the quote hạn mai 17h !cao`\n"
            "- **See your tasks**: send {bot} a direct message saying `việc của tôi`\n"
            "- **Complete a task**: type `xong` in the task's topic, or react with :check: "
            "to the task card\n"
            "- **See this help**: `trợ giúp`\n\n"
            "See boards, edit tasks and comment in the [Việc app](/viec/)."
        ),
        "not_understood": (
            "I didn't understand that. Say which task (`#code`) and what to do, "
            "or type `trợ giúp` to see the commands."
        ),
        "not_understood_ai_off": (
            "I didn't understand that: I only understand commands, not free text. "
            "Type `trợ giúp` to see the commands.\n"
            "*Understanding free text needs AI, turned on in [AI settings](/viec/#/settings/ai).*"
        ),
        "free_text_confirm": (
            "Here is what I understood:\n{actions}\n\nReply `ok` to do it, or `cancel`."
        ),
        "free_text_done": "Result:\n{actions}",
        "free_text_cancelled": "Cancelled; nothing changed.",
        "free_text_still_waiting": (
            "I didn't understand that. I'm still waiting for you to confirm:\n{actions}\n\n"
            "Reply `ok` to do it, or `cancel`."
        ),
        "free_text_complete": "Complete **{task}**",
        "free_text_reopen": "Reopen **{task}**",
        "free_text_set_due": "Change the deadline of **{task}**: {old} → **{new}**",
        "free_text_set_start": "Change the start of **{task}**: {old} → **{new}**",
        "free_text_assign": "Assign **{task}** to **{user}**",
        "free_text_unassign": "Unassign **{task}**",
        "free_text_priority": "Set the priority of **{task}** to **{priority}**",
        "free_text_rename": "Rename **{task}** to **{title}**",
        "free_text_recurrence": "Set **{task}** to repeat: **{value}**",
        "free_text_no_recurrence": "Never",
        "free_text_move": "Move **{task}** to **{column}**",
        "free_text_create": "Create **{title}** for **{user}** · {priority}{dates}",
        "free_text_no_date": "none",
        "free_text_no_task": "I can't find task #{number}, or you can't see it.",
        "free_text_no_person": "I'm not sure who you mean. Please @-mention them.",
        "free_text_no_column": "This board has no column `{column}`.",
        "free_text_failed": "could not be done",
        "free_text_failed_missing": "the task no longer exists",
        "free_text_failed_conflict": "someone just edited the task; please ask again",
        "free_text_failed_read_only": "the channel is archived",
        "free_text_failed_permission": "only the task's assignee, its creator or moderators can",
        "read_only": "This channel is archived, so task #{number} is read-only.",
        "digest_header": "**Updates to your tasks**",
        "digest_assigned": "{actors} assigned it to {user}",
        "digest_unassigned": "{actors} removed the assignee",
        "digest_moved": "{actors} moved it to **{column}**",
        "digest_completed": "{actors} completed it",
        "digest_reopened": "{actors} reopened it, in **{column}**",
        "digest_due": "{actors} changed the deadline: {old} → {new}",
        "digest_no_date": "none",
        "digest_comments": "{count} new comments from {actors}",
        "digest_footer": "Choose which updates you get in the [Việc app](/viec/) → **Thông báo**.",
        "reminder_header": "**Task reminders**",
        "reminder_start": "starts today, at {when}",
        "reminder_due_soon": "is due at {when}",
        "reminder_overdue": "**is overdue** since {when}",
        "reminder_assignee": "assignee: {user}",
        "reminder_footer": (
            "Type `xong` in the task's topic when it is done, or change the deadline in the "
            "[Việc app](/viec/)."
        ),
        "summary_topic": "Daily summary",
        "summary_header": "📋 **Summary of {day}**",
        "summary_overdue": "🔴 **Overdue** ({count})",
        "summary_next_day": "📌 **Due today** ({count})",
        "summary_created": "🆕 **New tasks** ({count})",
        "summary_chat": "💬 **Team updates** *(filtered from {count} messages)*",
        "summary_done": "✅ Done ({count})",
        "summary_no_highlights": "Nothing that needs attention.",
        "summary_ai_off": (
            "*Filtering the conversation needs AI, set up in [AI settings](/viec/#/settings/ai).*"
        ),
        "summary_ai_failed": "*The AI did not answer, so the conversation is not filtered today.*",
        "summary_report": "📣 Report",
        "summary_request": "❓ Decision needed",
        "summary_risk": "⚠️ Blocker",
        "summary_unassigned": "unassigned",
        "summary_late": "⏰ {days} days late",
        "summary_due": "⏰ due {value}",
        "summary_no_due": "⏰ no deadline",
        "summary_starts": "▶️ starts {value}",
        "summary_count_overdue": "{count} overdue to handle now",
        "summary_count_next_day": "{count} due today",
        "summary_count_created": "{count} new",
        "summary_count_done": "{count} done",
        "summary_ai_system": (
            "You filter yesterday's conversation in a work chat channel for a morning "
            "summary. Answer with JSON only, no other text: "
            '{{"headline": "...", "highlights": [{{"type": "report" | "request" | "risk", '
            '"text": "...", "message_id": N}}]}}\n'
            "- headline: at most 2 sentences in English giving the overall picture in 5 "
            "seconds; overdue tasks and risks first; use the numbers given as they are, "
            "leaving out zeros.\n"
            "- highlights: at most 5 messages worth attention, each at most 20 words naming "
            "the person. report: a result; request: a request or decision; risk: a risk or "
            "blocker. message_id is the number in square brackets of that message.\n"
            "- Skip small talk and messages that need nobody to act. If nothing is worth "
            "attention, leave highlights empty.\n"
            "- Use only what the messages say; do not guess."
        ),
        "urgent": "Urgent",
        "high": "High",
        "medium": "Medium",
        "low": "Low",
    },
}


def language_key(language: str) -> str:
    return "en" if language.startswith("en") else "vi"


def text(language: str, key: str, **params: object) -> str:
    return TEXTS[language_key(language)][key].format(**params)


def format_when(value: datetime) -> str:
    """Vietnamese date format, 24-hour clock (E0-T09)."""
    return value.astimezone(TIMEZONE).strftime("%d/%m/%Y %H:%M")


def format_dates(language: str, start_at: datetime | None, due_at: datetime | None) -> str:
    dates = ""
    if start_at is not None:
        dates += text(language, "start", value=format_when(start_at))
    if due_at is not None:
        dates += text(language, "due", value=format_when(due_at))
    return dates


def format_recurrence(language: str, recurrence_rule: str | None) -> str:
    if recurrence_rule is None:
        return ""
    return text(language, "repeats", value=text(language, Recurrence(recurrence_rule).value))


def priority_label(language: str, priority: str) -> str:
    return text(language, TaskPriority(priority).value)
