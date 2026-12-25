import threading
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock, patch

import time_machine
from bmemcached.exceptions import MemcachedException
from django.conf import settings
from django.core.cache import caches
from django.db import transaction
from django.db.models import QuerySet
from typing_extensions import override

from zerver.apps import flush_cache
from zerver.lib import cache as cache_module
from zerver.lib.cache import (
    _CACHE_FILL_SENTINEL,
    _CACHE_TOMBSTONE,
    CACHE_FILL_SENTINEL_TIMEOUT,
    CACHE_TOMBSTONE_TIMEOUT,
    MEMCACHED_MAX_KEY_LENGTH,
    SNAPSHOT_FILL_MAX_AGE,
    InvalidCacheKeyError,
    _CacheFillSentinel,
    _CacheTombstone,
    bulk_cached_fetch,
    cache_add,
    cache_add_many,
    cache_cas,
    cache_cas_many,
    cache_delete,
    cache_delete_many,
    cache_get,
    cache_get_many,
    cache_gets,
    cache_gets_many,
    cache_release_claim,
    cache_set,
    cache_set_many,
    cache_with_key,
    get_cache_fill_counts,
    read_through_cache,
    user_profile_by_id_cache_key,
    validate_cache_key,
)
from zerver.lib.snapshot_isolation import get_repeatable_read_context, repeatable_read_atomic
from zerver.lib.test_cache_backends import CASCapableLocMemCache
from zerver.lib.test_classes import ZulipTestCase
from zerver.models import UserProfile
from zerver.models.realms import get_realm
from zerver.models.users import get_system_bot, get_user, get_user_profile_by_id


class AppsTest(ZulipTestCase):
    def test_cache_gets_flushed(self) -> None:
        with self.assertLogs(level="INFO") as m:
            with patch("zerver.apps.cache.clear") as mock:
                # The argument to flush_cache doesn't matter
                flush_cache(Mock())
                mock.assert_called_once()
            self.assertEqual(m.output, ["INFO:root:Clearing memcached cache after migrations"])
            self.assert_length(m.output, 1)


class CacheKeyValidationTest(ZulipTestCase):
    def test_validate_cache_key(self) -> None:
        validate_cache_key("nice_Ascii:string!~")
        with self.assertRaises(InvalidCacheKeyError):
            validate_cache_key("utf8_character:ą")
        with self.assertRaises(InvalidCacheKeyError):
            validate_cache_key("new_line_character:\n")
        with self.assertRaises(InvalidCacheKeyError):
            validate_cache_key("control_character:\r")
        with self.assertRaises(InvalidCacheKeyError):
            validate_cache_key("whitespace_character: ")
        with self.assertRaises(InvalidCacheKeyError):
            validate_cache_key("too_long:" + "X" * MEMCACHED_MAX_KEY_LENGTH)

        with self.assertRaises(InvalidCacheKeyError):
            # validate_cache_key does validation on a key with the
            # KEY_PREFIX appended to the start, so even though we're
            # passing something "short enough" here, it becomes too
            # long after appending KEY_PREFIX.
            validate_cache_key("X" * (MEMCACHED_MAX_KEY_LENGTH - 2))

    def test_cache_functions_raise_exception(self) -> None:
        invalid_key = "invalid_character:\n"
        good_key = "good_key"
        with self.assertRaises(InvalidCacheKeyError):
            cache_get(invalid_key)
        with self.assertRaises(InvalidCacheKeyError):
            cache_set(invalid_key, 0)
        with self.assertRaises(InvalidCacheKeyError):
            cache_delete(invalid_key)

        with self.assertRaises(InvalidCacheKeyError):
            cache_get_many([good_key, invalid_key])
        with self.assertRaises(InvalidCacheKeyError):
            cache_set_many({good_key: 0, invalid_key: 1})
        with self.assertRaises(InvalidCacheKeyError):
            cache_delete_many([good_key, invalid_key])


class CacheWithKeyDecoratorTest(ZulipTestCase):
    def test_cache_with_key_invalid_character(self) -> None:
        def invalid_characters_cache_key_function(user_id: int) -> str:
            return f"CacheWithKeyDecoratorTest:invalid_character:ą:{user_id}"

        @cache_with_key(invalid_characters_cache_key_function, timeout=1000)
        def get_user_function_with_bad_cache_keys(user_id: int) -> UserProfile:
            return UserProfile.objects.get(id=user_id)

        hamlet = self.example_user("hamlet")
        with patch("zerver.lib.cache.cache_set") as mock_set, self.assertLogs(level="WARNING") as m:
            with self.assert_database_query_count(1):
                result = get_user_function_with_bad_cache_keys(hamlet.id)

            self.assert_length(m.output, 1)
            self.assertEqual(result, hamlet)
            mock_set.assert_not_called()

    def test_cache_with_key_key_too_long(self) -> None:
        def too_long_cache_key_function(user_id: int) -> str:
            return "CacheWithKeyDecoratorTest:very_long_key:{}:{}".format("a" * 250, user_id)

        @cache_with_key(too_long_cache_key_function, timeout=1000)
        def get_user_function_with_bad_cache_keys(user_id: int) -> UserProfile:
            return UserProfile.objects.get(id=user_id)

        hamlet = self.example_user("hamlet")

        with patch("zerver.lib.cache.cache_set") as mock_set, self.assertLogs(level="WARNING") as m:
            with self.assert_database_query_count(1):
                result = get_user_function_with_bad_cache_keys(hamlet.id)

            self.assert_length(m.output, 1)
            self.assertEqual(result, hamlet)
            mock_set.assert_not_called()

    def test_cache_with_key_good_key(self) -> None:
        def good_cache_key_function(user_id: int) -> str:
            return f"CacheWithKeyDecoratorTest:good_cache_key:{user_id}"

        @cache_with_key(good_cache_key_function, timeout=1000)
        def get_user_function_with_good_cache_keys(user_id: int) -> UserProfile:
            return UserProfile.objects.get(id=user_id)

        hamlet = self.example_user("hamlet")

        with self.assert_database_query_count(1):
            result = get_user_function_with_good_cache_keys(hamlet.id)

        self.assertEqual(result, hamlet)

        # The previous function call should have cached the result correctly, so now
        # no database queries should happen:
        with self.assert_database_query_count(0, keep_cache_warm=True):
            result_two = get_user_function_with_good_cache_keys(hamlet.id)

        self.assertEqual(result_two, hamlet)

    def test_cache_with_key_none_values(self) -> None:
        def cache_key_function(user_id: int) -> str:
            return f"CacheWithKeyDecoratorTest:test_cache_with_key_none_values:{user_id}"

        @cache_with_key(cache_key_function, timeout=1000)
        def get_user_function_can_return_none(user_id: int) -> UserProfile | None:
            try:
                return UserProfile.objects.get(id=user_id)
            except UserProfile.DoesNotExist:
                return None

        last_user = UserProfile.objects.last()
        assert last_user is not None
        last_user_id = last_user.id
        with self.assert_database_query_count(1):
            result = get_user_function_can_return_none(last_user_id + 1)

        self.assertEqual(result, None)

        with self.assert_database_query_count(0, keep_cache_warm=True):
            result_two = get_user_function_can_return_none(last_user_id + 1)

        self.assertEqual(result_two, None)

    def test_cache_with_key_pickled_tupled_false_serves_hits(self) -> None:
        key = "CacheWithKeyDecoratorTest:pickled_tupled_false"
        cache_delete(key)
        calls = 0

        @cache_with_key(lambda: key, timeout=1000, pickled_tupled=False)
        def encode() -> bytes:
            nonlocal calls
            calls += 1
            return b"encoded"

        self.assertEqual(encode(), b"encoded")
        # Stored raw, not wrapped in a 1-tuple.
        self.assertEqual(cache_get(key), b"encoded")
        self.assertEqual(encode(), b"encoded")
        self.assertEqual(calls, 1)

    def test_cache_with_key_rejects_queryset_return(self) -> None:
        """Returning a QuerySet from a @cache_with_key-decorated function
        raises AssertionError under TEST_SUITE / DEBUG; production skips
        the check."""

        def cache_key_function(user_id: int) -> str:
            return f"CacheWithKeyDecoratorTest:queryset_return:{user_id}"

        @cache_with_key(cache_key_function, timeout=1000)
        def buggy_returns_queryset(user_id: int) -> QuerySet[UserProfile]:
            return UserProfile.objects.filter(id=user_id)

        hamlet = self.example_user("hamlet")
        with self.assertRaises(AssertionError) as cm:
            buggy_returns_queryset(hamlet.id)
        self.assertIn("returned a QuerySet", str(cm.exception))


class SetCacheExceptionTest(ZulipTestCase):
    def test_set_cache_exception(self) -> None:
        with (
            patch("zerver.lib.cache.get_cache_backend") as mock_backend,
            self.assertLogs("", level="INFO") as logs,
        ):
            mock_backend.return_value.set.side_effect = MemcachedException(
                b"Out of memory during read", 130
            )
            cache_set("test-key", 1)
            mock_backend.assert_called_once()
            mock_backend.return_value.set.assert_called_once()
            self.assert_length(logs.output, 1)
            self.assertIn("Out of memory during read", logs.output[0])

    def test_set_many_cache_exception(self) -> None:
        with (
            patch("zerver.lib.cache.get_cache_backend") as mock_backend,
            self.assertLogs("", level="INFO") as logs,
        ):
            mock_backend.return_value.set_many.side_effect = MemcachedException(
                b"Out of memory during read", 130
            )
            cache_set_many({"test-key": 1, "other-key": 2})
            mock_backend.assert_called_once()
            mock_backend.return_value.set_many.assert_called_once()
            self.assert_length(logs.output, 1)
            self.assertIn("Out of memory during read", logs.output[0])


class BmemcachedBridgeTest(ZulipTestCase):
    """The CAS helpers reach into django-bmemcached's raw client via
    `._cache` when the backend has no gets/cas/add_cas of its own.  The
    test suite's backend does have them, so pin the production contract
    against a mock shaped like django-bmemcached's wrapper."""

    def _bmemcached_like_backend(self) -> Mock:
        backend = Mock(spec=["make_key", "get_backend_timeout", "_cache"])
        backend.make_key.side_effect = lambda key: "raw:" + key
        backend.get_backend_timeout.return_value = 321
        return backend

    def test_gets_cas_add_route_to_raw_client(self) -> None:
        backend = self._bmemcached_like_backend()
        backend._cache.gets.return_value = ("stored", 7)
        backend._cache.cas.return_value = True
        backend._cache.add.return_value = (True, 8)
        backend._cache.set_multi.return_value = []
        with patch("zerver.lib.cache.get_cache_backend", return_value=backend):
            self.assertEqual(cache_gets("key"), ("stored", 7))
            backend._cache.gets.assert_called_once_with("raw:" + cache_module.KEY_PREFIX + "key")

            self.assertTrue(cache_cas("key", ("value",), 7, timeout=30))
            backend._cache.cas.assert_called_once_with(
                "raw:" + cache_module.KEY_PREFIX + "key", ("value",), 7, 321
            )

            self.assertEqual(cache_add("key", _CACHE_FILL_SENTINEL, 30), (True, 8))
            backend._cache.add.assert_called_once_with(
                "raw:" + cache_module.KEY_PREFIX + "key", _CACHE_FILL_SENTINEL, 321, get_cas=True
            )

            cache_release_claim("key", 8)
            backend._cache.set_multi.assert_called_once_with(
                {("raw:" + cache_module.KEY_PREFIX + "key", 8): _CACHE_TOMBSTONE}, 321
            )

    def test_add_with_expected_cas_routes_to_set_multi_cas(self) -> None:
        backend = self._bmemcached_like_backend()
        raw_key = "raw:" + cache_module.KEY_PREFIX + "key"
        backend._cache.set_multi_cas.return_value = {raw_key: 9}
        with patch("zerver.lib.cache.get_cache_backend", return_value=backend):
            self.assertEqual(cache_add("key", _CACHE_FILL_SENTINEL, 30, expected_cas=4), (True, 9))
            backend._cache.set_multi_cas.assert_called_once_with(
                {(raw_key, 4): _CACHE_FILL_SENTINEL}, 321
            )
            backend._cache.add.assert_not_called()

            backend._cache.set_multi_cas.return_value = {raw_key: None}
            self.assertEqual(
                cache_add("key", _CACHE_FILL_SENTINEL, 30, expected_cas=4), (False, None)
            )

            backend._cache.set_multi_cas.reset_mock()
            cache_add_many({"key": "s", "other": "t"}, 30, expected_cas={"key": 4})
            backend._cache.set_multi_cas.assert_called_once_with(
                {(raw_key, 4): "s", ("raw:" + cache_module.KEY_PREFIX + "other", 0): "t"}, 321
            )

    def test_add_and_cas_log_memcached_exceptions(self) -> None:
        backend = self._bmemcached_like_backend()
        backend._cache.add.side_effect = MemcachedException(b"Out of memory", 130)
        backend._cache.cas.side_effect = MemcachedException(b"Out of memory", 130)
        backend._cache.set_multi.side_effect = MemcachedException(b"Out of memory", 130)
        with (
            patch("zerver.lib.cache.get_cache_backend", return_value=backend),
            self.assertLogs("", level="INFO") as logs,
        ):
            self.assertEqual(cache_add("key", _CACHE_FILL_SENTINEL, 30), (False, None))
            self.assertFalse(cache_cas("key", ("value",), 7))
            cache_release_claim("key", 7)
        self.assert_length(logs.output, 3)
        for line in logs.output:
            self.assertIn("Error while storing to cache", line)

    def test_multi_key_helpers_route_to_raw_client(self) -> None:
        backend = self._bmemcached_like_backend()
        prefix = "raw:" + cache_module.KEY_PREFIX
        backend._cache.get_multi.return_value = {prefix + "a": ("va", 1), prefix + "b": ("vb", 2)}
        backend._cache.set_multi_cas.return_value = {prefix + "a": 3, prefix + "b": None}
        # set_multi returns the keys whose write failed; bmemcached
        # reports them as (key, cas) tuples for cas-mapped keys, and as
        # bare keys on a disconnect.
        backend._cache.set_multi.return_value = [(prefix + "b", 2), prefix + "c"]
        with patch("zerver.lib.cache.get_cache_backend", return_value=backend):
            self.assertEqual(cache_gets_many(["a", "b", "c"]), {"a": ("va", 1), "b": ("vb", 2)})
            backend._cache.get_multi.assert_called_once_with(
                [prefix + "a", prefix + "b", prefix + "c"], get_cas=True
            )

            self.assertEqual(cache_add_many({"a": "sa", "b": "sb"}, 30), {"a": 3})
            backend._cache.set_multi_cas.assert_called_once_with(
                {(prefix + "a", 0): "sa", (prefix + "b", 0): "sb"}, 321
            )

            self.assertEqual(
                cache_cas_many({"a": ("va", 1), "b": ("vb", 2), "c": ("vc", 5)}, timeout=30),
                {"a"},
            )
            backend._cache.set_multi.assert_called_once_with(
                {(prefix + "a", 1): "va", (prefix + "b", 2): "vb", (prefix + "c", 5): "vc"}, 321
            )

    def test_multi_key_helpers_log_memcached_exceptions(self) -> None:
        backend = self._bmemcached_like_backend()
        backend._cache.set_multi_cas.side_effect = MemcachedException(b"Out of memory", 130)
        backend._cache.set_multi.side_effect = MemcachedException(b"Out of memory", 130)
        with (
            patch("zerver.lib.cache.get_cache_backend", return_value=backend),
            self.assertLogs("", level="INFO") as logs,
        ):
            self.assertEqual(cache_add_many({"a": "sa"}, 30), {})
            self.assertEqual(cache_cas_many({"a": ("va", 1)}), set())
        self.assert_length(logs.output, 2)
        self.assertIn("Error while storing to cache", logs.output[0])
        self.assertIn("Error while storing to cache", logs.output[1])


class BotCacheKeyTest(ZulipTestCase):
    def test_bot_profile_key_deleted_on_save(self) -> None:
        realm = get_realm(settings.SYSTEM_BOT_REALM)
        # Get the profile cached on both cache keys:
        user_profile = get_user(settings.EMAIL_GATEWAY_BOT, realm)
        bot_profile = get_system_bot(settings.EMAIL_GATEWAY_BOT, realm.id)
        self.assertEqual(user_profile, bot_profile)

        # Flip the setting and save:
        flipped_setting = not bot_profile.can_forge_sender
        bot_profile.can_forge_sender = flipped_setting
        bot_profile.save()

        # The .save() should have deleted cache keys, so if we fetch again,
        # the returned objects should have can_forge_sender set correctly.
        bot_profile2 = get_system_bot(settings.EMAIL_GATEWAY_BOT, realm.id)
        self.assertEqual(bot_profile2.can_forge_sender, flipped_setting)

        user_profile2 = get_user(settings.EMAIL_GATEWAY_BOT, realm)
        self.assertEqual(user_profile2.can_forge_sender, flipped_setting)


def get_user_id(user: UserProfile) -> int:
    return user.id


def get_user_email(user: UserProfile) -> str:
    return user.email  # nocoverage


def clear_slot(key: str) -> None:
    """Empty the slot outright, leaving no tombstone behind."""
    caches["default"].delete(cache_module.KEY_PREFIX + key)


def claim_slot_with_sentinel(key: str) -> tuple[bool, int | None]:
    """What another reader's read_through_cache does on a miss: claim the
    slot with its own sentinel, in place of any tombstone found there."""
    _val, cas_id = cache_gets(key)
    return cache_add(
        key, _CACHE_FILL_SENTINEL, CACHE_FILL_SENTINEL_TIMEOUT, expected_cas=cas_id or 0
    )


class GenericBulkCachedFetchTest(ZulipTestCase):
    def test_query_function_called_only_if_needed(self) -> None:
        hamlet = self.example_user("hamlet")
        # Get the user cached:
        get_user_profile_by_id(hamlet.id)

        class CustomError(Exception):
            pass

        def query_function(ids: list[int]) -> list[UserProfile]:
            raise CustomError("The query function was called")

        # query_function shouldn't be called, because the only requested object
        # is already cached:
        result: dict[int, UserProfile] = bulk_cached_fetch(
            cache_key_function=user_profile_by_id_cache_key,
            query_function=query_function,
            object_ids=[hamlet.id],
            id_fetcher=get_user_id,
        )
        self.assertEqual(result, {hamlet.id: hamlet})
        with self.assertLogs(level="INFO") as info_log:
            flush_cache(Mock())
        self.assertEqual(info_log.output, ["INFO:root:Clearing memcached cache after migrations"])

        # With the cache flushed, the query_function should get called:
        with self.assertRaises(CustomError):
            result = bulk_cached_fetch(
                cache_key_function=user_profile_by_id_cache_key,
                query_function=query_function,
                object_ids=[hamlet.id],
                id_fetcher=get_user_id,
            )
        # The claim on the slot is released, not left to expire.
        self.assertIs(cache_gets(user_profile_by_id_cache_key(hamlet.id))[0], _CACHE_TOMBSTONE)

    def test_claims_for_ids_not_returned_are_released(self) -> None:
        hamlet = self.example_user("hamlet")
        nonexistent_id = UserProfile.objects.order_by("-id")[0].id + 1
        cache_delete(user_profile_by_id_cache_key(hamlet.id))

        result = bulk_cached_fetch(
            cache_key_function=user_profile_by_id_cache_key,
            query_function=lambda ids: list(UserProfile.objects.filter(id__in=ids)),
            object_ids=[hamlet.id, nonexistent_id],
            id_fetcher=get_user_id,
        )
        self.assertEqual(result, {hamlet.id: hamlet})
        self.assertEqual(cache_get(user_profile_by_id_cache_key(hamlet.id)), (hamlet,))
        self.assertIs(cache_gets(user_profile_by_id_cache_key(nonexistent_id))[0], _CACHE_TOMBSTONE)

    def test_invalid_cache_key_fails_the_whole_fetch(self) -> None:
        hamlet = self.example_user("hamlet")

        def query_function(
            ids: list[int],
        ) -> list[UserProfile]:  # nocoverage -- this is just here to make sure it's not called
            raise AssertionError("The query function was called")

        with self.assertRaises(InvalidCacheKeyError):
            bulk_cached_fetch(
                cache_key_function=lambda user_id: f"invalid key {user_id}",
                query_function=query_function,
                object_ids=[hamlet.id],
                id_fetcher=get_user_id,
            )

    def test_empty_object_ids_list(self) -> None:
        class CustomError(Exception):
            pass

        def cache_key_function(
            email: str,
        ) -> str:  # nocoverage -- this is just here to make sure it's not called
            raise CustomError("The cache key function was called")

        def query_function(
            emails: list[str],
        ) -> list[UserProfile]:  # nocoverage -- this is just here to make sure it's not called
            raise CustomError("The query function was called")

        # query_function and cache_key_function shouldn't be called, because
        # objects_ids is empty, so there's nothing to do.
        result: dict[str, UserProfile] = bulk_cached_fetch(
            cache_key_function=cache_key_function,
            query_function=query_function,
            object_ids=[],
            id_fetcher=get_user_email,
        )
        self.assertEqual(result, {})

    def test_hit_miss_mix_only_queries_missing_ids(self) -> None:
        """A bulk fetch of N ids where some are pre-populated should only
        call query_function for the missing ones, fill the cache for
        those, and return all N."""
        hamlet = self.example_user("hamlet")
        iago = self.example_user("iago")
        othello = self.example_user("othello")

        # Warm the cache for hamlet and iago only.
        get_user_profile_by_id(hamlet.id)
        get_user_profile_by_id(iago.id)
        cache_delete(user_profile_by_id_cache_key(othello.id))

        queried_ids: list[int] = []

        def query_function(ids: list[int]) -> list[UserProfile]:
            queried_ids.extend(ids)
            return list(UserProfile.objects.filter(id__in=ids))

        result = bulk_cached_fetch(
            cache_key_function=user_profile_by_id_cache_key,
            query_function=query_function,
            object_ids=[hamlet.id, iago.id, othello.id],
            id_fetcher=get_user_id,
        )
        self.assertEqual(set(result), {hamlet.id, iago.id, othello.id})
        self.assertEqual(queried_ids, [othello.id])

        # othello should now be cached; a second bulk fetch doesn't
        # re-query.
        queried_ids.clear()
        result = bulk_cached_fetch(
            cache_key_function=user_profile_by_id_cache_key,
            query_function=query_function,
            object_ids=[hamlet.id, iago.id, othello.id],
            id_fetcher=get_user_id,
        )
        self.assertEqual(queried_ids, [])

    def test_race_writer_delete_during_bulk_query(self) -> None:
        """If a writer invalidates a key while the reader's query_function
        is running, the reader's cas() must fail and the stale value
        must not be cached."""
        hamlet = self.example_user("hamlet")
        key = user_profile_by_id_cache_key(hamlet.id)
        cache_delete(key)

        counts_before = get_cache_fill_counts()

        def racing_query(ids: list[int]) -> list[UserProfile]:
            # Simulate the writer's invalidation landing while we're
            # "reading" from the database.
            cache_delete(key)
            return list(UserProfile.objects.filter(id__in=ids))

        result = bulk_cached_fetch(
            cache_key_function=user_profile_by_id_cache_key,
            query_function=racing_query,
            object_ids=[hamlet.id],
            id_fetcher=get_user_id,
        )

        # The caller still gets the fetched value...
        self.assertIn(hamlet.id, result)
        # ...but the cache is NOT populated, and the race was detected.
        self.assertIsNone(cache_get(key))
        self.assertEqual(
            get_cache_fill_counts()["race_detected"] - counts_before["race_detected"],
            1,
        )

    def test_race_bulk_writer_delete_then_other_reader_adds(self) -> None:
        """Bulk analog of ReadThroughCacheTest.test_race_writer_delete_then_other_reader_adds:
        during our query_function, a writer deletes our sentinel and another
        reader (simulated) adds their own.  The cas id we got back from our
        own add no longer matches the slot's current cas, so cache_cas_many
        rejects the write and the stale DB value is not cached."""
        hamlet = self.example_user("hamlet")
        key = user_profile_by_id_cache_key(hamlet.id)
        cache_delete(key)

        counts_before = get_cache_fill_counts()

        def racing_query(ids: list[int]) -> list[UserProfile]:
            cache_delete(key)
            added, _cas = claim_slot_with_sentinel(key)
            self.assertTrue(added)
            return list(UserProfile.objects.filter(id__in=ids))

        result = bulk_cached_fetch(
            cache_key_function=user_profile_by_id_cache_key,
            query_function=racing_query,
            object_ids=[hamlet.id],
            id_fetcher=get_user_id,
        )

        # Caller gets the fetched value, cache holds the other reader's
        # sentinel (not our stale 1-tuple), and the race was counted.
        # cache_gets exposes the raw value; cache_get filters sentinels.
        self.assertIn(hamlet.id, result)
        raw, _cas = cache_gets(key)
        self.assertIsInstance(raw, _CacheFillSentinel)
        self.assertEqual(
            get_cache_fill_counts()["race_detected"] - counts_before["race_detected"],
            1,
        )

    def test_sentinel_from_concurrent_filler_is_treated_as_miss(self) -> None:
        """A key whose slot holds another reader's in-progress sentinel is
        fetched from the DB and returned, but not cached: our add loses to
        the existing sentinel, which stays in place for its owner."""
        hamlet = self.example_user("hamlet")
        key = user_profile_by_id_cache_key(hamlet.id)
        clear_slot(key)
        added, _cas = cache_add(key, _CACHE_FILL_SENTINEL, CACHE_FILL_SENTINEL_TIMEOUT)
        self.assertTrue(added)
        counts_before = get_cache_fill_counts()

        result = bulk_cached_fetch(
            cache_key_function=user_profile_by_id_cache_key,
            query_function=lambda ids: list(UserProfile.objects.filter(id__in=ids)),
            object_ids=[hamlet.id],
            id_fetcher=get_user_id,
        )

        self.assertEqual(result, {hamlet.id: hamlet})
        raw, _cas = cache_gets(key)
        self.assertIsInstance(raw, _CacheFillSentinel)
        counts = get_cache_fill_counts()
        self.assertEqual(counts["saw_sentinel"] - counts_before["saw_sentinel"], 1)
        self.assertEqual(counts["claim_lost"] - counts_before["claim_lost"], 1)
        self.assertEqual(counts["won"] - counts_before["won"], 0)


class CASCapableBackendTest(ZulipTestCase):
    """Round-trip tests for the gets/cas/add backend operations that the
    read-through race-protection code relies on. These exercise the test
    suite's CASCapableLocMemCache directly, since LocMemCache has no
    gets/cas of its own."""

    @override
    def setUp(self) -> None:
        super().setUp()
        backend = caches["default"]
        assert isinstance(backend, CASCapableLocMemCache)
        self.backend = backend
        self.key = "CASCapableBackendTest:key"
        # Ensure a clean slate; prior tests may have populated this key.
        self.backend.delete(self.key)

    def test_gets_miss_returns_none_none(self) -> None:
        value, cas_id = self.backend.gets(self.key)
        self.assertIsNone(value)
        self.assertIsNone(cas_id)

    def test_gets_hit_returns_value_and_token(self) -> None:
        self.backend.set(self.key, "hello")
        value, cas_id = self.backend.gets(self.key)
        self.assertEqual(value, "hello")
        self.assertIsNotNone(cas_id)

    def test_cas_succeeds_with_matching_token(self) -> None:
        self.backend.set(self.key, "v1")
        _, cas_id = self.backend.gets(self.key)
        assert cas_id is not None
        self.assertTrue(self.backend.cas(self.key, "v2", cas_id))
        self.assertEqual(self.backend.get(self.key), "v2")

    def test_cas_fails_after_concurrent_write(self) -> None:
        self.backend.set(self.key, "v1")
        _, stale_cas_id = self.backend.gets(self.key)
        assert stale_cas_id is not None
        self.backend.set(self.key, "intervening")
        self.assertFalse(self.backend.cas(self.key, "v2", stale_cas_id))
        self.assertEqual(self.backend.get(self.key), "intervening")

    def test_cas_fails_after_delete(self) -> None:
        self.backend.set(self.key, "v1")
        _, cas_id = self.backend.gets(self.key)
        assert cas_id is not None
        self.backend.delete(self.key)
        self.assertFalse(self.backend.cas(self.key, "v2", cas_id))
        self.assertIsNone(self.backend.get(self.key))

    def test_add_is_atomic(self) -> None:
        self.assertTrue(self.backend.add(self.key, "first"))
        self.assertFalse(self.backend.add(self.key, "second"))
        self.assertEqual(self.backend.get(self.key), "first")

    def test_add_cas_with_expected_cas_claims_in_place(self) -> None:
        self.backend.set(self.key, "tombstone")
        _, cas_id = self.backend.gets(self.key)
        assert cas_id is not None
        self.assertEqual(
            self.backend.add_cas(self.key, "nope", expected_cas=cas_id + 1), (False, None)
        )
        self.assertEqual(self.backend.get(self.key), "tombstone")
        claimed, new_cas = self.backend.add_cas(self.key, "claimed", expected_cas=cas_id)
        self.assertTrue(claimed)
        self.assertEqual(self.backend.gets(self.key), ("claimed", new_cas))
        self.assertNotEqual(new_cas, cas_id)

    def test_gets_multi_absent_keys_omitted(self) -> None:
        self.backend.set(self.key, "v1")
        other_key = self.key + ":other"
        self.backend.delete(other_key)
        got = self.backend.gets_multi([self.key, other_key])
        self.assertIn(self.key, got)
        self.assertEqual(got[self.key][0], "v1")
        self.assertNotIn(other_key, got)

    def test_add_multi_cas_returns_cas_for_added_keys_only(self) -> None:
        other_key = self.key + ":other"
        self.backend.set(self.key, "existing")
        self.backend.delete(other_key)
        added = self.backend.add_multi_cas({self.key: "nope", other_key: "added"})
        self.assertEqual(set(added), {other_key})
        # The cas id we got back matches what gets() would return for the
        # newly-added value.
        _, cas_id = self.backend.gets(other_key)
        self.assertEqual(added[other_key], cas_id)
        # The prior value at self.key wasn't overwritten.
        self.assertEqual(self.backend.get(self.key), "existing")
        self.assertEqual(self.backend.get(other_key), "added")

    def test_cas_multi_commits_only_matching_cas(self) -> None:
        other_key = self.key + ":other"
        self.backend.set(self.key, "v1")
        self.backend.set(other_key, "v1")
        _, good_cas = self.backend.gets(self.key)
        _, stale_cas = self.backend.gets(other_key)
        assert good_cas is not None and stale_cas is not None
        # Invalidate one of the cas ids by an intervening write.
        self.backend.set(other_key, "intervening")
        committed = self.backend.cas_multi(
            {self.key: ("v2", good_cas), other_key: ("v2", stale_cas)}
        )
        self.assertEqual(committed, {self.key})
        self.assertEqual(self.backend.get(self.key), "v2")
        self.assertEqual(self.backend.get(other_key), "intervening")


class ReadThroughCacheTest(ZulipTestCase):
    """Tests for read_through_cache() and its mark-then-fill race protection."""

    @override
    def setUp(self) -> None:
        super().setUp()
        self.key = "ReadThroughCacheTest:key"
        clear_slot(self.key)
        # Snapshot counters so assertions can compare deltas.
        self._counts_before = get_cache_fill_counts()

    def _delta(self, name: str) -> int:
        return get_cache_fill_counts()[name] - self._counts_before[name]

    def test_hit_returns_cached_value(self) -> None:
        cache_set(self.key, "stored")
        fetcher = Mock()
        result = read_through_cache(self.key, fetcher)
        self.assertEqual(result, "stored")
        fetcher.assert_not_called()
        self.assertEqual(self._delta("hit"), 1)

    def test_miss_fills_cache(self) -> None:
        fetcher = Mock(return_value="fetched")
        result = read_through_cache(self.key, fetcher)
        self.assertEqual(result, "fetched")
        fetcher.assert_called_once()
        self.assertEqual(self._delta("won"), 1)

        # Second read is a hit.
        fetcher.reset_mock()
        result = read_through_cache(self.key, fetcher)
        self.assertEqual(result, "fetched")
        fetcher.assert_not_called()

    def test_writer_delete_during_fill_is_detected(self) -> None:
        """The core race test: writer deletes during the reader's fetch,
        reader's cas() must fail and the stale value must not be cached."""

        def fetcher() -> str:
            cache_delete(self.key)
            return "stale"

        result = read_through_cache(self.key, fetcher)
        self.assertEqual(result, "stale")
        self.assertEqual(self._delta("race_detected"), 1)
        self.assertEqual(self._delta("won"), 0)

        # Cache is empty; the next read causes a fresh fetch.
        next_fetcher = Mock(return_value="fresh")
        self.assertEqual(read_through_cache(self.key, next_fetcher), "fresh")
        next_fetcher.assert_called_once()

    def test_concurrent_readers_only_one_fills(self) -> None:
        """Two readers miss simultaneously; only one wins the add()."""
        reader_a_in_fetcher = threading.Event()
        allow_a_to_finish = threading.Event()
        fetcher_call_count = 0
        call_count_lock = threading.Lock()

        def slow_fetcher() -> str:
            nonlocal fetcher_call_count
            with call_count_lock:
                fetcher_call_count += 1
            reader_a_in_fetcher.set()
            allow_a_to_finish.wait(timeout=5)
            return "A-value"

        results: dict[str, str] = {}

        def reader_a() -> None:
            results["A"] = read_through_cache(self.key, slow_fetcher)

        thread = threading.Thread(target=reader_a)
        thread.start()
        self.assertTrue(reader_a_in_fetcher.wait(timeout=5))

        # Reader B arrives mid-fill; it must see the sentinel and bypass.
        def fast_fetcher() -> str:
            nonlocal fetcher_call_count
            with call_count_lock:
                fetcher_call_count += 1
            return "B-value"

        results["B"] = read_through_cache(self.key, fast_fetcher)
        self.assertEqual(results["B"], "B-value")

        allow_a_to_finish.set()
        thread.join(timeout=5)
        self.assertEqual(results["A"], "A-value")

        # Both fetchers ran.  B's path was saw_sentinel, not claim_lost,
        # because the sentinel was visible when B arrived.
        self.assertEqual(fetcher_call_count, 2)
        self.assertEqual(self._delta("saw_sentinel"), 1)
        self.assertEqual(self._delta("won"), 1)

    def test_raising_fetcher_releases_claim(self) -> None:
        class FillerError(Exception):
            pass

        def raising_fetcher() -> str:
            raise FillerError

        with self.assertRaises(FillerError):
            read_through_cache(self.key, raising_fetcher)
        self.assertIs(cache_gets(self.key)[0], _CACHE_TOMBSTONE)

        self.assertEqual(read_through_cache(self.key, lambda: "recovered"), "recovered")
        self.assertEqual(self._delta("won"), 1)
        self.assertEqual(cache_get(self.key), ("recovered",))

    def test_raising_fetcher_leaves_slot_it_no_longer_owns(self) -> None:
        class FillerError(Exception):
            pass

        def raising_fetcher() -> str:
            # A writer invalidates, and another reader then claims the slot.
            cache_delete(self.key)
            claim_slot_with_sentinel(self.key)
            raise FillerError

        with self.assertRaises(FillerError):
            read_through_cache(self.key, raising_fetcher)
        self.assertIs(cache_gets(self.key)[0], _CACHE_FILL_SENTINEL)

    def test_sentinel_expires_if_filler_crashes(self) -> None:
        """A filler that dies without releasing its claim blocks the
        key only until the sentinel expires."""
        t0 = datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc)
        with time_machine.travel(t0, tick=False) as traveller:
            cache_add(self.key, _CACHE_FILL_SENTINEL, CACHE_FILL_SENTINEL_TIMEOUT)

            # While the sentinel is still live, the next reader bypasses
            # (saw_sentinel) and does not write to the cache.
            recovered = Mock(return_value="recovered")
            self.assertEqual(read_through_cache(self.key, recovered), "recovered")
            recovered.assert_called_once()
            self.assertEqual(self._delta("saw_sentinel"), 1)

            # Advance past the sentinel's TTL.
            traveller.shift(timedelta(seconds=CACHE_FILL_SENTINEL_TIMEOUT + 1))

            recovered.reset_mock()
            self.assertEqual(read_through_cache(self.key, recovered), "recovered")
            recovered.assert_called_once()
            # The cache is now populated with the recovered value.
            self.assertEqual(cache_get(self.key), ("recovered",))

    def test_cache_get_of_sentinel_is_not_exposed_to_callers(self) -> None:
        """Belt-and-suspenders: a raw cache_get of a key mid-fill must not
        leak the sentinel into application code via read_through_cache."""
        # Manually plant a sentinel.
        added, _cas = cache_add(self.key, _CACHE_FILL_SENTINEL, CACHE_FILL_SENTINEL_TIMEOUT)
        self.assertTrue(added)

        fetcher = Mock(return_value="real-value")
        result = read_through_cache(self.key, fetcher)
        self.assertEqual(result, "real-value")
        fetcher.assert_called_once()
        self.assertEqual(self._delta("saw_sentinel"), 1)

    def test_cache_get_filters_sentinel(self) -> None:
        """cache_get hides the in-progress-fill marker; an in-progress fill
        looks the same as a missing key from the public API."""
        added, _cas = cache_add(self.key, _CACHE_FILL_SENTINEL, CACHE_FILL_SENTINEL_TIMEOUT)
        self.assertTrue(added)
        self.assertIsNone(cache_get(self.key))

    def test_cache_get_many_filters_sentinel(self) -> None:
        """cache_get_many drops sentinel entries from the result dict, the
        same way cache_get returns None for a sentinel."""
        cache_set(self.key + ":real", "real-value")
        added, _cas = cache_add(
            self.key + ":fill", _CACHE_FILL_SENTINEL, CACHE_FILL_SENTINEL_TIMEOUT
        )
        self.assertTrue(added)

        result = cache_get_many([self.key + ":real", self.key + ":fill", self.key + ":missing"])
        # cache_set wraps with pickled_tupled=True, so the value is a 1-tuple.
        self.assertEqual(result, {self.key + ":real": ("real-value",)})

    def test_fetcher_raise_does_not_leak_sentinel_via_cache_get(self) -> None:
        """If the read_through_cache fetcher raises, the sentinel is left to
        expire on its TTL.  A subsequent raw cache_get must not return it."""
        fetcher = Mock(side_effect=RuntimeError("boom"))
        with self.assertRaises(RuntimeError):
            read_through_cache(self.key, fetcher)
        self.assertIsNone(cache_get(self.key))

    def test_race_writer_delete_then_other_reader_adds(self) -> None:
        """The subtle race: while we're fetching, a writer deletes our sentinel
        and another reader adds their own in the now-empty slot.  Our cas-
        commit uses the cas id we got from our own add, so the slot's new
        cas (assigned to the other reader's add) won't match and the cas
        will fail -- we must not cache the stale value."""

        def racing_fetcher() -> str:
            # While we "fetch", simulate writer-delete + other-reader-add
            # landing on the same key.
            cache_delete(self.key)
            added, _cas = claim_slot_with_sentinel(self.key)
            self.assertTrue(added)
            return "stale"

        result = read_through_cache(self.key, racing_fetcher)
        self.assertEqual(result, "stale")
        self.assertEqual(self._delta("race_detected"), 1)
        self.assertEqual(self._delta("won"), 0)
        # The slot holds the other reader's sentinel, not our stale 1-tuple.
        # cache_gets exposes the raw value; cache_get filters sentinels.
        raw, _cas = cache_gets(self.key)
        self.assertIsInstance(raw, _CacheFillSentinel)


class _ResultThread(threading.Thread):
    """threading.Thread that re-raises target's exception in the caller
    when join() is called.  Plain Thread silently swallows exceptions
    into a stderr message, which lets test-thread assertion failures
    masquerade as test passes (the failing test method's main-thread
    assertions can succeed for unrelated reasons)."""

    def __init__(self, target: Callable[[], None]) -> None:
        super().__init__(target=target)
        self._exc: BaseException | None = None

    @override
    def run(self) -> None:
        try:
            super().run()
        except BaseException as e:  # nocoverage
            self._exc = e

    @override
    def join(self, timeout: float | None = None) -> None:
        super().join(timeout)
        if self.is_alive():
            raise AssertionError(f"thread {self.name} did not complete in {timeout}s")
        if self._exc is not None:
            raise self._exc  # nocoverage


class TransactionCacheBufferTest(ZulipTestCase):
    """Cache mutations inside an atomic block are buffered and applied
    only at outermost commit; rollback discards them.  Within the
    transaction, reads of buffered keys see the buffered state
    (read-your-writes)."""

    @override
    def setUp(self) -> None:
        super().setUp()
        self.key = "TransactionCacheBufferTest:" + self.id().rsplit(".", 1)[-1]
        clear_slot(self.key)

    def _raw_memcached_get(self) -> object:
        """Read the slot directly from memcached, bypassing the buffer."""
        return caches["default"].get(cache_module.KEY_PREFIX + self.key)

    def _assert_raw_invalidated(self) -> None:
        """The slot holds the tombstone a flushed cache_delete leaves."""
        self.assertIs(self._raw_memcached_get(), _CACHE_TOMBSTONE)

    def test_set_inside_transaction_is_buffered_until_commit(self) -> None:
        with transaction.atomic(savepoint=True):
            cache_set(self.key, "value")
            # Buffered: visible to this thread via cache_get, NOT visible
            # to a raw memcached read.  cache_set wraps with pickled_tupled,
            # so the buffered (and stored) value is a 1-tuple.
            self.assertEqual(cache_get(self.key), ("value",))
            self.assertIsNone(self._raw_memcached_get())
        # Committed: now in memcached.
        self.assertEqual(cache_get(self.key), ("value",))
        self.assertEqual(self._raw_memcached_get(), ("value",))

    def test_delete_inside_transaction_is_buffered_until_commit(self) -> None:
        cache_set(self.key, "value")
        self.assertEqual(self._raw_memcached_get(), ("value",))
        with transaction.atomic(savepoint=True):
            cache_delete(self.key)
            # Buffered: this thread sees a miss, but memcached still has it.
            self.assertIsNone(cache_get(self.key))
            self.assertEqual(self._raw_memcached_get(), ("value",))
        # Committed: delete now flushed.
        self._assert_raw_invalidated()

    def test_rollback_discards_buffered_set(self) -> None:
        with self.assertRaises(RuntimeError), transaction.atomic(savepoint=True):
            cache_set(self.key, "rolled-back")
            raise RuntimeError("boom")
        self.assertIsNone(self._raw_memcached_get())

    def test_rollback_discards_buffered_delete(self) -> None:
        cache_set(self.key, "preserved")
        with self.assertRaises(RuntimeError), transaction.atomic(savepoint=True):
            cache_delete(self.key)
            raise RuntimeError("boom")
        # Memcached untouched: the original value survives.
        self.assertEqual(self._raw_memcached_get(), ("preserved",))

    def test_savepoint_rollback_discards_inner_frame(self) -> None:
        with transaction.atomic(savepoint=True):
            cache_set(self.key, "outer")
            with self.assertRaises(RuntimeError), transaction.atomic(savepoint=True):
                cache_set(self.key, "inner")
                raise RuntimeError("boom")
            # Inner rolled back; outer's buffered set survives.
            self.assertEqual(cache_get(self.key), ("outer",))
        self.assertEqual(self._raw_memcached_get(), ("outer",))

    def test_savepoint_commit_promotes_to_parent(self) -> None:
        cache_set(self.key, "preserved")
        with self.assertRaises(RuntimeError), transaction.atomic(savepoint=True):
            with transaction.atomic(savepoint=True):
                cache_delete(self.key)
            # Inner committed; the delete is now in the outer frame.
            self.assertIsNone(cache_get(self.key))
            raise RuntimeError("boom")
        # Outer rolled back: the (savepoint-merged) delete is discarded.
        self.assertEqual(self._raw_memcached_get(), ("preserved",))

    def test_set_then_delete_collapses_to_delete(self) -> None:
        cache_set(self.key, "old")
        with transaction.atomic(savepoint=True):
            cache_set(self.key, "transient")
            cache_delete(self.key)
        self._assert_raw_invalidated()

    def test_delete_then_set_collapses_to_set(self) -> None:
        cache_set(self.key, "old")
        with transaction.atomic(savepoint=True):
            cache_delete(self.key)
            cache_set(self.key, "fresh")
        self.assertEqual(self._raw_memcached_get(), ("fresh",))

    def test_read_through_fill_inside_transaction(self) -> None:
        """Read-through fill: cache_add writes the sentinel direct to
        memcached (so other connections see "fill in progress" and bypass),
        but the val landed by cache_cas is buffered until commit and only
        then flushed via cas-conditional set."""
        fetcher = Mock(return_value="filled")
        with transaction.atomic(savepoint=True):
            result = read_through_cache(self.key, fetcher)
            self.assertEqual(result, "filled")
            # Inside the tx: the sentinel from cache_add is in memcached;
            # the fetched val is only in our buffer.
            self.assertIsInstance(self._raw_memcached_get(), _CacheFillSentinel)
            # Our own re-read sees the buffered val (read-your-writes).
            # read_through_cache stores the cas-payload as a 1-tuple.
            self.assertEqual(cache_get(self.key), ("filled",))
        # On commit the cas-conditional flush replaces the sentinel.
        self.assertEqual(self._raw_memcached_get(), ("filled",))

    def test_writer_rollback_leaves_no_value_in_memcached(self) -> None:
        """A writer that fills the cache from its own pre-commit DB
        snapshot and then rolls back must not leave that value cached.
        Only the short-TTL sentinel from cache_add can persist, and that
        expires on its own."""
        fetcher = Mock(return_value="from-rolled-back-tx")
        with self.assertRaises(RuntimeError), transaction.atomic(savepoint=True):
            read_through_cache(self.key, fetcher)
            # The sentinel is in memcached but the val is only buffered.
            self.assertIsInstance(self._raw_memcached_get(), _CacheFillSentinel)
            raise RuntimeError("boom")
        # The buffer was discarded at rollback; only the sentinel remains
        # in memcached, so the writer's pre-commit val never lands.
        self.assertIsInstance(self._raw_memcached_get(), _CacheFillSentinel)
        # cache_get filters sentinels, so application code sees a miss
        # and the next reader will refill from the (rolled-back) DB.
        self.assertIsNone(cache_get(self.key))

    def test_concurrent_invalidation_during_fill_fails_flush(self) -> None:
        """If another connection invalidates the key between our cache_add
        and our commit, our flush's cas-conditional set must fail -- the
        buffer must NOT overwrite the other writer's invalidation."""
        from django.db import connections

        a_buffered = threading.Event()
        b_invalidated = threading.Event()

        def thread_a() -> None:
            try:
                with transaction.atomic(savepoint=True):
                    read_through_cache(self.key, Mock(return_value="from-A"))
                    a_buffered.set()
                    b_invalidated.wait(timeout=5)
                # On commit, the buffered cas-conditional set should fail
                # because B's cache_delete bumped memcached's cas.
            finally:
                connections.close_all()

        def thread_b() -> None:
            try:
                a_buffered.wait(timeout=5)
                # Concurrent invalidation lands on the slot.
                cache_delete(self.key)
                b_invalidated.set()
            finally:
                connections.close_all()

        ta = _ResultThread(target=thread_a)
        tb = _ResultThread(target=thread_b)
        ta.start()
        tb.start()
        ta.join(timeout=10)
        tb.join(timeout=10)

        # Thread B's delete won; thread A's flush did not overwrite it.
        self._assert_raw_invalidated()

    def test_concurrent_fill_in_other_connection_is_preserved(self) -> None:
        """When a transaction's read-through fill is in flight, a fresh
        value written to memcached by another connection (e.g. a different
        reader's mark-then-fill that got there first) must not be
        overwritten.  This is what mark-then-fill's CAS guarantees;
        buffering fills would defeat it."""
        from django.db import connections

        a_claimed = threading.Event()
        b_committed = threading.Event()

        def thread_a() -> None:
            try:
                with transaction.atomic(savepoint=True):
                    # Manually walk the read_through_cache steps so we
                    # can interleave thread B between add and cas.
                    added, our_cas = cache_add(
                        self.key, _CACHE_FILL_SENTINEL, CACHE_FILL_SENTINEL_TIMEOUT
                    )
                    self.assertTrue(added)
                    assert our_cas is not None
                    a_claimed.set()
                    b_committed.wait(timeout=5)
                    # The buffer cas succeeds (the buffer doesn't see B's
                    # direct memcached write); the actual CAS is enforced
                    # at commit-time flush against memcached's bumped
                    # cas_id, which the assertEqual at the bottom of the
                    # test verifies indirectly via B's value surviving.
                    self.assertTrue(cache_cas(self.key, ("from-A-stale",), our_cas))
            finally:
                connections.close_all()

        def thread_b() -> None:
            try:
                a_claimed.wait(timeout=5)
                # B is not in a transaction, so cache_set goes direct.
                cache_set(self.key, "from-B-fresh")
                b_committed.set()
            finally:
                connections.close_all()

        ta = _ResultThread(target=thread_a)
        tb = _ResultThread(target=thread_b)
        ta.start()
        tb.start()
        ta.join(timeout=10)
        tb.join(timeout=10)

        # Thread B's fresh value must survive: A's cas correctly failed and
        # nothing buffered for self.key gets flushed at A's commit.
        self.assertEqual(self._raw_memcached_get(), ("from-B-fresh",))

    def test_writer_invalidate_after_fill_collapses_to_delete(self) -> None:
        """The realistic writer path: a read-through fill happens early in a
        transaction (e.g. an @cache_with_key access), then the writer mutates
        the row and the post_save signal calls cache_delete.  The buffer's
        last-wins-per-key must produce a delete on flush, not a set with the
        pre-write value."""
        cache_set(self.key, "before")
        with transaction.atomic(savepoint=True):
            # Simulate: a read-through fill writes into the cache.
            cache_set(self.key, "filled-during-tx")
            # Then a writer-side invalidation lands.
            cache_delete(self.key)
        # Memcached should reflect the final invalidation, not the fill.
        self._assert_raw_invalidated()

    def test_inner_savepoint_false_rollback_does_not_flush_outer(self) -> None:
        """An inner `atomic(savepoint=False)` whose body raises sets
        `connection.needs_rollback`.  When the exception is caught between the
        two `with` blocks, the outer `__exit__` is called with `exc_type=None`
        but Django still rolls back the whole transaction.  The buffer must
        treat that as a rollback and discard, not flush, the buffered ops."""
        with transaction.atomic(savepoint=True):
            cache_set(self.key, "should-not-survive")
            try:
                with transaction.atomic(savepoint=False):
                    raise RuntimeError("inner failure")
            except RuntimeError:
                pass
            # The outer atomic exits next with exc_type=None, but Django's
            # connection.needs_rollback is True, so it will roll back.
        self.assertIsNone(self._raw_memcached_get())

    def test_thread_isolation(self) -> None:
        """Each thread has its own buffer.  A buffered set in thread A must be
        invisible to thread B until A's transaction commits."""
        from django.db import connections

        from zerver.lib.cache_invalidation_buffer import get_buffer

        a_recorded = threading.Event()
        b_observed = threading.Event()
        b_observation: list[object] = []

        def thread_a() -> None:
            try:
                # Drive the buffer directly to avoid opening a second DB
                # connection from this worker (which would block teardown).
                buf = get_buffer()
                buf.enter_atomic()
                buf.record_set(self.key, ("thread-a",), None)
                a_recorded.set()
                b_observed.wait(timeout=5)
                buf.exit_atomic(committed=False)
            finally:
                connections.close_all()

        def thread_b() -> None:
            try:
                a_recorded.wait(timeout=5)
                b_observation.append(cache_get(self.key))
                b_observation.append(self._raw_memcached_get())
                b_observed.set()
            finally:
                connections.close_all()

        ta = _ResultThread(target=thread_a)
        tb = _ResultThread(target=thread_b)
        ta.start()
        tb.start()
        ta.join(timeout=10)
        tb.join(timeout=10)

        # B's buffer is its own (empty) stack, so cache_get falls through to
        # memcached, which has nothing -- A's buffered value is invisible.
        self.assertEqual(b_observation, [None, None])

    def test_stale_pending_ops_cleared_on_next_atomic_enter(self) -> None:
        """If a previous transaction's ops were stashed and Django then
        silently rolled back (so the on_commit drain never ran), the next
        atomic must not flush those stale ops on its own commit."""
        from zerver.lib.cache_invalidation_buffer import get_buffer

        # Plant a stale stash directly to simulate the post-rollback state.
        buf = get_buffer()
        buf._pending_flush_ops = {self.key: ("set", ("stale-from-prior-tx",), None, 0)}

        with transaction.atomic(savepoint=True):
            cache_set(self.key, "fresh")
        # The fresh value flushed; the stale-stash ops are gone, not merged.
        self.assertEqual(self._raw_memcached_get(), ("fresh",))

    def test_buffered_delete_refuses_same_transaction_refill(self) -> None:
        """A writer that invalidates a key and then reads it through in
        the same transaction gets the fresh DB value, but the fill is
        refused: the buffered delete wins at commit, so nothing from the
        writer's pre-commit view can outlive the invalidation."""
        cache_set(self.key, "before")
        fetcher = Mock(return_value="fresh")
        counts_before = get_cache_fill_counts()
        with transaction.atomic(savepoint=True):
            cache_delete(self.key)
            self.assertEqual(read_through_cache(self.key, fetcher), "fresh")
            fetcher.assert_called_once()
            self.assertIsNone(cache_get(self.key))
            self.assertEqual(self._raw_memcached_get(), ("before",))
        self._assert_raw_invalidated()
        self.assertEqual(get_cache_fill_counts()["claim_lost"] - counts_before["claim_lost"], 1)

    def _bulk_fetch_user(self, user_id: int) -> dict[int, UserProfile]:
        return bulk_cached_fetch(
            cache_key_function=user_profile_by_id_cache_key,
            query_function=lambda ids: list(UserProfile.objects.filter(id__in=ids)),
            object_ids=[user_id],
            id_fetcher=get_user_id,
        )

    def test_bulk_fill_inside_transaction_is_buffered_until_commit(self) -> None:
        hamlet = self.example_user("hamlet")
        key = user_profile_by_id_cache_key(hamlet.id)
        cache_delete(key)
        with transaction.atomic(savepoint=True):
            self.assertEqual(self._bulk_fetch_user(hamlet.id), {hamlet.id: hamlet})
            # The sentinel from cache_add_many is in memcached; the
            # fetched value is only in our buffer, where a re-read finds
            # it without going back to the database.
            self.assertIsInstance(
                caches["default"].get(cache_module.KEY_PREFIX + key), _CacheFillSentinel
            )
            with self.assert_database_query_count(0, keep_cache_warm=True):
                self.assertEqual(self._bulk_fetch_user(hamlet.id), {hamlet.id: hamlet})
        self.assertEqual(cache_get(key), (hamlet,))

    def test_bulk_fill_rollback_leaves_no_value_in_memcached(self) -> None:
        hamlet = self.example_user("hamlet")
        key = user_profile_by_id_cache_key(hamlet.id)
        cache_delete(key)
        with self.assertRaises(RuntimeError), transaction.atomic(savepoint=True):
            self._bulk_fetch_user(hamlet.id)
            raise RuntimeError("boom")
        self.assertIsInstance(
            caches["default"].get(cache_module.KEY_PREFIX + key), _CacheFillSentinel
        )
        self.assertIsNone(cache_get(key))

    def test_bulk_fill_refused_for_key_deleted_in_same_transaction(self) -> None:
        hamlet = self.example_user("hamlet")
        key = user_profile_by_id_cache_key(hamlet.id)
        get_user_profile_by_id(hamlet.id)
        with transaction.atomic(savepoint=True):
            cache_delete(key)
            self.assertEqual(self._bulk_fetch_user(hamlet.id), {hamlet.id: hamlet})
        self.assertIs(caches["default"].get(cache_module.KEY_PREFIX + key), _CACHE_TOMBSTONE)

    def test_flush_does_not_recommit_sentinel_of_unfinished_fill(self) -> None:
        """A claim whose cas never followed is still the sentinel in the
        buffer at commit.  The flush must skip it rather than cas it
        back with the fill's timeout, which would pin the sentinel in
        memcached indefinitely."""
        t0 = datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc)
        with time_machine.travel(t0, tick=False) as traveller:
            with transaction.atomic(savepoint=True):
                cache_add(self.key, _CACHE_FILL_SENTINEL, CACHE_FILL_SENTINEL_TIMEOUT)
            self.assertIsInstance(self._raw_memcached_get(), _CacheFillSentinel)
            traveller.shift(timedelta(seconds=CACHE_FILL_SENTINEL_TIMEOUT + 1))
            self.assertIsNone(self._raw_memcached_get())

    def test_raising_fetcher_releases_claim_inside_transaction(self) -> None:
        with transaction.atomic(savepoint=True):
            with self.assertRaises(RuntimeError):
                read_through_cache(self.key, Mock(side_effect=RuntimeError("boom")))
            self.assertIs(self._raw_memcached_get(), _CACHE_TOMBSTONE)
            # With the claim gone from the buffer too, the key can be
            # filled by a later read in the same transaction.
            self.assertEqual(read_through_cache(self.key, lambda: "value"), "value")
        self.assertEqual(self._raw_memcached_get(), ("value",))

    def test_buffered_fill_is_served_while_claim_stands(self) -> None:
        fetcher = Mock(return_value="value")
        with transaction.atomic(savepoint=True):
            self.assertEqual(read_through_cache(self.key, fetcher), "value")
            self.assertEqual(read_through_cache(self.key, fetcher), "value")
            self.assertEqual(cache_get(self.key), ("value",))
            self.assertEqual(cache_get_many([self.key]), {self.key: ("value",)})
            self.assertEqual(cache_gets_many([self.key]), {self.key: (("value",), 0)})
            fetcher.assert_called_once()
            self.assertIsInstance(self._raw_memcached_get(), _CacheFillSentinel)
        self.assertEqual(self._raw_memcached_get(), ("value",))

    def test_buffered_fill_is_dropped_once_invalidated_elsewhere(self) -> None:
        """A fill is only as good as our claim on the slot.  When another
        process invalidates the key mid-transaction, later reads in the
        transaction stop being served the buffered value."""

        def invalidate_from_another_process() -> None:
            caches["default"].delete(cache_module.KEY_PREFIX + self.key)

        before = get_cache_fill_counts()
        with transaction.atomic(savepoint=True):
            self.assertEqual(read_through_cache(self.key, lambda: "old"), "old")
            invalidate_from_another_process()
            self.assertIsNone(cache_get(self.key))

            self.assertEqual(read_through_cache(self.key, lambda: "old"), "old")
            invalidate_from_another_process()
            self.assertEqual(cache_get_many([self.key]), {})

            self.assertEqual(read_through_cache(self.key, lambda: "old"), "old")
            invalidate_from_another_process()
            self.assertEqual(cache_gets_many([self.key]), {})

            self.assertEqual(read_through_cache(self.key, lambda: "old"), "old")
            invalidate_from_another_process()
            self.assertEqual(read_through_cache(self.key, lambda: "new"), "new")
        self.assertEqual(self._raw_memcached_get(), ("new",))
        after = get_cache_fill_counts()
        self.assertEqual(after["won"], before["won"] + 1)
        self.assertEqual(after["race_detected"], before["race_detected"] + 4)

    def test_fill_lost_at_commit_is_counted_as_race(self) -> None:
        before = get_cache_fill_counts()
        with transaction.atomic(savepoint=True):
            read_through_cache(self.key, lambda: "stale")
            caches["default"].delete(cache_module.KEY_PREFIX + self.key)
        after = get_cache_fill_counts()
        self.assertIsNone(self._raw_memcached_get())
        self.assertEqual(after["won"], before["won"])
        self.assertEqual(after["race_detected"], before["race_detected"] + 1)

    def test_flush_error_is_logged_not_raised(self) -> None:
        patcher = patch("zerver.lib.cache._flush_buffered_ops", side_effect=RuntimeError("boom"))
        patcher.start()
        self.addCleanup(patcher.stop)
        with self.assertLogs("", level="INFO") as logs, transaction.atomic(savepoint=True):
            cache_delete(self.key)
        self.assert_length(logs.output, 1)
        self.assertIn("Error while flushing buffered cache operations", logs.output[0])

    def test_cache_get_many_reads_buffered_state(self) -> None:
        cache_set(self.key + ":stale", "stale")
        with transaction.atomic(savepoint=True):
            cache_set(self.key, "buffered")
            cache_delete(self.key + ":stale")
            added, _cas = cache_add(
                self.key + ":fill", _CACHE_FILL_SENTINEL, CACHE_FILL_SENTINEL_TIMEOUT
            )
            self.assertTrue(added)
            self.assertEqual(
                cache_get_many([self.key, self.key + ":stale", self.key + ":fill"]),
                {self.key: ("buffered",)},
            )

    def test_reads_see_buffered_writes_and_deletes(self) -> None:
        cache_set(self.key + ":stale", "stale")
        with transaction.atomic(savepoint=True):
            cache_set_many({self.key: ("buffered",)})
            cache_delete(self.key + ":stale")
            self.assertEqual(
                cache_get_many([self.key, self.key + ":stale"]), {self.key: ("buffered",)}
            )
            self.assertEqual(cache_gets(self.key), (("buffered",), 0))
            self.assertEqual(cache_gets(self.key + ":stale"), (None, None))
            self.assertIsNone(self._raw_memcached_get())
        self.assertEqual(self._raw_memcached_get(), ("buffered",))

    def test_buffered_cas_fails_after_same_transaction_delete(self) -> None:
        """A cache_delete between a fill's cache_add and its cache_cas
        overwrites the buffered claim, so the cas must fail and the
        delete must be what the flush applies -- for both read paths."""
        with transaction.atomic(savepoint=True):
            added, cas_id = cache_add(self.key, _CACHE_FILL_SENTINEL, CACHE_FILL_SENTINEL_TIMEOUT)
            self.assertTrue(added)
            assert cas_id is not None
            cache_delete(self.key)
            self.assertFalse(cache_cas(self.key, ("late",), cas_id))

            other = self.key + ":bulk"
            owned = cache_add_many({other: _CACHE_FILL_SENTINEL}, CACHE_FILL_SENTINEL_TIMEOUT)
            self.assertEqual(set(owned), {other})
            cache_delete(other)
            self.assertEqual(cache_cas_many({other: (("late",), owned[other])}), set())
        self._assert_raw_invalidated()
        self.assertIs(caches["default"].get(cache_module.KEY_PREFIX + other), _CACHE_TOMBSTONE)

    def test_flush_logs_memcached_error_on_delete(self) -> None:
        cache_set(self.key, "value")
        patcher = patch.object(
            caches["default"], "set_many", side_effect=MemcachedException(b"Out of memory", 130)
        )
        patcher.start()
        self.addCleanup(patcher.stop)
        with self.assertLogs("", level="INFO") as logs, transaction.atomic(savepoint=True):
            cache_delete(self.key)
        self.assertIn("Error while deleting from cache", logs.output[0])


class TombstoneTest(ZulipTestCase):
    """cache_delete leaves a tombstone.  It is invisible through
    cache_get, and the read-through helpers claim the slot in its place
    rather than treating it as occupied."""

    @override
    def setUp(self) -> None:
        super().setUp()
        self.key = "TombstoneTest:" + self.id().rsplit(".", 1)[-1]
        self._counts_before = get_cache_fill_counts()

    def _delta(self, name: str) -> int:
        return get_cache_fill_counts()[name] - self._counts_before[name]

    def test_tombstone_reads_as_a_miss(self) -> None:
        cache_set(self.key, "value")
        cache_delete(self.key)
        raw, cas_id = cache_gets(self.key)
        self.assertIs(raw, _CACHE_TOMBSTONE)
        self.assertIsInstance(raw, _CacheTombstone)
        self.assertIsNotNone(cas_id)
        self.assertIsNone(cache_get(self.key))
        self.assertEqual(cache_get_many([self.key]), {})

    def test_read_through_claims_tombstoned_slot(self) -> None:
        cache_delete(self.key)
        fetcher = Mock(return_value="fresh")
        self.assertEqual(read_through_cache(self.key, fetcher), "fresh")
        self.assertEqual(self._delta("won"), 1)
        self.assertEqual(cache_get(self.key), ("fresh",))

    def test_read_through_loses_claim_on_replaced_tombstone(self) -> None:
        cache_delete(self.key)
        _, stale_cas_id = cache_gets(self.key)
        assert stale_cas_id is not None
        cache_delete(self.key)
        self.assertEqual(
            cache_add(
                self.key,
                _CACHE_FILL_SENTINEL,
                CACHE_FILL_SENTINEL_TIMEOUT,
                expected_cas=stale_cas_id,
            ),
            (False, None),
        )
        self.assertIs(cache_gets(self.key)[0], _CACHE_TOMBSTONE)

    def test_bulk_fetch_claims_tombstoned_slot(self) -> None:
        hamlet = self.example_user("hamlet")
        key = user_profile_by_id_cache_key(hamlet.id)
        cache_delete(key)
        result = bulk_cached_fetch(
            cache_key_function=user_profile_by_id_cache_key,
            query_function=lambda ids: list(UserProfile.objects.filter(id__in=ids)),
            object_ids=[hamlet.id],
            id_fetcher=get_user_id,
        )
        self.assertEqual(result, {hamlet.id: hamlet})
        self.assertEqual(self._delta("won"), 1)
        self.assertEqual(cache_get(key), (hamlet,))

    def test_claim_given_up_over_tombstone_leaves_tombstone(self) -> None:
        cache_delete(self.key)
        with self.assertRaises(RuntimeError):
            read_through_cache(self.key, Mock(side_effect=RuntimeError("boom")))
        self.assertIs(cache_gets(self.key)[0], _CACHE_TOMBSTONE)

    def test_delete_inside_transaction_leaves_tombstone_at_commit(self) -> None:
        cache_set(self.key, "value")
        with transaction.atomic(savepoint=True):
            cache_delete(self.key)
            self.assertEqual(caches["default"].get(cache_module.KEY_PREFIX + self.key), ("value",))
        self.assertIs(cache_gets(self.key)[0], _CACHE_TOMBSTONE)

    def test_tombstone_expires(self) -> None:
        t0 = datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc)
        with time_machine.travel(t0, tick=False) as traveller:
            cache_delete(self.key)
            traveller.shift(timedelta(seconds=CACHE_TOMBSTONE_TIMEOUT - 1))
            self.assertIs(cache_gets(self.key)[0], _CACHE_TOMBSTONE)
            traveller.shift(timedelta(seconds=2))
            self.assertEqual(cache_gets(self.key), (None, None))


class SnapshotIsolationTest(ZulipTestCase):
    """Unit tests of repeatable_read_atomic's context; the
    cross-transaction tests live in zerver/transaction_tests."""

    def test_context_is_set_only_inside_repeatable_read_atomic(self) -> None:
        self.assertIsNone(get_repeatable_read_context())
        with repeatable_read_atomic():
            context = get_repeatable_read_context()
            assert context is not None
            self.assertGreaterEqual(context.age(), 0)
        self.assertIsNone(get_repeatable_read_context())

    def _bulk_fetch_user(self, user_id: int) -> dict[int, UserProfile]:
        return bulk_cached_fetch(
            cache_key_function=user_profile_by_id_cache_key,
            query_function=lambda ids: list(UserProfile.objects.filter(id__in=ids)),
            object_ids=[user_id],
            id_fetcher=get_user_id,
        )

    def test_tombstone_defers_fill_inside_repeatable_read(self) -> None:
        """A tombstone may postdate the reader's snapshot, so the reader
        leaves the slot alone until its transaction ends, and then
        fills it from a fresh read -- on both read paths."""
        hamlet = self.example_user("hamlet")
        key = "SnapshotIsolationTest:tombstoned"
        user_key = user_profile_by_id_cache_key(hamlet.id)
        cache_delete(key)
        cache_delete(user_key)
        counts_before = get_cache_fill_counts()
        fetcher = Mock(side_effect=["snapshot", "fresh"])
        with repeatable_read_atomic():
            self.assertEqual(read_through_cache(key, fetcher), "snapshot")
            self.assertEqual(self._bulk_fetch_user(hamlet.id), {hamlet.id: hamlet})
            self.assertIs(cache_gets(key)[0], _CACHE_TOMBSTONE)
            self.assertIs(cache_gets(user_key)[0], _CACHE_TOMBSTONE)
        self.assertEqual(fetcher.call_count, 2)
        self.assertEqual(cache_get(key), ("fresh",))
        cached_user = cache_get(user_key)
        assert cached_user is not None
        self.assertEqual(cached_user[0], hamlet)
        counts = get_cache_fill_counts()
        self.assertEqual(counts["snapshot_stale"] - counts_before["snapshot_stale"], 2)
        self.assertEqual(counts["won"] - counts_before["won"], 2)

    def test_deferred_bulk_fill_skips_keys_being_filled(self) -> None:
        """A deferred fill only wants the cache filled, so it does not
        query for a key that another reader is already filling."""
        hamlet = self.example_user("hamlet")
        user_key = user_profile_by_id_cache_key(hamlet.id)
        cache_delete(user_key)
        query_function = Mock(side_effect=lambda ids: list(UserProfile.objects.filter(id__in=ids)))
        with repeatable_read_atomic():
            bulk_cached_fetch(
                cache_key_function=user_profile_by_id_cache_key,
                query_function=query_function,
                object_ids=[hamlet.id],
                id_fetcher=get_user_id,
            )
            query_function.assert_called_once_with([hamlet.id])
            tombstone_cas = cache_gets(user_key)[1]
            assert tombstone_cas is not None
            claimed, _ = cache_add(
                user_key,
                _CACHE_FILL_SENTINEL,
                CACHE_FILL_SENTINEL_TIMEOUT,
                expected_cas=tombstone_cas,
            )
            self.assertTrue(claimed)
        query_function.assert_called_once()
        self.assertIs(cache_gets(user_key)[0], _CACHE_FILL_SENTINEL)

    def test_failed_deferred_fill_is_logged(self) -> None:
        key = "SnapshotIsolationTest:failing"
        cache_delete(key)
        fetcher = Mock(side_effect=["snapshot", ValueError("database is down")])
        with (
            self.assertLogs("zerver.lib.snapshot_isolation", level="ERROR") as mock_log,
            repeatable_read_atomic(),
        ):
            self.assertEqual(read_through_cache(key, fetcher), "snapshot")
        self.assertEqual(
            mock_log.output[0].splitlines()[0],
            "ERROR:zerver.lib.snapshot_isolation:Error while filling the cache after a snapshot",
        )
        self.assertIs(cache_gets(key)[0], _CACHE_TOMBSTONE)

    def test_no_deferred_fill_when_transaction_raises(self) -> None:
        key = "SnapshotIsolationTest:raises"
        cache_delete(key)
        fetcher = Mock(return_value="snapshot")
        with self.assertRaises(ValueError), repeatable_read_atomic():
            read_through_cache(key, fetcher)
            raise ValueError
        fetcher.assert_called_once()
        self.assertIs(cache_gets(key)[0], _CACHE_TOMBSTONE)

    def test_no_deferred_fill_when_fetch_raises(self) -> None:
        """A fetch that fails inside the snapshot is not repeated after
        it, even if the caller handles the failure and the transaction
        commits -- on both read paths."""
        hamlet = self.example_user("hamlet")
        key = "SnapshotIsolationTest:fetch_raises"
        cache_delete(key)
        cache_delete(user_profile_by_id_cache_key(hamlet.id))
        fetcher = Mock(side_effect=UserProfile.DoesNotExist)
        query_function = Mock(side_effect=UserProfile.DoesNotExist)
        with (
            self.assertNoLogs("zerver.lib.snapshot_isolation", level="ERROR"),
            repeatable_read_atomic(),
        ):
            with self.assertRaises(UserProfile.DoesNotExist):
                read_through_cache(key, fetcher)
            with self.assertRaises(UserProfile.DoesNotExist):
                bulk_cached_fetch(
                    cache_key_function=user_profile_by_id_cache_key,
                    query_function=query_function,
                    object_ids=[hamlet.id],
                    id_fetcher=get_user_id,
                )
        fetcher.assert_called_once()
        query_function.assert_called_once()

    def test_old_repeatable_read_transaction_stops_filling(self) -> None:
        """Once the transaction is older than SNAPSHOT_FILL_MAX_AGE, a
        tombstone written just after its snapshot may already have
        expired, so even an empty slot can't be trusted."""
        hamlet = self.example_user("hamlet")
        young_key = "SnapshotIsolationTest:young"
        old_key = "SnapshotIsolationTest:old"
        for key in (young_key, old_key, user_profile_by_id_cache_key(hamlet.id)):
            clear_slot(key)
        counts_before = get_cache_fill_counts()
        with repeatable_read_atomic():
            self.assertEqual(read_through_cache(young_key, Mock(return_value="young")), "young")
            context = get_repeatable_read_context()
            assert context is not None
            context.started_at -= SNAPSHOT_FILL_MAX_AGE + 1
            self.assertEqual(read_through_cache(old_key, Mock(return_value="old")), "old")
            self.assertEqual(self._bulk_fetch_user(hamlet.id), {hamlet.id: hamlet})
            self.assertEqual(cache_gets(old_key), (None, None))
            self.assertEqual(cache_gets(user_profile_by_id_cache_key(hamlet.id)), (None, None))
        self.assertEqual(cache_get(young_key), ("young",))
        self.assertEqual(cache_gets(old_key), (None, None))
        self.assertEqual(cache_gets(user_profile_by_id_cache_key(hamlet.id)), (None, None))
        counts = get_cache_fill_counts()
        self.assertEqual(counts["won"] - counts_before["won"], 1)
        self.assertEqual(counts["snapshot_stale"] - counts_before["snapshot_stale"], 2)
