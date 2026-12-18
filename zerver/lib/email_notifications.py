# See https://zulip.readthedocs.io/en/latest/subsystems/notifications.html

import base64
import itertools
import logging
import os
import re
import urllib.parse
import zoneinfo
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta
from email.headerregistry import Address
from email.utils import format_datetime as email_format_datetime
from typing import Any

import lxml.html
from bs4 import BeautifulSoup
from django.conf import settings
from django.contrib.auth import get_backends
from django.utils.timezone import get_current_timezone_name as timezone_get_current_timezone_name
from django.utils.timezone import now as timezone_now
from django.utils.translation import gettext as _
from django.utils.translation import override as override_language
from lxml.html import builder as e
from markupsafe import Markup

from confirmation.models import one_click_unsubscribe_link
from zerver.lib.avatar import absolute_avatar_url
from zerver.lib.display_recipient import get_display_recipient
from zerver.lib.markdown.fenced_code import FENCE_RE
from zerver.lib.message import bulk_access_messages
from zerver.lib.message_cache import MessageDict
from zerver.lib.notification_data import get_mentioned_user_group
from zerver.lib.queue import queue_event_on_commit
from zerver.lib.send_email import FromAddress, send_future_email
from zerver.lib.soft_deactivation import soft_reactivate_if_personal_notification
from zerver.lib.tex import change_katex_to_raw_latex
from zerver.lib.timestamp import format_datetime_to_string, format_datetime_with_skeleton
from zerver.lib.timezone import canonicalize_timezone
from zerver.lib.topic import get_topic_display_name, get_topic_resolution_and_bare_name
from zerver.lib.url_encoding import (
    direct_message_group_narrow_url,
    message_link_url,
    stream_message_url,
    stream_narrow_url,
    topic_narrow_url,
)
from zerver.models import Message, Realm, Recipient, Stream, UserMessage, UserProfile
from zerver.models.messages import get_context_for_message
from zerver.models.scheduled_jobs import NotificationTriggers
from zerver.models.users import get_user_profile_by_id


@dataclass
class FormattedText:
    plain: str
    html: Markup
    # For messages shown with sender avatars, in digests: a link to the
    # message, and when it was sent.
    url: str | None = None
    time: str | None = None


@dataclass
class SenderPayload:
    sender: str
    content: list[FormattedText]
    avatar_url: str | None = None


@dataclass
class MessageListPayload:
    senders: list[SenderPayload]
    header: FormattedText | None = None


logger = logging.getLogger(__name__)


def relative_to_full_url(fragment: lxml.html.HtmlElement, base_url: str) -> None:
    # We handle narrow URLs separately because of two reasons:
    # 1: 'lxml' seems to be having an issue in dealing with URLs that begin
    # `#` due to which it doesn't add a `/` before joining the base_url to
    # the relative URL.
    # 2: We also need to update the title attribute in the narrow links which
    # is not possible with `make_links_absolute()`.
    for link_info in fragment.iterlinks():
        elem, attrib, link, _pos = link_info
        match = re.match(r"/?#narrow/", link)
        if attrib is not None and match is not None:
            link = re.sub(r"^/?#narrow/", base_url + "/#narrow/", link)
            elem.set(attrib, link)
            # Only manually linked narrow URLs have title attribute set.
            if elem.get("title") is not None:
                elem.set("title", link)

    # Because we were parsed with fragment_fromstring, we are
    # guaranteed there is a top-level <div>, and the original
    # top-level contents are within that.
    if len(fragment) == 1 and fragment[0].get("class") == "message_inline_image":
        # The next block handles most inline images, but for messages
        # where the entire Markdown input was just the URL of an image
        # (i.e. the entire body is a message_inline_image object), the
        # entire message body will be that image element; here, we need a
        # more drastic edit to the content.
        inner = fragment[0]
        a = inner.find("a")
        assert a is not None
        image_link = a.attrib["href"]
        image_title = a.get("title")
        title_attr = {} if image_title is None else {"title": image_title}
        inner.clear()
        inner.tag = "p"
        inner.append(e.A(image_link, href=image_link, target="_blank", **title_attr))
    else:
        # Inline images can't be displayed in the emails as the request
        # from the mail server can't be authenticated because it has no
        # user_profile object linked to it. So we scrub the inline image
        # container.
        inline_image_containers = fragment.find_class("message_inline_image")
        for container in inline_image_containers:
            container.drop_tree()

    # `![alt](url)` markdown produces a bare <img class="inline-image">.
    # These images can't be displayed in the emails as the request
    # from the mail server can't be authenticated.
    # We replace each <img> with a link to the original upload.
    for img in fragment.cssselect("img.inline-image"):
        original_src = img.get("data-original-src")
        assert original_src is not None
        link_text = img.get("alt") or urllib.parse.unquote(os.path.basename(original_src))
        new_a = e.A(link_text, href=original_src, target="_blank")
        new_a.tail = img.tail
        parent = img.getparent()
        assert parent is not None
        parent.replace(img, new_a)

    fragment.make_links_absolute(base_url)


def fix_emojis(fragment: lxml.html.HtmlElement, emojiset: str) -> None:
    def make_emoji_img_elem(emoji_span_elem: lxml.html.HtmlElement) -> lxml.html.HtmlElement:
        # Convert the emoji spans to img tags.
        classes = emoji_span_elem.attrib["class"]
        match = re.search(r"emoji-(?P<emoji_code>\S+)", classes)
        # re.search is capable of returning None,
        # but since the parent function should only be called with a valid css element
        # we assert that it does not.
        assert match is not None
        emoji_code = match.group("emoji_code")
        emoji_name = emoji_span_elem.attrib["title"]
        alt_code = emoji_span_elem.text
        assert alt_code is not None
        # We intentionally do not use staticfiles_storage.url here, so
        # that we don't get any hashed version -- we want a path which
        # may give us content which changes over time, but one which
        # is guaranteed to keep working even if the prod-static
        # directory is cleaned out (or a new server is rotated in
        # which does not have historical content with old hashed
        # filenames).
        image_url = f"{settings.STATIC_URL}generated/emoji/images-{emojiset}-64/{emoji_code}.png"
        img_elem = e.IMG(
            alt=alt_code,
            src=image_url,
            title=emoji_name,
            # We specify dimensions with these attributes, rather than
            # CSS, because Outlook doesn't support these CSS properties.
            height="20",
            width="20",
        )
        img_elem.tail = emoji_span_elem.tail
        return img_elem

    for elem in fragment.cssselect("span.emoji"):
        parent = elem.getparent()
        assert parent is not None
        img_elem = make_emoji_img_elem(elem)
        parent.replace(elem, img_elem)

    for realm_emoji in fragment.cssselect("img.emoji"):
        del realm_emoji.attrib["class"]
        # See above note about Outlook.
        realm_emoji.set("height", "20")
        realm_emoji.set("width", "20")


def fix_spoilers_in_html(fragment: lxml.html.HtmlElement, language: str) -> None:
    with override_language(language):
        spoiler_title: str = _("Open Zulip to see the spoiler content")
    spoilers = fragment.find_class("spoiler-block")
    for spoiler in spoilers:
        header = spoiler.find_class("spoiler-header")[0]
        spoiler_content = spoiler.find_class("spoiler-content")[0]
        header_content = header.find("p")
        if header_content is None:
            # Create a new element to append the spoiler to)
            header_content = e.P()
            header.append(header_content)
        else:
            # Add a space.
            rear = header_content[-1] if len(header_content) else header_content
            rear.tail = (rear.tail or "") + " "
        span_elem = e.SPAN(f"({spoiler_title})", **e.CLASS("spoiler-title"), title=spoiler_title)
        header_content.append(span_elem)
        header.drop_tag()
        spoiler_content.drop_tree()


def fix_spoilers_in_text(content: str, language: str) -> str:
    with override_language(language):
        spoiler_title: str = _("Open Zulip to see the spoiler content")
    lines = content.split("\n")
    output = []
    open_fence = None
    for line in lines:
        m = FENCE_RE.match(line)
        if m:
            fence = m.group("fence")
            lang: str | None = m.group("lang")
            if lang == "spoiler":
                open_fence = fence
                output.append(line)
                output.append(f"({spoiler_title})")
            elif fence == open_fence:
                open_fence = None
                output.append(line)
        elif not open_fence:
            output.append(line)
    return "\n".join(output)


def convert_time_to_local_timezone(fragment: lxml.html.HtmlElement, user: UserProfile) -> None:
    user_tz = user.timezone or timezone_get_current_timezone_name()
    time_elements = fragment.findall(".//time")

    for time_elem in time_elements:
        datetime_str = time_elem.get("datetime")
        if not datetime_str:
            # We expect there to always be a datetime attribute.
            continue  # nocoverage
        try:
            dt_utc = datetime.fromisoformat(datetime_str)
            dt_local = dt_utc.astimezone(zoneinfo.ZoneInfo(canonicalize_timezone(user_tz)))
            formatted_time = format_datetime_to_string(dt_local, user.twenty_four_hour_time)
            time_elem.text = formatted_time
        except Exception as e:
            logger.warning("Failed to convert time element '%s': %s", datetime_str, e)
            continue


def add_quote_prefix_in_text(content: str) -> str:
    """
    We add quote prefix ">" to each line of the message in plain text
    format, such that email clients render the message as quote.
    """
    lines = content.split("\n")
    output = []
    for line in lines:
        quoted_line = f"> {line}"
        output.append(quoted_line)
    return "\n".join(output)


def get_channel_privacy_icon(channel: Stream) -> str:
    """
    Return the relevant icon for given channel.
    """
    # TODO: Implement emoji icons (🔒, 🌍, etc.) here.
    #       Emojis were approved in #design > digest email design; when working
    #       on this, include comments to keep this logic consistent with the
    #       web app and avoid future drift.

    return "#"


def format_message_time(date_sent: datetime, user: UserProfile) -> str:
    # Like message timestamps in the web app: in the recipient's time
    # zone and time format, with the date when it isn't today.
    user_tz = zoneinfo.ZoneInfo(user.timezone or timezone_get_current_timezone_name())
    local_time = date_sent.astimezone(user_tz)
    skeleton = "Hm" if user.twenty_four_hour_time else "hm"
    if local_time.date() != timezone_now().astimezone(user_tz).date():
        skeleton = "MMMd" + skeleton
    return format_datetime_with_skeleton(local_time, skeleton)


def build_message_list(
    user: UserProfile,
    messages: list[Message],
    stream_id_map: dict[int, Stream] | None = None,  # only needs id, name
    with_sender_avatars: bool = False,
) -> MessageListPayload:
    """
    Builds the message list object for the message notification email and
    digest email template. All `messages` share the same recipient (and topic).

    With `with_sender_avatars`, each sender block carries the sender's
    avatar for the template to show beside their name, like the web app's
    message list, instead of prepending "Name: " to their first message.
    """

    def sender_string(message: Message) -> str:
        if message.recipient.type == Recipient.STREAM:
            return message.sender.full_name
        elif message.recipient.type == Recipient.DIRECT_MESSAGE_GROUP:
            display_recipient = get_display_recipient(message.recipient)
            if len(display_recipient) > 2:
                return message.sender.full_name
        return ""

    def fix_plaintext_image_urls(content: str) -> str:
        # Replace image URLs in plaintext content of the form
        #     [image name](image url)
        # with a simple hyperlink.
        return re.sub(r"\[(\S*)\]\((\S*)\)", r"\2", content)

    def prepend_sender_to_message(
        message_plain: str, message_html: Markup, sender: str
    ) -> tuple[str, Markup]:
        message_plain = f"{sender}:\n{message_plain}"
        message_soup = BeautifulSoup(message_html, "html.parser")
        sender_name_soup = BeautifulSoup(
            Markup("<b>{sender}</b>: ").format(sender=sender), "html.parser"
        )
        first_tag = message_soup.find()
        if first_tag and first_tag.name == "div":
            first_tag = first_tag.find()
        if first_tag and first_tag.name == "p":
            first_tag.insert(0, sender_name_soup)
        else:
            message_soup.insert(0, sender_name_soup)
        return message_plain, Markup(BeautifulSoup.decode(message_soup))

    def build_message_payload(message: Message, sender: str | None = None) -> FormattedText:
        plain = message.content
        plain = fix_plaintext_image_urls(plain)
        # There's a small chance of colliding with non-Zulip URLs containing
        # "/user_uploads/", but we don't have much information about the
        # structure of the URL to leverage. We can't use `relative_to_full_url()`
        # function here because it uses a stricter regex which will not work for
        # plain text.
        plain = re.sub(r"/user_uploads/(\S*)", user.realm.url + r"/user_uploads/\1", plain)
        plain = fix_spoilers_in_text(plain, user.default_language)
        plain = add_quote_prefix_in_text(plain)

        assert message.rendered_content is not None
        fragment = lxml.html.fragment_fromstring(message.rendered_content, create_parent=True)
        relative_to_full_url(fragment, user.realm.url)
        fix_emojis(fragment, user.emojiset)
        fix_spoilers_in_html(fragment, user.default_language)
        change_katex_to_raw_latex(fragment)
        convert_time_to_local_timezone(fragment, user)

        html = Markup(lxml.html.tostring(fragment, encoding="unicode"))
        if sender:
            plain, html = prepend_sender_to_message(plain, html, sender)
        if with_sender_avatars:
            assert stream_id_map is not None
            stream = stream_id_map[message.recipient.type_id]
            return FormattedText(
                plain=plain,
                html=html,
                url=stream_message_url(
                    user.realm,
                    dict(
                        id=message.id,
                        stream_id=stream.id,
                        display_recipient=stream.name,
                        topic=message.topic_name(),
                    ),
                ),
                time=format_message_time(message.date_sent, user),
            )
        return FormattedText(plain=plain, html=html)

    def build_sender_payload(message: Message) -> SenderPayload:
        sender = sender_string(message)
        if with_sender_avatars:
            return SenderPayload(
                sender=sender,
                content=[build_message_payload(message)],
                avatar_url=absolute_avatar_url(message.sender, realm_url=user.realm.url),
            )
        return SenderPayload(sender=sender, content=[build_message_payload(message, sender)])

    def digest_block_header(message: Message) -> FormattedText:
        assert message.recipient.type == Recipient.STREAM
        stream_id = message.recipient.type_id
        assert stream_id_map is not None
        assert stream_id in stream_id_map
        stream = stream_id_map[stream_id]
        topic_name = message.topic_name()
        topic_display_name = get_topic_display_name(topic_name, user.default_language)
        narrow_link = topic_narrow_url(
            realm=user.realm,
            stream=stream,
            topic_name=topic_name,
        )
        channel_privacy_icon = get_channel_privacy_icon(stream)
        header = f"{channel_privacy_icon}{stream.name} > {topic_display_name}"
        topic_html: Markup = Markup.escape(topic_display_name)
        if topic_name == "":
            topic_html = Markup("<span class='empty-topic-display'>{topic_html}</span>").format(
                topic_html=topic_html,
            )
        stream_link = stream_narrow_url(user.realm, stream)
        header_html = Markup(
            "<a href='{stream_link}'><span class='hot_convo_privacy_icon'>{channel_privacy_icon}</span>{stream_name}</a> <span class='hot_convo_separator'>&gt;</span> <a href='{narrow_link}'>{topic_html}</a>"
        ).format(
            stream_link=stream_link,
            channel_privacy_icon=channel_privacy_icon,
            stream_name=stream.name,
            narrow_link=narrow_link,
            topic_html=topic_html,
        )
        return FormattedText(plain=header, html=header_html)

    assert len(messages) > 0
    recipients = {(message.recipient_id, message.topic_name().lower()) for message in messages}
    assert len(recipients) == 1, f"Unexpectedly multiple recipients: {recipients!r}"
    messages.sort(key=lambda message: message.date_sent)

    sender_block = [build_sender_payload(messages[0])]
    messages_to_render = MessageListPayload(senders=sender_block)

    if stream_id_map:
        # Needed only for digest emails
        messages_to_render.header = digest_block_header(messages[0])

    for previous_message, message in itertools.pairwise(messages):
        sender = sender_string(message)
        # Same message sender, collapse again using object attributes.
        # Senders shown with avatars are matched by ID, since two
        # users can share a name but not an avatar.
        if sender_block[-1].sender == sender and (
            not with_sender_avatars or previous_message.sender_id == message.sender_id
        ):
            sender_block[-1].content.append(build_message_payload(message))
        else:
            # Start a new sender block
            sender_block.append(build_sender_payload(message))

    return messages_to_render


def message_content_allowed_in_missedmessage_emails(user_profile: UserProfile) -> bool:
    return (
        user_profile.realm.message_content_allowed_in_email_notifications
        and user_profile.message_content_in_email_notifications
    )


def include_realm_name_in_missedmessage_emails_subject(user_profile: UserProfile) -> bool:
    # Determines whether to include the realm name in the subject line
    # of missedmessage email notifications, based on the user's
    # realm_name_in_email_notifications_policy settings and whether the
    # user's delivery_email is associated with other active realms.
    if (
        user_profile.realm_name_in_email_notifications_policy
        == UserProfile.REALM_NAME_IN_EMAIL_NOTIFICATIONS_POLICY_AUTOMATIC
    ):
        return (
            UserProfile.objects.filter(
                delivery_email=user_profile.delivery_email,
                is_active=True,
                is_bot=False,
                realm__deactivated=False,
            )
            .exclude(id=user_profile.id)
            .exists()
        )
    return (
        user_profile.realm_name_in_email_notifications_policy
        == UserProfile.REALM_NAME_IN_EMAIL_NOTIFICATIONS_POLICY_ALWAYS
    )


def prepare_synthetic_root_message_id(
    recipient_type: int,
    recipient_id: int,
    *,
    topic_name: str | None = None,
) -> str:
    """
    To help email clients thread messages from the same conversation together,
    we treat all messages as replies to a synthetic root message. This root
    message's `Message-ID` header is derived from the recipient_id (and topic
    for channel messages), ensuring consistency across all emails in the thread.
    """
    if recipient_type == Recipient.DIRECT_MESSAGE_GROUP:
        id_left = f"{recipient_id}"
    else:
        assert topic_name is not None
        # Base64-encode the topic name b/c as per RFC 5322, <id_left> needs to be a dot-atom-text.
        # dot-atom-text = 1*atext *("." 1*atext)
        # atext = ALPHA / DIGIT / "!" / "#" / "$" / "%" /  "&" / "'" / "*" / "+" / "-" / "/" /
        #         "=" / "?" / "^" / "_" / "`" / "{" / "|" / "}" / "~"
        # ref:
        # - https://datatracker.ietf.org/doc/html/rfc5322#section-3.6.4
        # - https://datatracker.ietf.org/doc/html/rfc5322#section-3.2.3
        topic_name_base64 = base64.b64encode(topic_name.lower().encode("utf-8")).decode("utf-8")
        id_left = f"{recipient_id}.{topic_name_base64}"

    return f"<{id_left}@{settings.EXTERNAL_HOST_WITHOUT_PORT}>"


def do_send_missedmessage_events_reply_in_zulip(
    user_profile: UserProfile, missed_messages: list[dict[str, Any]], message_count: int
) -> None:
    """
    Send a reminder email to a user if she's missed some messages
    by being offline.

    The email will have its reply to address set to a limited used email
    address that will send a Zulip message to the correct recipient. This
    allows the user to respond to missed direct messages, direct message
    groups, and @-mentions directly from the email.

    `user_profile` is the user to send the reminder to
    `missed_messages` is a list of dictionaries to Message objects and other data
                      for a group of messages that share a recipient (and topic)
    """
    from zerver.context_processors import common_context

    recipients = set()
    for missed_message in missed_messages:
        message = missed_message["message"]
        if message.recipient.type == Recipient.DIRECT_MESSAGE_GROUP:
            recipients.add((message.recipient_id, ""))
        else:
            recipients.add((message.recipient_id, message.topic_name().lower()))
    assert len(recipients) == 1, f"Unexpectedly multiple recipients: {recipients!r}"

    # This link is no longer a part of the email, but keeping the code in case
    # we find a clean way to add it back in the future
    unsubscribe_link = one_click_unsubscribe_link(user_profile, "missed_messages")
    context = common_context(user_profile)
    context.update(
        name=user_profile.full_name,
        message_count=message_count,
        unsubscribe_link=unsubscribe_link,
        include_realm_name_in_missedmessage_emails_subject=include_realm_name_in_missedmessage_emails_subject(
            user_profile
        ),
    )

    mentioned_user_group_name = None
    mentioned_user_group_members_count = None
    mentioned_user_group = get_mentioned_user_group(missed_messages, user_profile)
    if mentioned_user_group is not None:
        mentioned_user_group_name = mentioned_user_group.name
        mentioned_user_group_members_count = mentioned_user_group.members_count

    triggers = [message["trigger"] for message in missed_messages]
    unique_triggers = set(triggers)

    personal_mentioned = any(
        message["trigger"] == NotificationTriggers.MENTION
        and message["mentioned_user_group_id"] is None
        for message in missed_messages
    )

    mention = (
        NotificationTriggers.MENTION in unique_triggers
        or NotificationTriggers.TOPIC_WILDCARD_MENTION in unique_triggers
        or NotificationTriggers.STREAM_WILDCARD_MENTION in unique_triggers
        or NotificationTriggers.TOPIC_WILDCARD_MENTION_IN_FOLLOWED_TOPIC in unique_triggers
        or NotificationTriggers.STREAM_WILDCARD_MENTION_IN_FOLLOWED_TOPIC in unique_triggers
    )

    context.update(
        mention=mention,
        personal_mentioned=personal_mentioned,
        topic_wildcard_mentioned=NotificationTriggers.TOPIC_WILDCARD_MENTION in unique_triggers,
        stream_wildcard_mentioned=NotificationTriggers.STREAM_WILDCARD_MENTION in unique_triggers,
        stream_email_notify=NotificationTriggers.STREAM_EMAIL in unique_triggers,
        followed_topic_email_notify=NotificationTriggers.FOLLOWED_TOPIC_EMAIL in unique_triggers,
        topic_wildcard_mentioned_in_followed_topic=NotificationTriggers.TOPIC_WILDCARD_MENTION_IN_FOLLOWED_TOPIC
        in unique_triggers,
        stream_wildcard_mentioned_in_followed_topic=NotificationTriggers.STREAM_WILDCARD_MENTION_IN_FOLLOWED_TOPIC
        in unique_triggers,
        mentioned_user_group_name=mentioned_user_group_name,
    )

    # If this setting (email mirroring integration) is enabled, only then
    # can users reply to email to send message to Zulip. Thus, one must
    # ensure to display warning in the template.
    if settings.EMAIL_GATEWAY_PATTERN:
        context.update(
            reply_to_zulip=True,
        )
    else:
        context.update(
            reply_to_zulip=False,
        )

    from zerver.lib.email_mirror import create_missed_message_address

    reply_to_address = create_missed_message_address(user_profile, missed_messages[0]["message"])
    if reply_to_address == FromAddress.NOREPLY:
        reply_to_name = ""
    else:
        reply_to_name = "Zulip"

    senders = list({m["message"].sender for m in missed_messages})
    message = missed_messages[0]["message"]
    if message.recipient.type == Recipient.DIRECT_MESSAGE_GROUP:
        display_recipient = get_display_recipient(message.recipient)
        narrow_url = direct_message_group_narrow_url(
            user=user_profile,
            display_recipient=display_recipient,
        )
        context.update(narrow_url=narrow_url)
        other_recipients = [r["full_name"] for r in display_recipient if r["id"] != user_profile.id]
        if len(other_recipients) <= 1:
            context.update(group_pm=False, private_message=True)
        elif len(other_recipients) == 2:
            group_display_name = " and ".join(other_recipients)
            context.update(group_pm=True, direct_message_group_display_name=group_display_name)
        elif len(other_recipients) == 3:
            group_display_name = (
                f"{other_recipients[0]}, {other_recipients[1]}, and {other_recipients[2]}"
            )
            context.update(group_pm=True, direct_message_group_display_name=group_display_name)
        else:
            group_display_name = "{}, and {} others".format(
                ", ".join(other_recipients[:2]), len(other_recipients) - 2
            )
            context.update(group_pm=True, direct_message_group_display_name=group_display_name)
        synthetic_root_message_id = prepare_synthetic_root_message_id(
            Recipient.DIRECT_MESSAGE_GROUP, message.recipient_id
        )
    elif (
        context["mention"]
        or context["stream_email_notify"]
        or context["followed_topic_email_notify"]
    ):
        # Keep only the senders who actually mentioned the user
        if context["mention"]:
            senders = list(
                {
                    m["message"].sender
                    for m in missed_messages
                    if m["trigger"]
                    in [
                        NotificationTriggers.MENTION,
                        NotificationTriggers.TOPIC_WILDCARD_MENTION,
                        NotificationTriggers.STREAM_WILDCARD_MENTION,
                        NotificationTriggers.TOPIC_WILDCARD_MENTION_IN_FOLLOWED_TOPIC,
                        NotificationTriggers.STREAM_WILDCARD_MENTION_IN_FOLLOWED_TOPIC,
                    ]
                }
            )
        assert message.recipient.type == Recipient.STREAM
        stream = Stream.objects.only("id", "name").get(id=message.recipient.type_id)
        narrow_url = message_link_url(
            user_profile.realm, MessageDict.wide_dict(message), conversation_link=not mention
        )
        context.update(narrow_url=narrow_url)
        topic_resolved, bare_topic_name = get_topic_resolution_and_bare_name(message.topic_name())
        display_topic_name = get_topic_display_name(bare_topic_name, user_profile.default_language)
        context.update(
            channel_name=stream.name,
            topic_name=display_topic_name,
            topic_resolved=topic_resolved,
        )
        synthetic_root_message_id = prepare_synthetic_root_message_id(
            Recipient.STREAM, message.recipient_id, topic_name=display_topic_name
        )
    else:
        raise AssertionError("Invalid messages!")

    # If message content is disabled, then flush all information we pass to email.
    if not message_content_allowed_in_missedmessage_emails(user_profile):
        realm = user_profile.realm
        context.update(
            reply_to_zulip=False,
            messages=[],
            sender_str="",
            realm_str=realm.name,
            direct_message_group_display_name="",
            show_message_content=False,
            message_content_disabled_by_user=not user_profile.message_content_in_email_notifications,
            message_content_disabled_by_realm=not realm.message_content_allowed_in_email_notifications,
        )
    else:
        context.update(
            messages=build_message_list(
                user=user_profile,
                messages=[m["message"] for m in missed_messages],
            ),
            sender_str=", ".join(sender.full_name for sender in senders),
            realm_str=user_profile.realm.name,
            show_message_content=True,
        )

    # Soft reactivate the long_term_idle user personally mentioned
    soft_reactivate_if_personal_notification(
        user_profile, unique_triggers, mentioned_user_group_members_count
    )

    with override_language(user_profile.default_language):
        from_name: str = _("{service_name} notifications").format(
            service_name=settings.INSTALLATION_NAME
        )
    from_address = FromAddress.NOREPLY

    user_tz = user_profile.timezone or settings.TIME_ZONE
    local_time = timezone_now().astimezone(zoneinfo.ZoneInfo(canonicalize_timezone(user_tz)))
    email_dict = {
        "template_prefix": "zerver/emails/missed_message",
        "to_user_ids": [user_profile.id],
        "from_name": from_name,
        "from_address": from_address,
        "reply_to_email": str(Address(display_name=reply_to_name, addr_spec=reply_to_address)),
        "context": context,
        "date": email_format_datetime(local_time),
        "in_reply_to": synthetic_root_message_id,
        "references": synthetic_root_message_id,
    }
    queue_event_on_commit("email_senders", email_dict)

    user_profile.last_reminder = timezone_now()
    user_profile.save(update_fields=["last_reminder"])


@dataclass
class MissedMessageData:
    trigger: str
    mentioned_user_group_id: int | None = None


def handle_missedmessage_emails(
    user_profile_id: int, message_ids: dict[int, MissedMessageData]
) -> None:
    user_profile = get_user_profile_by_id(user_profile_id)
    # Bots don't have real email addresses, and should have been
    # filtered previously.
    assert not user_profile.is_bot

    if not user_profile.enable_offline_email_notifications:
        # BUG: Investigate why it's possible to get here.
        return  # nocoverage

    if user_profile.is_imported_stub:
        # We avoid queuing these emails for imported users who haven't
        # logged in yet, and this stops any that were queued anyway.
        return

    if user_profile.delivery_email == "":
        # The assertions here are to help document the only circumstance under which
        # this condition should be possible.
        assert (
            user_profile.realm.demo_organization_scheduled_deletion_date is not None
            and user_profile.is_realm_owner
        )
        # Because demo organizations are created without setting an email, we can't
        # send any missed message emails until they add an email to their account,
        # e.g., they receive a direct message from the Welcome or Notification bot.
        return

    # Note: This query structure automatically filters out any
    # messages that were permanently deleted, since those would now be
    # in the ArchivedMessage table, not the Message table.
    messages = Message.objects.filter(
        # Uses index: zerver_message_pkey
        usermessage__user_profile_id=user_profile,
        id__in=message_ids,
        usermessage__flags=~UserMessage.flags.read,
        # Cancel missed-message emails for deleted messages
    ).exclude(content="(deleted)")

    if not messages:
        return

    # We bucket messages by tuples that identify similar messages.
    # For streams it's recipient_id and topic.
    # For direct messages it's recipient id and sender.
    messages_by_bucket: dict[tuple[int, int | str], list[Message]] = defaultdict(list)
    for msg in messages:
        messages_by_bucket[(msg.recipient_id, msg.topic_name().lower())].append(msg)

    message_count_by_bucket = {
        bucket_tup: len(msgs) for bucket_tup, msgs in messages_by_bucket.items()
    }

    for msg_list in messages_by_bucket.values():
        msg = min(msg_list, key=lambda msg: msg.date_sent)
        if msg.is_channel_message and UserMessage.has_any_mentions(user_profile_id, msg.id):
            context_messages = get_context_for_message(msg)
            filtered_context_messages = bulk_access_messages(
                user_profile, context_messages, is_modifying_message=False
            )
            msg_list.extend(filtered_context_messages)

    # Sort emails by least recently-active discussion.
    bucket_tups: list[tuple[tuple[int, int | str], int]] = []
    for bucket_tup, msg_list in messages_by_bucket.items():
        max_message_id = max(msg_list, key=lambda msg: msg.id).id
        bucket_tups.append((bucket_tup, max_message_id))

    bucket_tups = sorted(bucket_tups, key=lambda x: x[1])

    # Send an email per bucket.
    for bucket_tup, ignored_max_id in bucket_tups:
        unique_messages = {}
        for m in messages_by_bucket[bucket_tup]:
            message_info = message_ids.get(m.id)
            unique_messages[m.id] = dict(
                message=m,
                trigger=message_info.trigger if message_info else None,
                mentioned_user_group_id=(
                    message_info.mentioned_user_group_id if message_info is not None else None
                ),
            )
        do_send_missedmessage_events_reply_in_zulip(
            user_profile,
            list(unique_messages.values()),
            message_count_by_bucket[bucket_tup],
        )


def get_onboarding_email_schedule(
    user: UserProfile, demo_organization_creator: bool = False
) -> dict[str, timedelta]:
    onboarding_emails = {
        # The delay should be 1 hour before the below specified number of days
        # as our goal is to maximize the chance that this email is near the top
        # of the user's inbox when the user sits down to deal with their inbox,
        # or comes in while they are dealing with their inbox.
        "onboarding_zulip_topics": timedelta(days=2, hours=-1),
        "onboarding_zulip_guide": timedelta(days=4, hours=-1),
        "onboarding_team_to_zulip": timedelta(days=6, hours=-1),
    }

    user_tz = user.timezone
    if user_tz == "":
        user_tz = "UTC"

    # Because demo organizations are created without setting an email for the
    # owner's account, we schedule these emails when/if they add an email to
    # their account.
    if demo_organization_creator:
        start_date = timezone_now()
    else:
        start_date = user.date_joined

    day_of_week_user_registered = start_date.astimezone(
        zoneinfo.ZoneInfo(canonicalize_timezone(user_tz))
    ).isoweekday()

    # General rules for scheduling welcome emails flow:
    # -Do not send emails on Saturday or Sunday
    # -Have at least one weekday between each (potential) email

    # User registered on Monday
    if day_of_week_user_registered == 1:
        # Send onboarding_team_to_zulip on Tuesday
        onboarding_emails["onboarding_team_to_zulip"] = timedelta(days=8, hours=-1)

    # User registered on Tuesday
    if day_of_week_user_registered == 2:
        # Send onboarding_zulip_guide on Monday
        onboarding_emails["onboarding_zulip_guide"] = timedelta(days=6, hours=-1)
        # Send onboarding_team_to_zulip on Wednesday
        onboarding_emails["onboarding_team_to_zulip"] = timedelta(days=8, hours=-1)

    # User registered on Wednesday
    if day_of_week_user_registered == 3:
        # Send onboarding_zulip_guide on Tuesday
        onboarding_emails["onboarding_zulip_guide"] = timedelta(days=6, hours=-1)
        # Send onboarding_team_to_zulip on Thursday
        onboarding_emails["onboarding_team_to_zulip"] = timedelta(days=8, hours=-1)

    # User registered on Thursday
    if day_of_week_user_registered == 4:
        # Send onboarding_zulip_topics on Monday
        onboarding_emails["onboarding_zulip_topics"] = timedelta(days=4, hours=-1)
        # Send onboarding_zulip_guide on Wednesday
        onboarding_emails["onboarding_zulip_guide"] = timedelta(days=6, hours=-1)
        # Send onboarding_team_to_zulip on Friday
        onboarding_emails["onboarding_team_to_zulip"] = timedelta(days=8, hours=-1)

    # User registered on Friday
    if day_of_week_user_registered == 5:
        # Send onboarding_zulip_topics on Tuesday
        onboarding_emails["onboarding_zulip_topics"] = timedelta(days=4, hours=-1)
        # Send onboarding_zulip_guide on Thursday
        onboarding_emails["onboarding_zulip_guide"] = timedelta(days=6, hours=-1)
        # Send onboarding_team_to_zulip on Monday
        onboarding_emails["onboarding_team_to_zulip"] = timedelta(days=10, hours=-1)

    # User registered on Saturday; no adjustments needed

    # User registered on Sunday
    if day_of_week_user_registered == 7:
        # Send onboarding_team_to_zulip on Monday
        onboarding_emails["onboarding_team_to_zulip"] = timedelta(days=8, hours=-1)

    return onboarding_emails


def get_org_type_zulip_guide(realm: Realm) -> tuple[Any, str]:
    for realm_type, realm_type_details in Realm.ORG_TYPES.items():
        if realm_type_details["id"] == realm.org_type:
            organization_type_in_template = realm_type

            # There are two education organization types that receive the same email
            # content, so we simplify to one shared template context value here.
            if organization_type_in_template == "education_nonprofit":
                organization_type_in_template = "education"

            return (realm_type_details["onboarding_zulip_guide_url"], organization_type_in_template)

    # Log problem, and return values that will not send onboarding_zulip_guide email.
    logging.error("Unknown organization type '%s'", realm.org_type)
    return (None, "")


def welcome_sender_information() -> tuple[str | None, str]:
    if settings.WELCOME_EMAIL_SENDER is not None:
        from_name = settings.WELCOME_EMAIL_SENDER["name"]
        from_address = settings.WELCOME_EMAIL_SENDER["email"]
    else:
        from_name = None
        from_address = FromAddress.support_placeholder

    return (from_name, from_address)


def send_account_registered_email(user: UserProfile, realm_creation: bool = False) -> None:
    # Imported here to avoid import cycles.
    from zerver.context_processors import common_context

    if user.delivery_email == "":
        # Do not attempt to enqueue welcome emails for users without an email address.
        # The assertions here are to help document the only circumstance under which
        # this condition should be possible.
        assert user.realm.demo_organization_scheduled_deletion_date is not None and realm_creation
        return

    from_name, from_address = welcome_sender_information()
    realm_url = user.realm.url

    account_registered_context = common_context(user)
    account_registered_context.update(
        realm_creation=realm_creation,
        email=user.delivery_email,
        is_realm_admin=user.is_realm_admin,
    )

    account_registered_context["getting_organization_started_link"] = (
        realm_url + "/help/moving-to-zulip"
    )

    account_registered_context["getting_user_started_link"] = (
        realm_url + "/help/getting-started-with-zulip"
    )

    # Imported here to avoid import cycles.
    from zproject.backends import ZulipLDAPAuthBackend, email_belongs_to_ldap

    if email_belongs_to_ldap(user.realm, user.delivery_email):
        account_registered_context["ldap"] = True
        for backend in get_backends():
            # If the user is doing authentication via LDAP, Note that
            # we exclude ZulipLDAPUserPopulator here, since that
            # isn't used for authentication.
            if isinstance(backend, ZulipLDAPAuthBackend):
                account_registered_context["ldap_username"] = backend.django_to_ldap_username(
                    user.delivery_email
                )
                break

    send_future_email(
        "zerver/emails/account_registered",
        user.realm,
        to_user_ids=[user.id],
        from_name=from_name,
        from_address=from_address,
        context=account_registered_context,
    )


def enqueue_welcome_emails(
    user: UserProfile, realm_creation: bool = False, demo_organization_creator: bool = False
) -> None:
    # Imported here to avoid import cycles.
    from zerver.context_processors import common_context

    if user.delivery_email == "":
        # Do not attempt to enqueue welcome emails for users without an email address.
        # The assertions here are to help document the only circumstance under which
        # this condition should be possible.
        assert user.realm.demo_organization_scheduled_deletion_date is not None and realm_creation
        return

    from_name, from_address = welcome_sender_information()
    other_account_count = (
        UserProfile.objects.filter(delivery_email__iexact=user.delivery_email)
        .exclude(id=user.id)
        .count()
    )
    unsubscribe_link = one_click_unsubscribe_link(user, "welcome")
    realm_url = user.realm.url

    # Any emails scheduled below should be added to the logic in get_onboarding_email_schedule
    # to determine how long to delay sending the email based on when the user signed up.
    onboarding_email_schedule = get_onboarding_email_schedule(user, demo_organization_creator)

    if other_account_count == 0:
        onboarding_zulip_topics_context = common_context(user)

        onboarding_zulip_topics_context.update(
            unsubscribe_link=unsubscribe_link,
            move_messages_link=realm_url + "/help/move-content-to-another-topic",
            rename_topics_link=realm_url + "/help/rename-a-topic",
            move_channels_link=realm_url + "/help/move-content-to-another-channel",
        )

        send_future_email(
            "zerver/emails/onboarding_zulip_topics",
            user.realm,
            to_user_ids=[user.id],
            from_name=from_name,
            from_address=from_address,
            context=onboarding_zulip_topics_context,
            delay=onboarding_email_schedule["onboarding_zulip_topics"],
        )

    # We only send the onboarding_zulip_guide email for a subset of Realm.ORG_TYPES
    onboarding_zulip_guide_url, organization_type_reference = get_org_type_zulip_guide(user.realm)

    # Only send follow_zulip_guide to "/for/communities/" guide if user is realm admin.
    # TODO: Remove this condition and related tests when guide is updated;
    # see https://github.com/zulip/zulip/issues/24822.
    if (
        onboarding_zulip_guide_url == Realm.ORG_TYPES["community"]["onboarding_zulip_guide_url"]
        and not user.is_realm_admin
    ):
        onboarding_zulip_guide_url = None

    if onboarding_zulip_guide_url is not None:
        onboarding_zulip_guide_context = common_context(user)
        onboarding_zulip_guide_context.update(
            # We use the same unsubscribe link in both onboarding_zulip_topics
            # and onboarding_zulip_guide as these links do not expire.
            unsubscribe_link=unsubscribe_link,
            organization_type=organization_type_reference,
            zulip_guide_link=onboarding_zulip_guide_url,
        )

        send_future_email(
            "zerver/emails/onboarding_zulip_guide",
            user.realm,
            to_user_ids=[user.id],
            from_name=from_name,
            from_address=from_address,
            context=onboarding_zulip_guide_context,
            delay=onboarding_email_schedule["onboarding_zulip_guide"],
        )

    # We only send the onboarding_team_to_zulip email to user who created the organization.
    if realm_creation or demo_organization_creator:
        onboarding_team_to_zulip_context = common_context(user)
        onboarding_team_to_zulip_context.update(
            unsubscribe_link=unsubscribe_link,
            get_organization_started=realm_url + "/help/moving-to-zulip",
            invite_users=realm_url + "/help/invite-users-to-join",
            trying_out_zulip=realm_url + "/help/trying-out-zulip",
            why_zulip="https://zulip.com/why-zulip/",
        )

        send_future_email(
            "zerver/emails/onboarding_team_to_zulip",
            user.realm,
            to_user_ids=[user.id],
            from_name=from_name,
            from_address=from_address,
            context=onboarding_team_to_zulip_context,
            delay=onboarding_email_schedule["onboarding_team_to_zulip"],
        )
