from collections import defaultdict

from django.db import transaction
from django.http import HttpRequest, HttpResponse

from zerver.lib.attachments import access_attachment_by_id, remove_attachment, user_attachments
from zerver.lib.event_types import AttachmentFieldForAttachmentRemoveEvent, AttachmentRemoveEvent
from zerver.lib.message import event_recipient_ids_for_action_on_messages
from zerver.lib.response import json_success
from zerver.models import Recipient, UserProfile
from zerver.tornado.django_api import send_event_on_commit


def list_by_user(request: HttpRequest, user_profile: UserProfile) -> HttpResponse:
    return json_success(
        request,
        data={
            "attachments": user_attachments(user_profile),
            "upload_space_used": user_profile.realm.currently_used_upload_space_bytes(),
        },
    )


@transaction.atomic(durable=True)
def remove(request: HttpRequest, user_profile: UserProfile, attachment_id: int) -> HttpResponse:
    attachment = access_attachment_by_id(
        user_profile, attachment_id, needs_owner=True, lock_attachment=True
    )
    path_id = attachment.path_id

    # This must run before remove_attachment, which deletes the
    # attachment's links to its messages.
    message_ids_by_recipient: dict[int, list[int]] = defaultdict(list)
    channel_recipient_ids: set[int] = set()
    for message_id, recipient_id, recipient_type in attachment.messages.values_list(
        "id", "recipient_id", "recipient__type"
    ):
        message_ids_by_recipient[recipient_id].append(message_id)
        if recipient_type == Recipient.STREAM:
            channel_recipient_ids.add(recipient_id)

    # Each user only learns about the messages they can access.
    message_ids_by_user: dict[int, list[int]] = defaultdict(list)
    for recipient_id, message_ids in message_ids_by_recipient.items():
        for user_id in event_recipient_ids_for_action_on_messages(
            message_ids, is_channel_message=recipient_id in channel_recipient_ids
        ):
            message_ids_by_user[user_id].extend(message_ids)

    # The owner always gets the event, to update their upload space usage.
    message_ids_by_user.setdefault(user_profile.id, [])

    remove_attachment(user_profile, attachment)

    # Send one event per distinct set of message IDs.
    user_ids_by_message_ids: dict[tuple[int, ...], list[int]] = defaultdict(list)
    for user_id, message_ids in message_ids_by_user.items():
        user_ids_by_message_ids[tuple(sorted(message_ids))].append(user_id)

    upload_space_used = user_profile.realm.currently_used_upload_space_bytes()
    for message_ids_tuple, user_ids in user_ids_by_message_ids.items():
        event = AttachmentRemoveEvent(
            attachment=AttachmentFieldForAttachmentRemoveEvent(
                id=attachment_id,
                path_id=path_id,
                message_ids=list(message_ids_tuple),
            ),
            upload_space_used=upload_space_used,
        )
        send_event_on_commit(user_profile.realm, event, user_ids)

    return json_success(request)
