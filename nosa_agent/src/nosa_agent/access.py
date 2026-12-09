"""Channel visibility from Zulip, for the domain's permission checks (G8).

A user can see a channel's messages, and therefore its tasks, when:

- the user is active, and
- the channel is public and the user is not a guest, or the channel is
  web-public, or the user is subscribed.

Answers are cached briefly, since one command checks the same user and
channel several times.
"""

import time
from collections.abc import Callable
from typing import Any

from nosa_agent.zulip_api import ZulipClient, ZulipError

GUEST_ROLE = 600
# Zulip roles: owner 100, administrator 200, moderator 300.
ADMINISTRATOR_ROLE = 200
MODERATOR_ROLE = 300
CACHE_SECONDS = 30.0


class ZulipAccessChecker:
    def __init__(self, client: ZulipClient, clock: Callable[[], float] = time.monotonic) -> None:
        self.client = client
        self.clock = clock
        self._cache: dict[tuple[str, int, int], tuple[float, Any]] = {}

    def _cached(self, key: tuple[str, int, int], fetch: Callable[[], Any]) -> Any:
        now = self.clock()
        hit = self._cache.get(key)
        if hit is not None and now - hit[0] < CACHE_SECONDS:
            value = hit[1]
        else:
            try:
                value = fetch()
            except ZulipError as error:
                value = error
            self._cache[key] = (now, value)
        if isinstance(value, ZulipError):
            raise value
        return value

    def can_view_stream(self, user_id: int, stream_id: int) -> bool:
        try:
            user = self._cached(("user", user_id, 0), lambda: self.client.get_user(user_id))
            stream = self._cached(
                ("stream", stream_id, 0), lambda: self.client.get_stream(stream_id)
            )
        except ZulipError:
            # Unknown user or a channel the bot cannot see.
            return False
        if not user.get("is_active", False):
            return False
        if stream.get("is_web_public"):
            return True
        if not stream.get("invite_only") and user.get("role") != GUEST_ROLE:
            return True
        return bool(
            self._cached(
                ("subscribed", user_id, stream_id),
                lambda: self.client.is_subscribed(user_id, stream_id),
            )
        )

    def is_moderator(self, user_id: int) -> bool:
        try:
            user = self._cached(("user", user_id, 0), lambda: self.client.get_user(user_id))
        except ZulipError:
            return False
        return bool(user.get("is_active")) and int(user.get("role", GUEST_ROLE)) <= MODERATOR_ROLE
