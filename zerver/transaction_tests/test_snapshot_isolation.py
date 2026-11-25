"""Cross-transaction tests of repeatable_read_atomic.

ZulipTestCase wraps each test in an atomic block, so inside it our
durable atomic block is a savepoint, and the SET TRANSACTION statement
has to be skipped.  ZulipTransactionTestCase has no outer atomic block,
so the real outermost-transaction code path runs here.
"""

from django.db import connection

from zerver.lib.snapshot_isolation import repeatable_read_atomic
from zerver.lib.test_classes import ZulipTransactionTestCase


class SnapshotIsolationIntegrationTest(ZulipTransactionTestCase):
    def test_set_transaction_runs_at_real_outermost_atomic(self) -> None:
        with repeatable_read_atomic(), connection.cursor() as cur:
            cur.execute("SHOW transaction_isolation")
            (level,) = cur.fetchone()
            self.assertEqual(level, "repeatable read")
