"""Cross-transaction tests of repeatable_read_atomic and the cache
layer's handling of readers inside it.

ZulipTestCase wraps each test in an atomic block, so inside it our
durable atomic block is a savepoint, the SET TRANSACTION statement has
to be skipped, and every write in the test belongs to the same
transaction as the reader.  ZulipTransactionTestCase has no outer
atomic block.  The real outermost-transaction code path runs here, and
a writer on a separate connection can commit while the main thread
holds a REPEATABLE READ snapshot.
"""

import threading

from django.db import connection, connections, transaction
from typing_extensions import override

from zerver.lib.cache import (
    _CACHE_TOMBSTONE,
    bulk_cached_fetch,
    cache_delete,
    cache_get,
    cache_gets,
    user_profile_by_id_cache_key,
)
from zerver.lib.snapshot_isolation import repeatable_read_atomic
from zerver.lib.test_classes import ZulipTransactionTestCase
from zerver.models import UserProfile
from zerver.models.users import get_user_profile_by_id


def _commit_full_name_update_on_other_connection(user_id: int, new_full_name: str) -> None:
    """Update and invalidate the user in a transaction on a fresh
    connection.  The main thread's REPEATABLE READ snapshot does not see
    the write, but memcached holds the writer's tombstone."""
    exc: list[BaseException] = []

    def writer() -> None:
        try:
            with transaction.atomic(durable=True):
                UserProfile.objects.filter(id=user_id).update(full_name=new_full_name)
                cache_delete(user_profile_by_id_cache_key(user_id))
        except BaseException as e:  # nocoverage
            exc.append(e)
        finally:
            connections["default"].close()

    thread = threading.Thread(target=writer)
    thread.start()
    thread.join(timeout=10)
    if exc:  # nocoverage
        raise exc[0]


class SnapshotIsolationIntegrationTest(ZulipTransactionTestCase):
    @override
    def setUp(self) -> None:
        super().setUp()
        self._hamlet = UserProfile.objects.get(delivery_email="hamlet@zulip.com")
        self._key = user_profile_by_id_cache_key(self._hamlet.id)

    @override
    def tearDown(self) -> None:
        # TransactionTestCase commits, so undo the writer's UPDATE before
        # the next test sees it.
        UserProfile.objects.filter(id=self._hamlet.id).update(full_name=self._hamlet.full_name)
        cache_delete(self._key)
        super().tearDown()

    def _bulk_fetch_hamlet(self) -> dict[int, UserProfile]:
        return bulk_cached_fetch(
            cache_key_function=user_profile_by_id_cache_key,
            query_function=lambda ids: list(UserProfile.objects.filter(id__in=ids)),
            object_ids=[self._hamlet.id],
            id_fetcher=lambda user: user.id,
        )

    def test_set_transaction_runs_at_real_outermost_atomic(self) -> None:
        with repeatable_read_atomic(), connection.cursor() as cur:
            cur.execute("SHOW transaction_isolation")
            (level,) = cur.fetchone()
            self.assertEqual(level, "repeatable read")

    def test_fill_skipped_after_concurrent_committed_invalidation(self) -> None:
        """The race that mark-then-fill alone can't see: the writer
        commits and invalidates after our snapshot but before our fill,
        so nothing touches the slot during the fill, yet our database
        read is stale.  The writer's tombstone stops both read paths
        from filling."""
        with repeatable_read_atomic():
            # PostgreSQL takes the snapshot at the first read, not at BEGIN.
            UserProfile.objects.get(id=self._hamlet.id)
            _commit_full_name_update_on_other_connection(self._hamlet.id, "Updated mid-snapshot")

            self.assertEqual(
                get_user_profile_by_id(self._hamlet.id).full_name, self._hamlet.full_name
            )
            self.assertEqual(
                self._bulk_fetch_hamlet()[self._hamlet.id].full_name, self._hamlet.full_name
            )

        self.assertIs(cache_gets(self._key)[0], _CACHE_TOMBSTONE)

        # A later reader, whose database read is current, refills it.
        self.assertEqual(get_user_profile_by_id(self._hamlet.id).full_name, "Updated mid-snapshot")
        cached = cache_get(self._key)
        assert cached is not None
        self.assertEqual(cached[0].full_name, "Updated mid-snapshot")
