# See https://zulip.readthedocs.io/en/latest/subsystems/caching.html for docs
import hashlib
import logging
import os
import pickle
import re
import secrets
import sys
import time
import traceback
from collections.abc import Callable, Iterable, Iterator, Sequence
from functools import _lru_cache_wrapper, lru_cache, wraps
from itertools import islice, product
from typing import TYPE_CHECKING, Any, Generic, TypeVar

from bmemcached.exceptions import MemcachedException
from django.conf import settings
from django.core.cache import caches
from django.core.cache.backends.base import BaseCache
from django.db.models import Q, QuerySet
from typing_extensions import ParamSpec, override

from scripts.lib.zulip_tools import DEPLOYMENTS_DIR, get_recent_deployments
from zerver.lib.cache_invalidation_buffer import CacheInvalidationBuffer, PendingOp, get_buffer
from zerver.lib.snapshot_isolation import get_repeatable_read_context

if TYPE_CHECKING:
    # These modules have to be imported for type annotations but
    # they cannot be imported at runtime due to cyclic dependency.
    from zerver.models import Attachment, Message, MutedUser, Realm, Stream, SubMessage, UserProfile

MEMCACHED_MAX_KEY_LENGTH = 250
_VALID_CACHE_KEY_RE = re.compile(r"[!-~]+")

ParamT = ParamSpec("ParamT")
ReturnT = TypeVar("ReturnT")

logger = logging.getLogger()

remote_cache_time_start = 0.0
remote_cache_total_time = 0.0
remote_cache_total_requests = 0

# Counters for the read-through mark-then-fill path in read_through_cache().
# These are in-process only; they match the existing
# remote_cache_total_requests convention rather than introducing a separate
# statsd pipeline.
_cache_fill_hit = 0
_cache_fill_won = 0
_cache_fill_race_detected = 0
_cache_fill_claim_lost = 0
_cache_fill_saw_sentinel = 0
_cache_fill_snapshot_stale = 0


def get_remote_cache_time() -> float:
    return remote_cache_total_time


def get_remote_cache_requests() -> int:
    return remote_cache_total_requests


def get_cache_fill_counts() -> dict[str, int]:
    """Counters for read_through_cache outcomes.

    race_detected counts misses where the reader's cas() failed (or the
    sentinel disappeared between add and gets) -- i.e., a writer's
    delete() landed during the fill.  A nonzero value here is the
    point: it's a race that would previously have written a stale value
    into the cache and is now being correctly rejected.
    """
    return {
        "hit": _cache_fill_hit,
        "won": _cache_fill_won,
        "race_detected": _cache_fill_race_detected,
        "claim_lost": _cache_fill_claim_lost,
        "saw_sentinel": _cache_fill_saw_sentinel,
        "snapshot_stale": _cache_fill_snapshot_stale,
    }


def remote_cache_stats_start() -> None:
    global remote_cache_time_start
    remote_cache_time_start = time.time()


def remote_cache_stats_finish() -> None:
    global remote_cache_total_time, remote_cache_total_requests
    remote_cache_total_requests += 1
    remote_cache_total_time += time.time() - remote_cache_time_start


def update_cached_cache_key_prefixes() -> list[str]:
    # Clearing cache keys happens for all cache prefixes at once.
    # Because the list of cache prefixes can only be derived from
    # reading disk, we cache the list of cache prefixes, itself, in
    # the cache.
    found_prefixes: set[str] = set()
    for deploy_dir in get_recent_deployments(None):
        filename = os.path.join(deploy_dir, "var", "remote_cache_prefix")
        if not os.path.exists(filename):
            continue
        with open(filename) as f:
            found_prefixes.add(f.readline().removesuffix("\n"))

    # We reach into the bmemcached client directly to do this set
    # *without* compression, so that changes in our choice of
    # bmemcached compression algorithm are always
    # backwards-compatible.
    caches["default"]._cache.set(  # type: ignore[attr-defined] # not in stubs
        caches["default"].make_key("cache_key_prefixes"),
        list(found_prefixes),
        60 * 60 * 24,  # 24h
        compress_level=0,
    )
    return list(found_prefixes)


def get_or_create_key_prefix() -> str:
    if settings.PUPPETEER_TESTS:
        # This sets the prefix for the benefit of the Puppeteer tests.
        #
        # Having a fixed key is OK since we don't support running
        # multiple copies of the Puppeteer tests at the same time anyway.
        return "puppeteer_tests:"
    elif settings.TEST_SUITE:
        # The Python tests overwrite KEY_PREFIX on each test, but use
        # this codepath as well, just to save running the more complex
        # code below for reading the normal key prefix.
        return "django_tests_unused:"

    # directory `var` should exist in production
    os.makedirs(os.path.join(settings.DEPLOY_ROOT, "var"), exist_ok=True)

    filename = os.path.join(settings.DEPLOY_ROOT, "var", "remote_cache_prefix")
    try:
        with open(filename, "x") as f:
            prefix = secrets.token_hex(16) + ":"
            f.write(prefix + "\n")
    except FileExistsError:
        tries = 1
        while tries < 10:
            with open(filename) as f:
                prefix = f.readline().removesuffix("\n")
            if len(prefix) == 33:
                break
            tries += 1
            prefix = ""
            time.sleep(0.5)

    if not prefix:
        print("Could not read remote cache key prefix file")
        sys.exit(1)

    update_cached_cache_key_prefixes()
    return prefix


KEY_PREFIX: str = get_or_create_key_prefix()


def get_all_cache_key_prefixes() -> list[str]:
    if not settings.PRODUCTION or not os.path.exists(DEPLOYMENTS_DIR):
        return [KEY_PREFIX]
    return get_all_deployment_cache_key_prefixes()


def get_all_deployment_cache_key_prefixes() -> list[str]:
    stored_prefixes = caches["default"].get("cache_key_prefixes")
    if stored_prefixes:
        return stored_prefixes

    return update_cached_cache_key_prefixes()


def bounce_key_prefix_for_testing(test_name: str) -> None:
    global KEY_PREFIX
    KEY_PREFIX = test_name + ":" + str(os.getpid()) + ":"
    # We are taking the hash of the KEY_PREFIX to decrease the size of the key.
    # Memcached keys should have a length of less than 250.
    KEY_PREFIX = hashlib.sha1(KEY_PREFIX.encode()).hexdigest() + ":"


def get_cache_backend(cache_name: str | None) -> BaseCache:
    if cache_name is None:
        cache_name = "default"
    return caches[cache_name]


def _no_queryset_returns(
    func: Callable[ParamT, ReturnT],
) -> Callable[ParamT, ReturnT]:
    """Dev/test guard: assert a @cache_with_key-decorated function never
    returns a QuerySet.  Production skips the check.
    """

    @wraps(func)
    def wrapped(*args: ParamT.args, **kwargs: ParamT.kwargs) -> ReturnT:
        val = func(*args, **kwargs)
        if isinstance(val, QuerySet):
            raise AssertionError(
                f"@cache_with_key {func.__qualname__} returned a QuerySet; "
                f"materialize (e.g. list(qs)) before returning."
            )
        return val

    return wrapped


def cache_with_key(
    keyfunc: Callable[ParamT, str],
    cache_name: str | None = None,
    timeout: int | None = None,
    pickled_tupled: bool = True,
) -> Callable[[Callable[ParamT, ReturnT]], Callable[ParamT, ReturnT]]:
    """Decorator which applies Django caching to a function.

    Decorator argument is a function which computes a cache key
    from the original function's arguments.  You are responsible
    for avoiding collisions with other uses of this decorator or
    other uses of caching."""

    def decorator(func: Callable[ParamT, ReturnT]) -> Callable[ParamT, ReturnT]:
        if settings.TEST_SUITE or settings.DEBUG:
            checked = _no_queryset_returns(func)
        else:
            checked = func  # nocoverage

        @wraps(func)
        def func_with_caching(*args: ParamT.args, **kwargs: ParamT.kwargs) -> ReturnT:
            key = keyfunc(*args, **kwargs)

            try:
                validate_cache_key(KEY_PREFIX + key)
            except InvalidCacheKeyError:
                stack_trace = traceback.format_exc()
                log_invalid_cache_keys(stack_trace, [key])
                return checked(*args, **kwargs)

            return read_through_cache(
                key,
                lambda: checked(*args, **kwargs),
                cache_name=cache_name,
                timeout=timeout,
                pickled_tupled=pickled_tupled,
            )

        return func_with_caching

    return decorator


class InvalidCacheKeyError(Exception):
    pass


def log_invalid_cache_keys(stack_trace: str, key: list[str]) -> None:
    logger.warning(
        "Invalid cache key used: %s\nStack trace: %s\n",
        key,
        stack_trace,
    )


def validate_cache_key(key: str, auto_prepend_prefix: bool = True) -> None:
    if auto_prepend_prefix and not key.startswith(KEY_PREFIX):
        key = KEY_PREFIX + key

    # Theoretically memcached can handle non-ascii characters
    # and only "control" characters are strictly disallowed, see:
    # https://github.com/memcached/memcached/blob/master/doc/protocol.txt
    # However, limiting the characters we allow in keys simiplifies things,
    # and anyway we use a hash function when forming some keys to ensure
    # the resulting keys fit the regex.
    # The regex checks "all characters between ! and ~ in the ascii table",
    # which happens to be the set of all "nice" ascii characters.
    if _VALID_CACHE_KEY_RE.fullmatch(key) is None:
        raise InvalidCacheKeyError("Invalid characters in the cache key: " + key)
    if len(key) > MEMCACHED_MAX_KEY_LENGTH:
        raise InvalidCacheKeyError(f"Cache key too long: {key} Length: {len(key)}")


def _get_buffer(cache_name: str | None) -> CacheInvalidationBuffer:
    buffer = get_buffer()
    assert cache_name is None or not buffer.in_transaction(), (
        "The transaction buffer is keyed by cache key alone and flushes to the default cache"
    )
    return buffer


def _is_buffered_fill(op: PendingOp) -> bool:
    return op[0] == "set" and op[3] != 0


def _revalidate_buffered_fill(
    key: str, op: PendingOp, current: tuple[Any, int | None]
) -> tuple[Any, int | None]:
    """What a read of `key` sees, given this transaction's buffered fill
    of it and what memcached holds for it now.

    A fill is a claim on the slot, not a write this transaction made, so
    it is only good while memcached still holds the sentinel we claimed
    the slot with.  If so, serve the buffered value.  Otherwise another
    process has invalidated the key since: forget the fill, whose cas at
    commit would fail anyway, and report what memcached holds.
    """
    global _cache_fill_won, _cache_fill_race_detected

    _, val, _, mc_cas_id = op
    if current[1] == mc_cas_id:
        return val, 0
    get_buffer().discard(key)
    if not isinstance(val, _CacheFillSentinel):
        # This fill was counted as won when its cas was buffered.
        _cache_fill_won -= 1
        _cache_fill_race_detected += 1
    return current


def cache_set(
    key: str,
    val: Any,
    cache_name: str | None = None,
    timeout: int | None = None,
    pickled_tupled: bool = True,
) -> None:
    final_key = KEY_PREFIX + key
    validate_cache_key(final_key)
    if pickled_tupled:
        val = (val,)
    buffer = _get_buffer(cache_name)
    if buffer.in_transaction():
        # Defer to commit-time so that a rollback leaves memcached
        # untouched.  The buffered value is also returned to subsequent
        # reads in the same transaction (read-your-writes).
        buffer.record_set(key, val, timeout)
        return

    remote_cache_stats_start()
    cache_backend = get_cache_backend(cache_name)
    try:
        cache_backend.set(final_key, val, timeout=timeout)
    except MemcachedException:
        logger.exception("Error while storing to cache")
    remote_cache_stats_finish()


def cache_get(key: str, cache_name: str | None = None) -> Any:
    op = _get_buffer(cache_name).lookup(key)
    if op is not None and not _is_buffered_fill(op):
        kind, val, _, _ = op
        return None if kind == "delete" else val
    final_key = KEY_PREFIX + key
    validate_cache_key(final_key)

    remote_cache_stats_start()
    cache_backend = get_cache_backend(cache_name)
    if op is not None:
        ret, _ = _revalidate_buffered_fill(key, op, _backend_gets(cache_backend, final_key))
    else:
        ret = cache_backend.get(final_key)
    remote_cache_stats_finish()
    if isinstance(ret, _CacheMarker):
        return None
    return ret


def cache_get_many(keys: list[str], cache_name: str | None = None) -> dict[str, Any]:
    if any(_is_buffered_fill(op) for op in map(_get_buffer(cache_name).lookup, keys) if op):
        # Revalidating a buffered fill takes its cas id.
        with_cas = cache_gets_many(keys, cache_name)
        return {key: val for key, (val, _) in with_cas.items() if not isinstance(val, _CacheMarker)}

    buffer = get_buffer()
    result: dict[str, Any] = {}
    remaining: list[str] = []
    for key in keys:
        op = buffer.lookup(key)
        if op is None:
            remaining.append(key)
            continue
        kind, val, _, _ = op
        if kind == "set":
            result[key] = val
        # 'delete': treated as a miss; don't fall through to memcached,
        # since the buffered op overrides what memcached holds.
    if remaining:
        final_keys = [KEY_PREFIX + key for key in remaining]
        for fk in final_keys:
            validate_cache_key(fk)
        remote_cache_stats_start()
        raw = get_cache_backend(cache_name).get_many(final_keys)
        remote_cache_stats_finish()
        for fk, val in raw.items():
            if isinstance(val, _CacheMarker):
                continue
            result[fk.removeprefix(KEY_PREFIX)] = val
    return result


def cache_set_many(
    items: dict[str, Any],
    cache_name: str | None = None,
    timeout: int | None = None,
) -> None:
    new_items = {}
    for key, item in items.items():
        new_key = KEY_PREFIX + key
        validate_cache_key(new_key)
        new_items[new_key] = item
    buffer = _get_buffer(cache_name)
    if buffer.in_transaction():
        for key, val in items.items():
            buffer.record_set(key, val, timeout)
        return
    remote_cache_stats_start()
    try:
        get_cache_backend(cache_name).set_many(new_items, timeout=timeout)
    except MemcachedException:
        logger.exception("Error while storing to cache")
    remote_cache_stats_finish()


def cache_delete(key: str, cache_name: str | None = None) -> None:
    cache_delete_many([key], cache_name)


def cache_delete_many(items: Iterable[str], cache_name: str | None = None) -> None:
    items_list = list(items)
    buffer = _get_buffer(cache_name)
    if buffer.in_transaction():
        # Defer the invalidation to commit-time so that a rollback
        # leaves memcached untouched.  Within this transaction, reads of
        # the buffered key are forced to miss (see cache_get / cache_gets).
        for key in items_list:
            validate_cache_key(KEY_PREFIX + key)
            buffer.record_delete(key)
        return
    _do_cache_delete_many(items_list, cache_name)


def _do_cache_delete_many(items: list[str], cache_name: str | None) -> None:
    remote_cache_stats_start()
    keys = iter(e[0] + e[1] for e in product(get_all_cache_key_prefixes(), items))
    while True:
        batch = tuple(islice(keys, 10000))
        if not batch:
            break
        for key in batch:
            validate_cache_key(key, auto_prepend_prefix=False)
        try:
            get_cache_backend(cache_name).set_many(
                dict.fromkeys(batch, _CACHE_TOMBSTONE), timeout=CACHE_TOMBSTONE_TIMEOUT
            )
        except MemcachedException:
            # Log rather than raise, like the set paths: the buffered
            # flush runs from an on_commit hook, where an exception
            # would fail the already-committed request and abort the
            # hooks queued behind it.
            logger.exception("Error while deleting from cache")
    remote_cache_stats_finish()


def _flush_buffered_ops(ops: dict[str, PendingOp]) -> None:
    """Apply a committed-frame's merged ops to memcached.

    Called by the cache_invalidation_buffer module's Atomic exit hook
    when the outermost atomic block commits.  Sets and deletes go
    out as pipelined batches; sets are split into:

      * write-through (mc_cas_id == 0) -- flushed via unconditional
        set_many, grouped by timeout.
      * fills (mc_cas_id != 0) -- flushed via cas-conditional
        cas_multi keyed on the captured memcached cas_id, grouped by
        timeout.  cas failures (a concurrent invalidation landed on
        the slot during this transaction) silently leave memcached
        alone, preserving the other writer's intent.
    """
    global _cache_fill_won, _cache_fill_race_detected

    deletes: list[str] = []
    write_through_by_timeout: dict[int | None, dict[str, Any]] = {}
    fills_by_timeout: dict[int | None, dict[str, tuple[Any, int]]] = {}
    for key, (kind, val_bytes, timeout, mc_cas_id) in ops.items():
        if kind == "delete":
            deletes.append(key)
            continue
        assert kind == "set"
        # The buffer stores 'set' values as pickled bytes (see
        # cache_invalidation_buffer.record_set); unpickle here so we
        # can detect the sentinel and so set_many sees a Python value.
        # bmemcached's serialize() auto-pickles non-bytes values on
        # the way out, so we cannot skip the re-pickle by passing
        # raw bytes -- that would set the wrong flag for other readers.
        val = pickle.loads(val_bytes)  # noqa: S301
        if isinstance(val, _CacheFillSentinel):
            # A read-through fill claimed the slot via cache_add, but
            # neither the matching cache_cas nor a release of the
            # claim followed.  The sentinel is already in memcached --
            # don't re-cas it; let it expire on its short TTL so a
            # future reader can refill normally.
            continue
        if mc_cas_id == 0:
            write_through_by_timeout.setdefault(timeout, {})[key] = val
        else:
            fills_by_timeout.setdefault(timeout, {})[key] = (val, mc_cas_id)

    if deletes:
        _do_cache_delete_many(deletes, cache_name=None)
    for timeout, items in write_through_by_timeout.items():
        cache_set_many(items, timeout=timeout)
    for timeout, items_with_cas in fills_by_timeout.items():
        committed = cache_cas_many(items_with_cas, timeout=timeout)
        # These fills were counted as won when their cas was buffered.
        lost = len(items_with_cas) - len(committed)
        _cache_fill_won -= lost
        _cache_fill_race_detected += lost


class _CacheMarker:
    """Base for the placeholders the cache layer stores in a slot in place
    of a value.  cache_get and cache_get_many hide them from callers, so
    a slot holding one reads as a miss; the read-through helpers inspect
    them via cache_gets and cache_gets_many.
    """

    __slots__ = ()


def _get_cache_fill_sentinel() -> "_CacheFillSentinel":
    return _CACHE_FILL_SENTINEL


class _CacheFillSentinel(_CacheMarker):
    """Marker stored during a read-through fill to detect concurrent invalidation.

    read_through_cache() writes this value via add(get_cas=True), keeps the
    cas id memcached returns, and later cas-commits the fetched value with
    that cas id.  If a writer's delete() (or any other write) intervenes,
    the slot's cas changes, and the cas-commit fails atomically -- so the
    (potentially stale) value is not cached.  The cas id is the ownership
    token; the sentinel value just needs to be a non-collidable placeholder.

    The sentinel pickles to a stable singleton via _get_cache_fill_sentinel
    so identity / isinstance checks work after a memcached round-trip.
    """

    __slots__ = ()

    @override
    def __reduce__(self) -> tuple[Any, tuple[Any, ...]]:
        return (_get_cache_fill_sentinel, ())


_CACHE_FILL_SENTINEL = _CacheFillSentinel()


# Lifetime of the sentinel slot during a fill.  Must exceed any plausible
# DB fetch; short enough that a crashed filler doesn't block the key for long.
CACHE_FILL_SENTINEL_TIMEOUT = 30


def _get_cache_tombstone() -> "_CacheTombstone":
    return _CACHE_TOMBSTONE


class _CacheTombstone(_CacheMarker):
    """What cache_delete leaves in a slot, for CACHE_TOMBSTONE_TIMEOUT.

    A plain memcached delete would leave the slot empty, and an empty
    slot tells a reader nothing about when it was emptied.  The
    tombstone records that the key was invalidated recently.

    A reader that fills a slot holding a tombstone claims it with a cas
    against the tombstone's cas id, as it would add() into an empty
    slot.

    A reader inside repeatable_read_atomic leaves a tombstoned slot
    alone until its snapshot ends; see _snapshot_fill_allowed.

    Like the sentinel, the tombstone pickles to a stable singleton.
    Tombstones are written under every deployment's key prefix, so
    processes running other versions of the code unpickle them, by the
    name of _get_cache_tombstone.
    """

    __slots__ = ()

    @override
    def __reduce__(self) -> tuple[Any, tuple[Any, ...]]:
        return (_get_cache_tombstone, ())


_CACHE_TOMBSTONE = _CacheTombstone()


# Lifetime of a tombstone.
CACHE_TOMBSTONE_TIMEOUT = 60

# Memcached counts an item's lifetime in whole seconds of its own
# clock, starting from the second in which the item was stored.  An
# item can thus expire up to this long before its timeout.
MEMCACHED_EXPIRY_GRANULARITY = 1

# How old a repeatable_read_atomic transaction may be and still fill an
# empty slot.  A tombstone written after the transaction's snapshot was
# taken outlasts a transaction of this age, so one that finds the slot
# empty knows there was none.  The limit is well under the tombstone's
# lifetime because of the sentinel's lifetime; see below.
SNAPSHOT_FILL_MAX_AGE = 25

# A filler that claims a tombstoned slot and then dies leaves a sentinel
# that expires into an empty slot, sooner than the tombstone would have.
# That is safe only if every transaction young enough to trust an empty
# slot began after the sentinel was written, so the sentinel has to
# outlast such a transaction even when it expires early.
assert CACHE_FILL_SENTINEL_TIMEOUT - MEMCACHED_EXPIRY_GRANULARITY > SNAPSHOT_FILL_MAX_AGE


def _snapshot_fill_allowed(*, found_tombstone: bool) -> bool:
    """Whether a reader may fill the slot it just missed on.

    Outside repeatable_read_atomic, always.  Inside it, the reader's
    database reads come from a snapshot that may predate a concurrent
    commit, so the value it would cache may already have been
    invalidated:

      * A tombstone shows that the key was invalidated recently,
        perhaps after the snapshot was taken.  Never fill over one.
      * An empty slot shows nothing.  Fill it only while the
        transaction is younger than SNAPSHOT_FILL_MAX_AGE.

    A caller that may not fill over a tombstone defers the fill with
    _defer_snapshot_fill instead.  No other snapshot reader can fill
    that slot either, until the tombstone expires.  An empty slot
    needs no deferred fill, as the next reader with a young enough
    transaction fills it, and deferring one would make a request that
    has already run for SNAPSHOT_FILL_MAX_AGE fetch its misses twice.
    """
    context = get_repeatable_read_context()
    if context is None:
        return True
    if found_tombstone:
        return False
    return context.age() <= SNAPSHOT_FILL_MAX_AGE


def _defer_snapshot_fill(fill: Callable[[], object]) -> None:
    """Run `fill` once the current repeatable_read_atomic transaction
    has ended.  Outside the snapshot, its database read is current, and
    it fills the slot as any other reader would."""
    context = get_repeatable_read_context()
    assert context is not None
    context.defer_fill(fill)


def _backend_gets(backend: BaseCache, pre_make_key: str) -> tuple[Any, int | None]:
    """Memcached gets(); returns (None, None) on miss."""
    if hasattr(backend, "gets"):
        return backend.gets(pre_make_key)
    raw_key = backend.make_key(pre_make_key)
    return backend._cache.gets(raw_key)  # type: ignore[attr-defined] # not in stubs


def _backend_cas(
    backend: BaseCache, pre_make_key: str, value: Any, cas_id: int, timeout: int | None
) -> bool:
    """Memcached cas(): conditional set keyed on a matching cas_token."""
    if hasattr(backend, "cas"):
        return backend.cas(pre_make_key, value, cas_id, timeout)
    raw_key = backend.make_key(pre_make_key)
    return backend._cache.cas(  # type: ignore[attr-defined] # not in stubs
        raw_key, value, cas_id, backend.get_backend_timeout(timeout)
    )


def _backend_add(
    backend: BaseCache, pre_make_key: str, value: Any, timeout: int | None, expected_cas: int
) -> tuple[bool, int | None]:
    """Claim a slot; returns the new cas id on success.  With expected_cas
    of 0 this is memcached add(), which succeeds only if the slot is
    empty.  Otherwise it is a cas() against that id, which succeeds only
    if the slot still holds it; that claims a slot holding a tombstone."""
    if hasattr(backend, "add_cas"):
        return backend.add_cas(pre_make_key, value, timeout=timeout, expected_cas=expected_cas)
    if expected_cas == 0:
        raw_key = backend.make_key(pre_make_key)
        return backend._cache.add(  # type: ignore[attr-defined] # not in stubs
            raw_key, value, backend.get_backend_timeout(timeout), get_cas=True
        )
    # bmemcached's cas() doesn't return the new cas id; set_multi_cas does.
    added = _backend_add_multi(
        backend, {pre_make_key: value}, timeout, {pre_make_key: expected_cas}
    )
    return (True, added[pre_make_key]) if pre_make_key in added else (False, None)


def _backend_gets_multi(backend: BaseCache, pre_make_keys: list[str]) -> dict[str, tuple[Any, int]]:
    """Pipelined gets across N keys in one round-trip; absent keys are omitted."""
    if hasattr(backend, "gets_multi"):
        return backend.gets_multi(pre_make_keys)
    raw_to_orig = {backend.make_key(k): k for k in pre_make_keys}
    raw = backend._cache.get_multi(  # type: ignore[attr-defined] # not in stubs
        list(raw_to_orig), get_cas=True
    )
    return {raw_to_orig[rk]: (val, cas) for rk, (val, cas) in raw.items()}


def _backend_add_multi(
    backend: BaseCache, items: dict[str, Any], timeout: int | None, expected_cas: dict[str, int]
) -> dict[str, int]:
    """Pipelined claim across N keys; returns the new cas id of each
    successful claim.  Keys absent from expected_cas are claimed with
    add; the rest with a cas against the given id."""
    if hasattr(backend, "add_multi_cas"):
        return backend.add_multi_cas(items, timeout=timeout, expected_cas=expected_cas)
    raw_to_orig = {backend.make_key(k): k for k in items}
    # bmemcached.set_multi_cas issues a pipelined add for a (key, 0)
    # mapping and a cas-conditional set otherwise.  It returns the new
    # cas id of each key, or None where the add or cas failed.
    raw_mappings = {(rk, expected_cas.get(k, 0)): items[k] for rk, k in raw_to_orig.items()}
    raw_result: dict[str, int | None] = backend._cache.set_multi_cas(  # type: ignore[attr-defined] # not in stubs
        raw_mappings, backend.get_backend_timeout(timeout)
    )
    return {raw_to_orig[rk]: cas for rk, cas in raw_result.items() if cas is not None}


def _backend_cas_multi(
    backend: BaseCache, items_with_cas: dict[str, tuple[Any, int]], timeout: int | None
) -> set[str]:
    """Pipelined cas across N keys; returns keys whose set committed."""
    if hasattr(backend, "cas_multi"):
        return backend.cas_multi(items_with_cas, timeout=timeout)
    raw_to_orig = {backend.make_key(k): k for k in items_with_cas}
    # bmemcached.set_multi treats a (key, cas != 0) mapping as a pipelined setq
    # with the CAS field set, matching a single-key cas() call.
    raw_mappings = {
        (rk, items_with_cas[raw_to_orig[rk]][1]): items_with_cas[raw_to_orig[rk]][0]
        for rk in raw_to_orig
    }
    failed_raw = backend._cache.set_multi(  # type: ignore[attr-defined] # not in stubs
        raw_mappings, backend.get_backend_timeout(timeout)
    )
    failed_orig = {
        raw_to_orig[entry[0] if isinstance(entry, tuple) else entry] for entry in failed_raw
    }
    return set(items_with_cas) - failed_orig


def cache_gets(key: str, cache_name: str | None = None) -> tuple[Any, int | None]:
    op = _get_buffer(cache_name).lookup(key)
    if op is not None and not _is_buffered_fill(op):
        kind, val, _, _ = op
        if kind == "delete":
            return None, None
        # Buffered 'set' from cache_set: read-your-writes for this tx.
        # A buffered value has no cas id of its own; return 0 as a
        # placeholder.
        return val, 0
    final_key = KEY_PREFIX + key
    validate_cache_key(final_key)

    remote_cache_stats_start()
    ret = _backend_gets(get_cache_backend(cache_name), final_key)
    remote_cache_stats_finish()
    if op is not None:
        return _revalidate_buffered_fill(key, op, ret)
    return ret


def cache_add(
    key: str, val: Any, timeout: int, cache_name: str | None = None, *, expected_cas: int = 0
) -> tuple[bool, int | None]:
    """Claim a slot, returning the cas id of the just-written value.

    With the default expected_cas of 0 this is add-if-absent.  Passing
    the cas id of a tombstone found in the slot claims the slot in
    place of the tombstone instead.  On success returns (True, cas_id);
    on failure (the slot is occupied, or its cas id no longer matches)
    returns (False, None).  The cas id can be passed to a later
    cache_cas() to write conditionally on the value still being ours.

    Inside a transaction we still hit memcached -- cache_add writes the
    sentinel directly so it claims the slot from other connections via
    memcached's own CAS, and we capture memcached's cas_id for the
    matching cache_cas to flush against at commit.  See
    cache_invalidation_buffer for the full semantics.
    """
    final_key = KEY_PREFIX + key
    validate_cache_key(final_key)

    buffer = _get_buffer(cache_name)
    if buffer.in_transaction() and buffer.lookup(key) is not None:
        # The slot already has a buffered op from this transaction.  For
        # a fill or cache_set, refuse the same way memcached's own add
        # would.  For a cache_delete (e.g. a post_save invalidation
        # followed by a @cache_with_key lookup of the same row), the
        # delete must win at commit: a fill from this transaction's
        # pre-commit view could otherwise outlive the invalidation.
        # Refusing makes the caller serve the DB value without caching.
        return False, None

    remote_cache_stats_start()
    try:
        added, cas_id = _backend_add(
            get_cache_backend(cache_name), final_key, val, timeout, expected_cas
        )
    except MemcachedException:
        logger.exception("Error while storing to cache")
        added, cas_id = False, None
    remote_cache_stats_finish()
    if added and buffer.in_transaction():
        # Stash the captured memcached cas_id alongside the sentinel; the
        # matching cache_cas updates this entry to the fetched value, and
        # the commit-time flush issues a cas-conditional set keyed on
        # mc_cas_id so we don't clobber a concurrent invalidation.
        assert cas_id is not None
        buffer.record_set(key, val, timeout, mc_cas_id=cas_id)
    return added, cas_id


def cache_cas(
    key: str,
    val: Any,
    cas_id: int,
    timeout: int | None = None,
    cache_name: str | None = None,
) -> bool:
    final_key = KEY_PREFIX + key
    validate_cache_key(final_key)

    buffer = _get_buffer(cache_name)
    if buffer.in_transaction():
        # CAS in the buffer: succeed iff the slot still holds the
        # sentinel cache_add stashed under this mc_cas_id.  A buffered
        # delete or a buffered cache_set would have overwritten the
        # entry with mc_cas_id=0 and we'd correctly fail.  The cas
        # only updates the buffer; memcached gets the value at commit
        # via the cas-conditional flush keyed on the same mc_cas_id.
        op = buffer.lookup(key)
        if op is None or op[0] != "set" or op[3] != cas_id:
            return False
        buffer.record_set(key, val, timeout, mc_cas_id=cas_id)
        return True

    remote_cache_stats_start()
    try:
        ok = _backend_cas(get_cache_backend(cache_name), final_key, val, cas_id, timeout)
    except MemcachedException:
        logger.exception("Error while storing to cache")
        ok = False
    remote_cache_stats_finish()
    return ok


def cache_release_claim(key: str, cas_id: int, cache_name: str | None = None) -> None:
    """Give up a claim made with cache_add(), if the slot still holds it.

    The slot is left holding a tombstone rather than empty.  The claim
    may itself have replaced a tombstone, and the slot must go on
    showing that it was recently emptied.
    """
    cache_release_claims({key: cas_id}, cache_name=cache_name)


def cache_gets_many(keys: list[str], cache_name: str | None = None) -> dict[str, tuple[Any, int]]:
    """Pipelined gets_many returning (value, cas_id) for each present key."""
    buffer = _get_buffer(cache_name)
    result: dict[str, tuple[Any, int]] = {}
    remaining: list[str] = []
    fills: dict[str, PendingOp] = {}
    for key in keys:
        op = buffer.lookup(key)
        if op is None:
            remaining.append(key)
            continue
        if _is_buffered_fill(op):
            remaining.append(key)
            fills[key] = op
            continue
        kind, val, _, _ = op
        if kind == "set":
            result[key] = (val, 0)
        # 'delete': skip; this transaction's view is "key absent".
    if remaining:
        final_keys = [KEY_PREFIX + k for k in remaining]
        for fk in final_keys:
            validate_cache_key(fk)
        remote_cache_stats_start()
        raw = _backend_gets_multi(get_cache_backend(cache_name), final_keys)
        remote_cache_stats_finish()
        for fk, v in raw.items():
            result[fk.removeprefix(KEY_PREFIX)] = v
        for key, op in fills.items():
            val, cas_id = _revalidate_buffered_fill(key, op, result.get(key, (None, None)))
            if cas_id is None:
                result.pop(key, None)
            else:
                result[key] = (val, cas_id)
    return result


def cache_add_many(
    items: dict[str, Any],
    timeout: int,
    cache_name: str | None = None,
    *,
    expected_cas: dict[str, int] | None = None,
) -> dict[str, int]:
    """Pipelined cache_add returning the new cas id for each successful
    claim.  expected_cas maps each key whose slot holds a tombstone to
    the tombstone's cas id; other keys are added only if absent.

    Like cache_add, the memcached add hits the server even inside a
    transaction so the sentinel claims slots from other connections;
    successful adds are also recorded in the buffer (with the captured
    memcached cas_id) so the matching cache_cas_many can flush against
    them at commit.
    """
    final_items = {KEY_PREFIX + k: v for k, v in items.items()}
    for fk in final_items:
        validate_cache_key(fk)

    buffer = _get_buffer(cache_name)
    if buffer.in_transaction():
        # Drop keys with any buffered op in this transaction, the same
        # way cache_add would refuse them.
        eligible_items = {k: v for k, v in items.items() if buffer.lookup(k) is None}
        eligible_final_items = {KEY_PREFIX + k: v for k, v in eligible_items.items()}
    else:
        eligible_items = items
        eligible_final_items = final_items

    remote_cache_stats_start()
    try:
        added_raw = _backend_add_multi(
            get_cache_backend(cache_name),
            eligible_final_items,
            timeout,
            {KEY_PREFIX + k: cas for k, cas in (expected_cas or {}).items()},
        )
    except MemcachedException:
        logger.exception("Error while storing to cache")
        added_raw = {}
    remote_cache_stats_finish()
    added = {fk.removeprefix(KEY_PREFIX): cas for fk, cas in added_raw.items()}
    if buffer.in_transaction():
        for k, cas_id in added.items():
            buffer.record_set(k, eligible_items[k], timeout, mc_cas_id=cas_id)
    return added


def cache_cas_many(
    items_with_cas: dict[str, tuple[Any, int]],
    timeout: int | None = None,
    cache_name: str | None = None,
) -> set[str]:
    """Pipelined cas_many.  Returns the keys where the conditional set committed."""
    final_items = {KEY_PREFIX + k: v for k, v in items_with_cas.items()}
    for fk in final_items:
        validate_cache_key(fk)

    buffer = _get_buffer(cache_name)
    if buffer.in_transaction():
        # CAS in the buffer: per-key, succeed iff the slot still holds
        # the sentinel cache_add_many stashed under this mc_cas_id.  See
        # cache_cas for the single-key form.
        committed: set[str] = set()
        for key, (val, cas_id) in items_with_cas.items():
            op = buffer.lookup(key)
            if op is None or op[0] != "set" or op[3] != cas_id:
                continue
            buffer.record_set(key, val, timeout, mc_cas_id=cas_id)
            committed.add(key)
        return committed

    remote_cache_stats_start()
    try:
        committed_raw = _backend_cas_multi(get_cache_backend(cache_name), final_items, timeout)
    except MemcachedException:
        logger.exception("Error while storing to cache")
        committed_raw = set()
    remote_cache_stats_finish()
    return {fk.removeprefix(KEY_PREFIX) for fk in committed_raw}


def cache_release_claims(cas_ids: dict[str, int], cache_name: str | None = None) -> None:
    """Pipelined cache_release_claim."""
    buffer = _get_buffer(cache_name)
    final_items: dict[str, tuple[Any, int]] = {}
    for key, cas_id in cas_ids.items():
        final_key = KEY_PREFIX + key
        validate_cache_key(final_key)
        op = buffer.lookup(key)
        if op is not None and op[0] == "set" and op[3] == cas_id:
            # The claim is also buffered, for a cas at commit that will
            # now never be wanted.
            buffer.discard(key)
        final_items[final_key] = (_CACHE_TOMBSTONE, cas_id)
    if not final_items:
        return

    remote_cache_stats_start()
    try:
        _backend_cas_multi(get_cache_backend(cache_name), final_items, CACHE_TOMBSTONE_TIMEOUT)
    except MemcachedException:
        logger.exception("Error while storing to cache")
    remote_cache_stats_finish()


def read_through_cache(
    key: str,
    fetcher: Callable[[], ReturnT],
    *,
    cache_name: str | None = None,
    timeout: int | None = None,
    pickled_tupled: bool = True,
) -> ReturnT:
    """Fetch a value through the cache, mark-then-fill to avoid stale writes.

    On miss, we claim the fill slot with the _CACHE_FILL_SENTINEL via add(),
    which gives us back the cas id of the just-added sentinel.  After the
    DB fetch we cas-commit the value with that cas id; the cas succeeds
    only if the slot has not been touched since (same value, same cas id).
    A writer's delete() during the fetch -- or a delete followed by another
    reader's add of their own sentinel -- changes the slot's cas, so the
    cas-commit fails atomically and the (possibly stale) value is not
    cached.  Callers that lose the initial add race -- or that see an
    existing sentinel -- fall back to the DB directly and do not write to
    the cache.

    A slot that holds a tombstone is a miss too.  We claim it with a cas
    against the tombstone's cas id, in place of the add().

    If the fetcher raises, the claim is released -- provided the slot
    still holds our sentinel -- and the exception propagates.

    When pickled_tupled=True (the default), the value is wrapped in a
    1-tuple on write and unwrapped on read, so that a cached None is
    distinguishable from a missing key.  Setting pickled_tupled=False
    skips the wrap (and the pickle it would force) -- a performance
    optimization, reasonable when the value is a string or bytes that
    cannot be None.  The sentinel class is separate, so
    isinstance(val, _CacheFillSentinel) reliably distinguishes it from
    any wrapped real value.
    """
    global _cache_fill_hit, _cache_fill_won, _cache_fill_race_detected
    global _cache_fill_claim_lost, _cache_fill_saw_sentinel, _cache_fill_snapshot_stale

    val, cas_id = cache_gets(key, cache_name=cache_name)

    if isinstance(val, _CacheFillSentinel):
        _cache_fill_saw_sentinel += 1
        return fetcher()
    expected_cas = 0
    if isinstance(val, _CacheTombstone):
        if not _snapshot_fill_allowed(found_tombstone=True):
            _cache_fill_snapshot_stale += 1
            value = fetcher()
            # Queued only now, so that a fetch that fails is not
            # repeated after the transaction.
            _defer_snapshot_fill(
                lambda: read_through_cache(
                    key,
                    fetcher,
                    cache_name=cache_name,
                    timeout=timeout,
                    pickled_tupled=pickled_tupled,
                )
            )
            return value
        # Claim the slot in place of the tombstone.
        assert cas_id is not None
        expected_cas = cas_id
    elif val is not None:
        _cache_fill_hit += 1
        return val[0] if pickled_tupled else val
    elif not _snapshot_fill_allowed(found_tombstone=False):
        # Deliberately not deferred; see _snapshot_fill_allowed.
        _cache_fill_snapshot_stale += 1
        return fetcher()

    # Genuine miss.  Claim the fill; the cas id we get back is our
    # ownership token for the subsequent cas-commit.
    claimed, our_cas = cache_add(
        key,
        _CACHE_FILL_SENTINEL,
        CACHE_FILL_SENTINEL_TIMEOUT,
        cache_name=cache_name,
        expected_cas=expected_cas,
    )
    if not claimed:
        _cache_fill_claim_lost += 1
        return fetcher()
    assert our_cas is not None

    try:
        value = fetcher()
    except Exception:
        # Give up our claim, so that the key is not left uncacheable
        # until the sentinel expires.
        cache_release_claim(key, our_cas, cache_name=cache_name)
        raise

    payload: Any = (value,) if pickled_tupled else value
    if cache_cas(key, payload, our_cas, timeout=timeout, cache_name=cache_name):
        _cache_fill_won += 1
    else:
        _cache_fill_race_detected += 1
    return value


# Generic_bulk_cached fetch and its helpers.  We start with declaring
# a few type variables that help define its interface.

# Type for the cache's keys; will typically be int or str.
ObjKT = TypeVar("ObjKT")

# Type for items to be fetched from the database (e.g. a Django model object)
ItemT = TypeVar("ItemT")

# Type for items to be stored in the cache (e.g. a dictionary serialization).
# Will equal ItemT unless a cache_transformer is specified.
CacheItemT = TypeVar("CacheItemT")

# Type for compressed items for storage in the cache.  For
# serializable objects, will be the object; if encoded, bytes.
CompressedItemT = TypeVar("CompressedItemT")


# Required arguments are as follows:
# * object_ids: The list of object ids to look up
# * cache_key_function: object_id => cache key
#   Every key it returns must pass validate_cache_key.  Unlike
#   cache_with_key, which logs an invalid key and falls back to the
#   database for that one lookup, an invalid key here fails the
#   whole fetch with InvalidCacheKeyError.
# * query_function: [object_ids] => [objects from database]
# * setter: Function to call before storing items to cache (e.g. compression)
# * extractor: Function to call on items returned from cache
#   (e.g. decompression).  Should be the inverse of the setter
#   function.
# * id_fetcher: Function mapping an object from database => object_id
#   (in case we're using a key more complex than obj.id)
# * cache_transformer: Function mapping an object from database =>
#   value for cache (in case the values that we're caching are some
#   function of the objects, not the objects themselves)
#
# With fill_only, only the keys that this call claims are queried, and
# the result omits every other key that missed.  This is for a caller
# that wants the cache filled, not the values.
def generic_bulk_cached_fetch(
    cache_key_function: Callable[[ObjKT], str],
    query_function: Callable[[list[ObjKT]], Iterable[ItemT]],
    object_ids: Sequence[ObjKT],
    *,
    extractor: Callable[[CompressedItemT], CacheItemT],
    setter: Callable[[CacheItemT], CompressedItemT],
    id_fetcher: Callable[[ItemT], ObjKT],
    cache_transformer: Callable[[ItemT], CacheItemT],
    pickled_tupled: bool = True,
    fill_only: bool = False,
) -> dict[ObjKT, CacheItemT]:
    if len(object_ids) == 0:
        # Nothing to fetch.
        return {}

    if pickled_tupled:
        return generic_bulk_cached_fetch(
            cache_key_function,
            query_function,
            object_ids,
            extractor=lambda val: extractor(val[0]),
            setter=lambda val: (setter(val),),
            id_fetcher=id_fetcher,
            cache_transformer=cache_transformer,
            pickled_tupled=False,
            fill_only=fill_only,
        )

    global _cache_fill_hit, _cache_fill_won, _cache_fill_race_detected
    global _cache_fill_claim_lost, _cache_fill_saw_sentinel, _cache_fill_snapshot_stale

    cache_keys: dict[ObjKT, str] = {oid: cache_key_function(oid) for oid in object_ids}

    # Initial read: one pipelined round-trip returning (value, cas_id) for every
    # present key.
    initial = cache_gets_many(list(cache_keys.values()))

    # Drop sentinel entries -- a concurrent filler has written a sentinel we
    # should not return to this caller.  These keys are treated as misses; our
    # own add() below will fail, and we'll return the DB value without caching.
    # Tombstones are misses too, claimed below in place of the tombstone
    # via its cas id -- unless we are reading from a snapshot, in which
    # case the fill waits until the snapshot ends.
    cached_objects: dict[str, CacheItemT] = {}
    expected_cas: dict[str, int] = {}
    unfillable: set[str] = set()
    for key, (val, cas) in initial.items():
        if isinstance(val, _CacheFillSentinel):
            _cache_fill_saw_sentinel += 1
            continue
        if isinstance(val, _CacheTombstone):
            if _snapshot_fill_allowed(found_tombstone=True):
                expected_cas[key] = cas
            else:
                _cache_fill_snapshot_stale += 1
                unfillable.add(key)
            continue
        cached_objects[key] = extractor(val)
    _cache_fill_hit += len(cached_objects)

    needed: list[tuple[ObjKT, str]] = [
        (oid, key) for oid, key in cache_keys.items() if key not in cached_objects
    ]

    # Try to claim every missed key with the sentinel in a pipelined add_multi;
    # we get back the new cas id for each successful add, which is our
    # ownership token for the subsequent cas-commit.  Keys where we lose the
    # add fell to another reader or already have a real value, and we won't
    # write them.
    owned_cas_ids: dict[str, int] = {}
    if needed:
        to_claim = {key: _CACHE_FILL_SENTINEL for _, key in needed if key not in unfillable}
        if to_claim and not _snapshot_fill_allowed(found_tombstone=False):
            # Deliberately not deferred; see _snapshot_fill_allowed.
            _cache_fill_snapshot_stale += len(to_claim)
            to_claim = {}
        if to_claim:
            owned_cas_ids = cache_add_many(
                to_claim, CACHE_FILL_SENTINEL_TIMEOUT, expected_cas=expected_cas
            )
            _cache_fill_claim_lost += len(to_claim) - len(owned_cas_ids)

        # Collect values for pipelined cas writes.  Keys we don't own are still
        # returned to the caller but never cached.
        items_to_cas: dict[str, tuple[CompressedItemT, int]] = {}
        query_ids = [oid for oid, key in needed if not fill_only or key in owned_cas_ids]
        try:
            for obj in query_function(query_ids) if query_ids else []:
                key = cache_keys[id_fetcher(obj)]
                item = cache_transformer(obj)
                cached_objects[key] = item
                if key in owned_cas_ids:
                    items_to_cas[key] = (setter(item), owned_cas_ids[key])
        except Exception:
            cache_release_claims(owned_cas_ids)
            raise

        if unfillable:
            # Queued only now, so that a query that fails is not
            # repeated after the transaction.
            unfilled_ids = [oid for oid, key in needed if key in unfillable]
            _defer_snapshot_fill(
                lambda: generic_bulk_cached_fetch(
                    cache_key_function,
                    query_function,
                    unfilled_ids,
                    extractor=extractor,
                    setter=setter,
                    id_fetcher=id_fetcher,
                    cache_transformer=cache_transformer,
                    pickled_tupled=False,
                    fill_only=True,
                )
            )

        # Give up the claims on ids the query did not return.
        cache_release_claims(
            {key: cas for key, cas in owned_cas_ids.items() if key not in items_to_cas}
        )

        if items_to_cas:
            committed = cache_cas_many(items_to_cas)
            _cache_fill_won += len(committed)
            # cas failures == writer's delete() landed during our DB fetch.
            _cache_fill_race_detected += len(items_to_cas) - len(committed)

    return {oid: cached_objects[key] for oid, key in cache_keys.items() if key in cached_objects}


def bulk_cached_fetch(
    cache_key_function: Callable[[ObjKT], str],
    query_function: Callable[[list[ObjKT]], Iterable[ItemT]],
    object_ids: Sequence[ObjKT],
    *,
    id_fetcher: Callable[[ItemT], ObjKT],
) -> dict[ObjKT, ItemT]:
    return generic_bulk_cached_fetch(
        cache_key_function,
        query_function,
        object_ids,
        id_fetcher=id_fetcher,
        extractor=lambda obj: obj,
        setter=lambda obj: obj,
        cache_transformer=lambda obj: obj,
    )


def preview_url_cache_key(url: str) -> str:
    return f"preview_url:{hashlib.sha1(url.encode()).hexdigest()}"


def preview_url_unavailable_cache_key(url: str) -> str:
    return f"preview_url_unavailable:{hashlib.sha1(url.encode()).hexdigest()}"


def preview_draft_content_hash(content: str) -> str:
    return hashlib.sha1(content.encode()).hexdigest()


def pending_preview_draft_cache_key(user_profile_id: int, content_hash: str) -> str:
    return f"pending_preview_draft:{user_profile_id}:{content_hash}"


def latest_preview_draft_cache_key(user_profile_id: int) -> str:
    return f"latest_preview_draft:{user_profile_id}"


def display_recipient_cache_key(recipient_id: int) -> str:
    return f"display_recipient_dict:{recipient_id}"


def single_user_display_recipient_cache_key(user_id: int) -> str:
    return f"single_user_display_recipient:{user_id}"


def user_profile_by_email_realm_id_cache_key(email: str, realm_id: int) -> str:
    return f"user_profile:{hashlib.sha1(email.strip().encode()).hexdigest()}:{realm_id}"


def user_profile_by_email_realm_cache_key(email: str, realm: "Realm") -> str:
    return user_profile_by_email_realm_id_cache_key(email, realm.id)


def user_profile_delivery_email_cache_key(delivery_email: str, realm_id: int) -> str:
    return f"user_profile_by_delivery_email:{hashlib.sha1(delivery_email.strip().encode()).hexdigest()}:{realm_id}"


def bot_profile_cache_key(email: str, realm_id: int) -> str:
    return f"bot_profile:{hashlib.sha1(email.strip().encode()).hexdigest()}"


def user_profile_by_id_cache_key(user_profile_id: int) -> str:
    return f"user_profile_by_id:{user_profile_id}"


def user_profile_narrow_by_id_cache_key(user_profile_id: int) -> str:
    return f"user_profile_narrow_by_id:{user_profile_id}"


def user_profile_by_api_key_cache_key(api_key: str) -> str:
    return f"user_profile_by_api_key:{api_key}"


def get_cross_realm_dicts_key() -> str:
    emails = list(settings.CROSS_REALM_BOT_EMAILS)
    raw_key = ",".join(sorted(emails))
    digest = hashlib.sha1(raw_key.encode()).hexdigest()
    return f"get_cross_realm_dicts:{digest}"


realm_user_dict_fields: list[str] = [
    "id",
    "full_name",
    "email",
    "avatar_source",
    "avatar_version",
    "is_active",
    "role",
    "is_bot",
    "timezone",
    "date_joined",
    "bot_owner_id",
    "delivery_email",
    "bot_type",
    "long_term_idle",
    "email_address_visibility",
    "is_imported_stub",
    "is_deleted",
]


def realm_user_dicts_cache_key(realm_id: int) -> str:
    return f"realm_user_dicts:{realm_id}"


def get_muting_users_cache_key(muted_user_id: int) -> str:
    return f"muting_users_list:{muted_user_id}"


def get_realm_used_upload_space_cache_key(realm_id: int) -> str:
    return f"realm_used_upload_space:{realm_id}"


def get_realm_seat_count_cache_key(realm_id: int) -> str:
    return f"realm_seat_count:{realm_id}"


def active_user_ids_cache_key(realm_id: int) -> str:
    return f"active_user_ids:{realm_id}"


def active_non_guest_user_ids_cache_key(realm_id: int) -> str:
    return f"active_non_guest_user_ids:{realm_id}"


def active_guest_user_ids_cache_key(realm_id: int) -> str:
    return f"active_guest_user_ids:{realm_id}"


def get_realm_system_groups_cache_key(realm_id: int) -> str:
    return f"realm_system_groups:{realm_id}"


bot_dict_fields: list[str] = [
    "api_key",
    "avatar_source",
    "avatar_version",
    "bot_owner_id",
    "bot_type",
    "default_all_public_streams",
    "default_events_register_stream__name",
    "default_sending_stream__name",
    "email",
    "full_name",
    "id",
    "is_active",
    "realm_id",
]


def bot_dicts_in_realm_cache_key(realm_id: int) -> str:
    return f"bot_dicts_in_realm:{realm_id}"


def delete_user_profile_caches(user_profiles: Iterable["UserProfile"], realm_id: int) -> None:
    # Imported here to avoid cyclic dependency.
    from zerver.models.users import is_cross_realm_bot_email

    def user_profile_key_iterator() -> Iterator[str]:
        for user_profile in user_profiles:
            yield user_profile_by_id_cache_key(user_profile.id)
            yield user_profile_narrow_by_id_cache_key(user_profile.id)
            yield user_profile_by_api_key_cache_key(user_profile.api_key)
            yield user_profile_by_email_realm_id_cache_key(user_profile.email, realm_id)
            yield user_profile_delivery_email_cache_key(user_profile.delivery_email, realm_id)
            if user_profile.is_bot and is_cross_realm_bot_email(user_profile.email):
                # Handle clearing system bots from their special cache.
                yield bot_profile_cache_key(user_profile.email, realm_id)
                yield get_cross_realm_dicts_key()

    cache_delete_many(user_profile_key_iterator())


def delete_display_recipient_cache(user_profiles: list["UserProfile"]) -> None:
    from zerver.models import Subscription  # We need to import here to avoid cyclic dependency.

    recipient_ids = Subscription.objects.filter(user_profile__in=user_profiles).values_list(
        "recipient_id", flat=True
    )
    keys = [display_recipient_cache_key(rid) for rid in recipient_ids]
    keys.extend(
        [single_user_display_recipient_cache_key(user_profile.id) for user_profile in user_profiles]
    )
    cache_delete_many(keys)


def changed(update_fields: Sequence[str] | None, fields: list[str]) -> bool:
    if update_fields is None:
        # adds/deletes should invalidate the cache
        return True

    update_fields_set = set(update_fields)
    return any(f in update_fields_set for f in fields)


def bulk_flush_users(
    *,
    user_profiles: list["UserProfile"],
    realm: "Realm",
    update_fields: Sequence[str] | None = None,
) -> None:
    delete_user_profile_caches(user_profiles, realm.id)

    cache_keys_to_delete = set()
    if changed(update_fields, realm_user_dict_fields):
        cache_keys_to_delete.add(realm_user_dicts_cache_key(realm.id))

    if changed(update_fields, ["is_active"]):
        cache_keys_to_delete.add(active_user_ids_cache_key(realm.id))
        cache_keys_to_delete.add(active_non_guest_user_ids_cache_key(realm.id))
        cache_keys_to_delete.add(active_guest_user_ids_cache_key(realm.id))

    if changed(update_fields, ["role"]):
        cache_keys_to_delete.add(active_non_guest_user_ids_cache_key(realm.id))
        cache_keys_to_delete.add(active_guest_user_ids_cache_key(realm.id))

    # Invalidate our bots_in_realm info dict if any bot has
    # changed the fields in the dict or become (in)active
    if changed(update_fields, bot_dict_fields):
        for user_profile in user_profiles:
            if user_profile.is_bot:
                cache_keys_to_delete.add(bot_dicts_in_realm_cache_key(realm.id))

    cache_delete_many(list(cache_keys_to_delete))

    if changed(update_fields, ["email", "full_name", "id", "is_mirror_dummy"]):
        delete_display_recipient_cache(user_profiles)


# Called by models/users.py to flush the user_profile cache whenever we save
# a user_profile object
def flush_user_profile(
    *,
    instance: "UserProfile",
    update_fields: Sequence[str] | None = None,
    **kwargs: object,
) -> None:
    user_profile = instance
    bulk_flush_users(
        user_profiles=[user_profile], realm=user_profile.realm, update_fields=update_fields
    )


def flush_muting_users_cache(*, instance: "MutedUser", **kwargs: object) -> None:
    mute_object = instance
    cache_delete(get_muting_users_cache_key(mute_object.muted_user_id))


# Called by models/realms.py to flush various caches whenever we save
# a Realm object.  The main tricky thing here is that Realm info is
# generally cached indirectly through user_profile objects.
def flush_realm(
    *,
    instance: "Realm",
    update_fields: Sequence[str] | None = None,
    from_deletion: bool = False,
    **kwargs: object,
) -> None:
    realm = instance
    users = realm.get_active_users()
    delete_user_profile_caches(users, realm.id)

    if (
        from_deletion
        or realm.deactivated
        or (update_fields is not None and "string_id" in update_fields)
    ):
        cache_delete(realm_user_dicts_cache_key(realm.id))
        cache_delete(active_user_ids_cache_key(realm.id))
        cache_delete(bot_dicts_in_realm_cache_key(realm.id))
        cache_delete(realm_alert_words_cache_key(realm.id))
        cache_delete(realm_alert_words_automaton_cache_key(realm.id))
        cache_delete(active_non_guest_user_ids_cache_key(realm.id))
        cache_delete(active_guest_user_ids_cache_key(realm.id))
        cache_delete(realm_rendered_description_cache_key(realm))
        cache_delete(realm_text_description_cache_key(realm))
    elif changed(update_fields, ["description"]):
        cache_delete(realm_rendered_description_cache_key(realm))
        cache_delete(realm_text_description_cache_key(realm))


def realm_alert_words_cache_key(realm_id: int) -> str:
    return f"realm_alert_words:{realm_id}"


def realm_alert_words_automaton_cache_key(realm_id: int) -> str:
    return f"realm_alert_words_automaton:{realm_id}"


def realm_rendered_description_cache_key(realm: "Realm") -> str:
    return f"realm_rendered_description:{realm.string_id}"


def realm_text_description_cache_key(realm: "Realm") -> str:
    return f"realm_text_description:{realm.string_id}"


# Called by models/streams.py to flush the stream cache whenever we save a stream
# object.
def flush_stream(
    *,
    instance: "Stream",
    update_fields: Sequence[str] | None = None,
    **kwargs: object,
) -> None:
    from zerver.models import UserProfile

    stream = instance

    if update_fields is None or (
        "name" in update_fields
        and UserProfile.objects.filter(
            Q(default_sending_stream=stream) | Q(default_events_register_stream=stream)
        ).exists()
    ):
        cache_delete(bot_dicts_in_realm_cache_key(stream.realm_id))


def flush_used_upload_space_cache(
    *,
    instance: "Attachment",
    created: bool = True,
    **kwargs: object,
) -> None:
    attachment = instance

    if created:
        cache_delete(get_realm_used_upload_space_cache_key(attachment.owner.realm_id))


def to_dict_cache_key_id(message_id: int) -> str:
    return f"message_dict:{message_id}"


def to_dict_cache_key(message: "Message") -> str:
    return to_dict_cache_key_id(message.id)


def open_graph_description_cache_key(content: bytes, request_url: str) -> str:
    return f"open_graph_description_path:{hashlib.sha1(request_url.encode()).hexdigest()}"


def zoom_server_access_token_cache_key(account_id: str) -> str:
    return f"zoom_server_to_server_access_token:{account_id}"


def flush_zoom_server_access_token_cache(account_id: str) -> None:
    cache_delete(zoom_server_access_token_cache_key(account_id))


def flush_message(*, instance: "Message", **kwargs: object) -> None:
    message = instance
    cache_delete(to_dict_cache_key_id(message.id))


def flush_submessage(*, instance: "SubMessage", **kwargs: object) -> None:
    submessage = instance
    # submessages are not cached directly, they are part of their
    # parent messages
    message_id = submessage.message_id
    cache_delete(to_dict_cache_key_id(message_id))


class IgnoreUnhashableLruCacheWrapper(Generic[ParamT, ReturnT]):
    def __init__(
        self, function: Callable[ParamT, ReturnT], cached_function: "_lru_cache_wrapper[ReturnT]"
    ) -> None:
        self.key_prefix = KEY_PREFIX
        self.function = function
        self.cached_function = cached_function
        self.cache_info = cached_function.cache_info
        self.cache_clear = cached_function.cache_clear

    def __call__(self, *args: ParamT.args, **kwargs: ParamT.kwargs) -> ReturnT:
        if settings.DEVELOPMENT and not settings.TEST_SUITE:  # nocoverage
            # In the development environment, we want every file
            # change to refresh the source files from disk.
            return self.function(*args, **kwargs)

        if self.key_prefix != KEY_PREFIX:
            # Clear cache when cache.KEY_PREFIX changes. This is used in
            # tests.
            self.cache_clear()
            self.key_prefix = KEY_PREFIX

        try:
            return self.cached_function(
                *args,
                **kwargs,  # type: ignore[arg-type] # might be unhashable
            )
        except TypeError:
            # args or kwargs contains an element which is unhashable. In
            # this case we don't cache the result.
            pass

        # Deliberately calling this function from outside of exception
        # handler to get a more descriptive traceback. Otherwise traceback
        # can include the exception from cached_function as well.
        return self.function(*args, **kwargs)


def ignore_unhashable_lru_cache(
    maxsize: int = 128, typed: bool = False
) -> Callable[[Callable[ParamT, ReturnT]], IgnoreUnhashableLruCacheWrapper[ParamT, ReturnT]]:
    """
    This is a wrapper over lru_cache function. It adds following features on
    top of lru_cache:

        * It will not cache result of functions with unhashable arguments.
        * It will clear cache whenever zerver.lib.cache.KEY_PREFIX changes.
    """
    internal_decorator = lru_cache(maxsize=maxsize, typed=typed)

    def decorator(
        user_function: Callable[ParamT, ReturnT],
    ) -> IgnoreUnhashableLruCacheWrapper[ParamT, ReturnT]:
        return IgnoreUnhashableLruCacheWrapper(user_function, internal_decorator(user_function))

    return decorator


def dict_to_items_tuple(user_function: Callable[..., Any]) -> Callable[..., Any]:
    """Wrapper that converts any dict args to dict item tuples."""

    def dict_to_tuple(arg: Any) -> Any:
        if isinstance(arg, dict):
            return tuple(sorted(arg.items()))
        return arg

    def wrapper(*args: Any, **kwargs: Any) -> Any:
        new_args = (dict_to_tuple(arg) for arg in args)
        return user_function(*new_args, **kwargs)

    return wrapper


def items_tuple_to_dict(user_function: Callable[..., Any]) -> Callable[..., Any]:
    """Wrapper that converts any dict items tuple args to dicts."""

    def dict_items_to_dict(arg: Any) -> Any:
        if isinstance(arg, tuple):
            try:
                return dict(arg)
            except TypeError:
                pass
        return arg

    def wrapper(*args: Any, **kwargs: Any) -> Any:
        new_args = (dict_items_to_dict(arg) for arg in args)
        new_kwargs = {key: dict_items_to_dict(val) for key, val in kwargs.items()}
        return user_function(*new_args, **new_kwargs)

    return wrapper
