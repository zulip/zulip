import random
import signal
import threading
import time
from argparse import ArgumentParser
from typing import Any

from django.core.management.base import CommandError
from django.db import transaction
from django.db.models import QuerySet
from django.utils.timezone import now as timezone_now
from typing_extensions import override

from zerver.actions.message_edit import check_update_message
from zerver.actions.message_send import check_send_message
from zerver.actions.reactions import check_add_reaction
from zerver.actions.typing import do_send_stream_typing_notification
from zerver.lib.exceptions import JsonableError
from zerver.lib.management import ZulipBaseCommand
from zerver.lib.streams import access_stream_by_id, access_stream_for_send_message, can_edit_topic
from zerver.lib.topic import (
    maybe_rename_general_chat_to_empty_topic,
    maybe_rename_no_topic_to_empty_topic,
)
from zerver.models import Stream, Subscription, UserProfile

LIVE_TOPIC = "Live conversation testing"
MOVED_TOPIC = "Live conversation moved"


class Command(ZulipBaseCommand):
    help = "Generate live conversations for development testing."

    @override
    def add_arguments(self, parser: ArgumentParser) -> None:
        parser.add_argument(
            "--exclude-user",
            required=True,
            help="Email address of the user to exclude from generated activity.",
        )
        parser.add_argument(
            "--continuous",
            action="store_true",
            help="Continuously generate conversations until stopped.",
        )
        parser.add_argument(
            "--interval",
            type=float,
            default=30.0,
            help="Seconds to wait between generated conversations (default: 30).",
        )

    def get_active_human_users(
        self, realm_id: int, exclude_user: UserProfile
    ) -> QuerySet[UserProfile]:
        return (
            UserProfile.objects.filter(
                realm_id=realm_id,
                is_active=True,
                is_bot=False,
            )
            .exclude(id=exclude_user.id)
            .select_related("realm")
        )

    def get_active_streams(self, realm_id: int, visible_to_user: UserProfile) -> QuerySet[Stream]:
        return (
            Stream.objects.filter(
                realm_id=realm_id,
                deactivated=False,
                recipient__isnull=False,
                recipient__subscription__user_profile=visible_to_user,
                recipient__subscription__active=True,
                recipient__subscription__is_user_active=True,
            )
            .select_related("realm", "recipient")
            .distinct()
        )

    def get_stream_senders(self, stream: Stream, exclude_user: UserProfile) -> list[UserProfile]:
        subscriptions = (
            Subscription.objects.filter(
                recipient=stream.recipient,
                active=True,
                is_user_active=True,
                user_profile__is_active=True,
                user_profile__is_bot=False,
                user_profile__realm=stream.realm,
            )
            .exclude(user_profile=exclude_user)
            .select_related("user_profile")
        )

        return [subscription.user_profile for subscription in subscriptions]

    def can_send_message_in_stream(self, sender: UserProfile, stream: Stream) -> bool:
        try:
            access_stream_for_send_message(
                sender,
                stream,
                forwarder_user_profile=None,
            )
        except JsonableError:
            return False

        return True

    def send_typing_notifications(
        self, sender: UserProfile, stream: Stream, topic_name: str
    ) -> None:
        if not sender.send_stream_typing_notifications:
            return

        accessible_stream, _ = access_stream_by_id(sender, stream.id)

        access_stream_for_send_message(
            sender,
            accessible_stream,
            forwarder_user_profile=None,
        )

        topic_name = maybe_rename_general_chat_to_empty_topic(topic_name)
        topic_name = maybe_rename_no_topic_to_empty_topic(topic_name)

        do_send_stream_typing_notification(sender, "start", accessible_stream, topic_name)

        try:
            time.sleep(2)
        finally:
            do_send_stream_typing_notification(sender, "stop", accessible_stream, topic_name)

    def send_test_message(self, stream: Stream, sender: UserProfile) -> int:
        result = check_send_message(
            sender=sender,
            client=self.get_client(),
            recipient_type_name="stream",
            message_to=[stream.name],
            topic_name=LIVE_TOPIC,
            message_content=(
                f"Hello! This is a live test message from {sender.full_name}. "
                f"Generated at {timezone_now().isoformat()}."
            ),
            realm=stream.realm,
        )

        return result.message_id

    def edit_test_message(self, message_id: int, sender: UserProfile) -> None:
        check_update_message(
            user_profile=sender,
            message_id=message_id,
            content=(
                f"Hello everyone! This message was edited by {sender.full_name} "
                "for Live Mode testing."
            ),
        )

    def move_test_message(self, message_id: int, sender: UserProfile) -> None:
        check_update_message(
            user_profile=sender,
            message_id=message_id,
            stream_id=None,
            topic_name=MOVED_TOPIC,
            propagate_mode="change_one",
            content=None,
        )

    def add_reaction(self, message_id: int, reactor: UserProfile) -> None:
        with transaction.atomic(savepoint=False):
            check_add_reaction(
                user_profile=reactor,
                message_id=message_id,
                emoji_name="smile",
                emoji_code=None,
                reaction_type=None,
            )

    def generate_one_conversation(self, excluded_user: UserProfile) -> None:
        realm = excluded_user.realm

        users = self.get_active_human_users(realm.id, excluded_user)
        streams = self.get_active_streams(realm.id, excluded_user)

        if not users.exists():
            raise CommandError("No other active human users are available in this realm.")

        if not streams.exists():
            raise CommandError("The excluded user is not subscribed to any active streams.")

        eligible_streams: list[tuple[Stream, list[UserProfile], list[UserProfile]]] = []

        for stream in streams.order_by("id"):
            stream_users = self.get_stream_senders(stream, excluded_user)

            topic_edit_senders = [
                user
                for user in stream_users
                if self.can_send_message_in_stream(user, stream)
                and can_edit_topic(user, stream, stream)
            ]

            if topic_edit_senders and len(stream_users) >= 2:
                eligible_streams.append((stream, topic_edit_senders, stream_users))

        if not eligible_streams:
            raise CommandError(
                "No stream has a topic-edit-capable sender and another eligible user."
            )

        selected_stream, senders, stream_users = random.choice(eligible_streams)
        selected_sender = random.choice(senders)

        reactors = [user for user in stream_users if user.id != selected_sender.id]

        selected_reactor = random.choice(reactors)

        self.send_typing_notifications(selected_sender, selected_stream, LIVE_TOPIC)

        message_id = self.send_test_message(selected_stream, selected_sender)
        self.edit_test_message(message_id, selected_sender)
        self.add_reaction(message_id, selected_reactor)
        self.move_test_message(message_id, selected_sender)

        self.stdout.write(f"Realm: {realm.string_id}")
        self.stdout.write(f"Excluded user: {excluded_user.delivery_email}")
        self.stdout.write(f"Message sender: {selected_sender.delivery_email}")
        self.stdout.write(f"Reaction user: {selected_reactor.delivery_email}")
        self.stdout.write(f"Stream: {selected_stream.name}")
        self.stdout.write(f"Message ID: {message_id}")
        self.stdout.write("Live conversation generated successfully.")

    @override
    def handle(self, *args: Any, **options: Any) -> None:
        excluded_user = self.get_user(options["exclude_user"], realm=None)

        if not excluded_user.is_active or excluded_user.is_bot:
            raise CommandError("The excluded user must be an active human user.")

        if excluded_user.realm.deactivated:
            raise CommandError("The excluded user's realm is deactivated.")

        if not excluded_user.realm.allow_message_editing:
            raise CommandError(
                "Message content editing must be enabled in the excluded user's realm."
            )

        interval = options["interval"]

        if interval <= 0:
            raise CommandError("--interval must be greater than zero.")

        continuous = options["continuous"]

        if not continuous:
            self.generate_one_conversation(excluded_user)
            return

        self.stdout.write(
            f"Starting live conversations every {interval} seconds. Press Ctrl+C to stop."
        )

        stop_event = threading.Event()

        def request_stop(signum: int, frame: Any) -> None:
            stop_event.set()

        previous_sigterm_handler = signal.signal(signal.SIGTERM, request_stop)
        previous_sigint_handler = signal.signal(signal.SIGINT, request_stop)

        try:
            while not stop_event.is_set():
                self.generate_one_conversation(excluded_user)
                stop_event.wait(interval)

            self.stdout.write("Live conversation generation stopped.")

        finally:
            signal.signal(signal.SIGTERM, previous_sigterm_handler)
            signal.signal(signal.SIGINT, previous_sigint_handler)
