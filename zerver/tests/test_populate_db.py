from collections import defaultdict
from datetime import timedelta
from math import floor
from unittest.mock import patch

from zerver.lib.stream_subscription import get_active_subscriptions_for_stream_ids
from zerver.lib.test_classes import ZulipTestCase
from zerver.models import Message, Stream
from zerver.models.realms import get_realm
from zilencer.management.commands.populate_db import (
    DEFAULT_EMOJIS,
    DEVELOPMENT_EMOJI_WEIGHTS,
    bulk_create_reactions,
    choose_date_sent,
    choose_reaction_emojis,
)


class TestChooseReactionEmojis(ZulipTestCase):
    def test_test_suite_uses_default_emojis(self) -> None:
        with patch(
            "zilencer.management.commands.populate_db.random.sample",
            return_value=DEFAULT_EMOJIS[:2],
        ) as mock_sample:
            emojis = choose_reaction_emojis(2, test_suite=True)

        self.assertEqual(emojis, DEFAULT_EMOJIS[:2])
        mock_sample.assert_called_once_with(DEFAULT_EMOJIS, 2)

    def test_development_uses_weighted_selection(self) -> None:
        recorded_weights: list[list[int]] = []

        def choose_first_emoji(
            population: list[tuple[str, str]], weights: list[int], k: int
        ) -> list[tuple[str, str]]:
            recorded_weights.append(weights.copy())
            return [population[0]]

        with patch(
            "zilencer.management.commands.populate_db.random.choices",
            side_effect=choose_first_emoji,
        ):
            emojis = choose_reaction_emojis(2, test_suite=False)

        self.assertEqual(emojis, list(DEVELOPMENT_EMOJI_WEIGHTS)[:2])

        for preferred_emoji in (("+1", "1f44d"), ("heart", "2764")):
            for emoji, weight in DEVELOPMENT_EMOJI_WEIGHTS.items():
                if emoji not in (("+1", "1f44d"), ("heart", "2764")):
                    self.assertGreater(
                        DEVELOPMENT_EMOJI_WEIGHTS[preferred_emoji],
                        weight,
                    )

        self.assertEqual(
            recorded_weights,
            [
                list(DEVELOPMENT_EMOJI_WEIGHTS.values()),
                list(DEVELOPMENT_EMOJI_WEIGHTS.values())[1:],
            ],
        )
        self.assert_length(set(emojis), len(emojis))

    def test_development_reactions_have_at_most_two_users(self) -> None:
        messages = [Message(id=i) for i in range(5)]
        user_ids = [10, 20, 30, 40, 50]

        with (
            patch(
                "zilencer.management.commands.populate_db.get_message_to_users",
                return_value={0: user_ids},
            ),
            patch(
                "zilencer.management.commands.populate_db.random.sample",
                side_effect=lambda population, k: population[:k],
            ),
            patch(
                "zilencer.management.commands.populate_db.random.randrange",
                return_value=2,
            ) as mock_randrange,
            patch(
                "zilencer.management.commands.populate_db.random.choice",
                return_value=1,
            ),
            patch(
                "zilencer.management.commands.populate_db.choose_reaction_emojis",
                return_value=[DEFAULT_EMOJIS[0]],
            ),
            patch(
                "zilencer.management.commands.populate_db.Reaction.objects.bulk_create"
            ) as mock_bulk_create,
        ):
            bulk_create_reactions(messages, test_suite=False)

        mock_randrange.assert_called_once_with(1, 3)

        created_reactions = mock_bulk_create.call_args[0][0]
        reacting_user_ids = {reaction.user_profile_id for reaction in created_reactions}

        self.assertEqual(reacting_user_ids, {10, 20})

    def test_test_suite_reactions_keep_existing_user_limit(self) -> None:
        messages = [Message(id=i) for i in range(5)]
        user_ids = [10, 20, 30, 40, 50, 60, 70, 80]

        with (
            patch(
                "zilencer.management.commands.populate_db.get_message_to_users",
                return_value={0: user_ids},
            ),
            patch(
                "zilencer.management.commands.populate_db.random.sample",
                side_effect=[messages[:1], user_ids[:7]],
            ),
            patch(
                "zilencer.management.commands.populate_db.random.randrange",
                return_value=7,
            ) as mock_randrange,
            patch(
                "zilencer.management.commands.populate_db.random.choice",
                return_value=1,
            ),
            patch(
                "zilencer.management.commands.populate_db.choose_reaction_emojis",
                return_value=[DEFAULT_EMOJIS[0]],
            ),
            patch(
                "zilencer.management.commands.populate_db.Reaction.objects.bulk_create"
            ) as mock_bulk_create,
        ):
            bulk_create_reactions(messages, test_suite=True)

        mock_randrange.assert_called_once_with(1, 8)

        created_reactions = mock_bulk_create.call_args[0][0]
        reacting_user_ids = {reaction.user_profile_id for reaction in created_reactions}

        self.assertEqual(reacting_user_ids, {10, 20, 30, 40, 50, 60, 70})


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
