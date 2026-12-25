"""REPEATABLE READ transactions, and the context they expose to code
that reads from inside one.

A REPEATABLE READ snapshot is taken at the transaction's first
database read, and held until commit.  Everything read inside it may
predate concurrent commits.  A read-through cache fill made from
inside it can therefore store a value that has already been
invalidated.

`repeatable_read_atomic` sets a context for the life of the
transaction.  The cache layer uses it to recognize such a reader, and
to learn how long ago its transaction started.  Fills that the cache
layer skips because of a tombstone are queued on the context, and run
once the transaction has ended, from a fresh read of the database.
"""

import logging
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager

from django.db import connection, transaction

logger = logging.getLogger(__name__)


class RepeatableReadContext:
    """Threadlocal state for the innermost `repeatable_read_atomic`."""

    def __init__(self) -> None:
        # Recorded before the transaction's first statement, so this is
        # never later than the moment PostgreSQL took the snapshot.
        self.started_at = time.monotonic()
        self.deferred_fills: list[Callable[[], object]] = []

    def age(self) -> float:
        return time.monotonic() - self.started_at

    def defer_fill(self, fill: Callable[[], object]) -> None:
        """Run `fill` once the transaction has ended."""
        self.deferred_fills.append(fill)


_local = threading.local()


def get_repeatable_read_context() -> RepeatableReadContext | None:
    return getattr(_local, "context", None)


@contextmanager
def repeatable_read_atomic() -> Iterator[None]:
    """Open a read-only REPEATABLE READ transaction.

    SET TRANSACTION fails on a savepoint.  Inside Django's TestCase our
    durable atomic block is a savepoint within the test's own
    transaction, so the statement is skipped there.  The context is
    still set, so TestCase tests exercise the cache layer's handling of
    it; zerver/transaction_tests covers the SET TRANSACTION itself.
    """
    with transaction.atomic(durable=True):
        context = RepeatableReadContext()
        if not connection.savepoint_ids:
            connection.cursor().execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        previous = get_repeatable_read_context()
        _local.context = context
        try:
            yield
        finally:
            _local.context = previous

    # Outside the snapshot, these read current data, and so may fill
    # the slots that the snapshot had to leave alone.
    for fill in context.deferred_fills:
        try:
            fill()
        except Exception:
            # The request already has the data it needs; a failure to
            # warm the cache should not fail it.
            logger.exception("Error while filling the cache after a snapshot")
