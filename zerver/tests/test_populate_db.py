from collections import defaultdict
from datetime import timedelta
from math import floor
from unittest.mock import patch

from zerver.lib.generate_test_data import add_uppercase_word_to_topic, generate_topics
from zerver.lib.stream_subscription import get_active_subscriptions_for_stream_ids
from zerver.lib.test_classes import ZulipTestCase
from zerver.models import Message, Stream
from zerver.models.realms import get_realm
from zilencer.management.commands.populate_db import bulk_create_reactions, choose_date_sent


class TestGenerateTopics(ZulipTestCase):
    def test_add_uppercase_word_to_topic(self) -> None:
        with patch("zerver.lib.generate_test_data.random.randrange", return_value=1):
            self.assertEqual(add_uppercase_word_to_topic("hello world topic"), "hello WORLD topic")

    def test_generate_topics_with_all_uppercase(self) -> None:
        topics = generate_topics(10, percent_topic_uppercase=100)
        for topic in topics:
            words = topic.split()
            self.assertTrue(any(word.isupper() for word in words))


class TestBulkCreateReactions(ZulipTestCase):
    def test_percent_reactions(self) -> None:
        messages = [Message(id=i) for i in range(100)]
        message_to_users = {i: [1000 + i] for i in range(10)}

        with (
            patch(
                "zilencer.management.commands.populate_db.random.sample",
                side_effect=lambda population, k: population[:k],
            ),
            patch(
                "zilencer.management.commands.populate_db.get_message_to_users",
                return_value=message_to_users,
            ),
            patch(
                "zilencer.management.commands.populate_db.Reaction.objects.bulk_create"
            ) as mock_bulk_create,
        ):
            bulk_create_reactions(messages, 10)

        reactions = mock_bulk_create.call_args.args[0]
        self.assertEqual({reaction.message_id for reaction in reactions}, set(range(10)))
        self.assertGreaterEqual(len(reactions), 10)
        self.assertLessEqual(len(reactions), 30)


class TestChoosePubDate(ZulipTestCase):
    def test_choose_date_sent_large_tot_messages(self) -> None:
        """
        Test for a bug that was present, where specifying a large amount of messages to generate
        would cause each message to have date_sent set to timezone_now(), instead of the date_sents
        being distributed across the span of several days.
        """
        tot_messages = 1000000
        oldest_message_days = 10
        datetimes_list = [
            choose_date_sent(i, tot_messages, oldest_message_days, 1)
            for i in range(1, tot_messages, tot_messages // 100)
        ]

        # Verify there is a meaningful difference between elements.
        for i in range(1, len(datetimes_list)):
            self.assertTrue(datetimes_list[i] - datetimes_list[i - 1] > timedelta(minutes=5))

        # Verify messages are split across the oldest_message_days
        idx_for_last_message_in_old_message_days = floor(0.8 * len(datetimes_list)) - 1
        # The first chunk should span roughly (oldest_message_days - 2) days.
        expected_span_seconds = (oldest_message_days - 2) * 24 * 60 * 60
        actual_span = datetimes_list[idx_for_last_message_in_old_message_days] - datetimes_list[0]
        # Assert the span is at least, say, 90% of the intended window to account for randomness
        self.assertGreaterEqual(actual_span.total_seconds(), expected_span_seconds * 0.9)


class TestUserTimeZones(ZulipTestCase):
    def test_timezones_assigned_to_users(self) -> None:
        othello = self.example_user("othello")
        self.assertEqual(othello.timezone, "US/Pacific")
        shiva = self.example_user("shiva")
        self.assertEqual(shiva.timezone, "Asia/Kolkata")
        cordelia = self.example_user("cordelia")
        self.assertEqual(cordelia.timezone, "UTC")


class TestSubscribeUsers(ZulipTestCase):
    def test_bulk_create_stream_subscriptions(self) -> None:
        """
        This insures bulk_create_stream_subscriptions() ran successfully when test data is loaded via populate_db.py
        """

        realm = get_realm("zulip")
        streams = Stream.objects.filter(realm=realm)
        active_subscriptions = get_active_subscriptions_for_stream_ids(
            {stream.id for stream in streams}
        ).select_related("recipient")

        # Map stream_id to its No. active subscriptions.
        expected_subscriber_count: dict[int, int] = defaultdict(int)

        for sub in active_subscriptions:
            expected_subscriber_count[sub.recipient.type_id] += 1

        for stream in streams:
            self.assertEqual(
                stream.subscriber_count,
                expected_subscriber_count[stream.id],
                msg=f"""
                stream of ID ({stream.id}) should have a subscriber_count of {expected_subscriber_count[stream.id]}.
                """,
            )
