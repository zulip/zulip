"""A small client for Zulip's REST and event APIs (ADR-003).

Authenticates as the Trợ lý bot.  See
https://zulip.com/api/ for the endpoints used here.
"""

import json
from collections.abc import Sequence
from datetime import datetime
from typing import Any

import httpx

from nosa_agent.config import ZulipConfig

# Zulip holds a GET /events request open for up to about 90 seconds
# when nothing happens.
EVENTS_TIMEOUT_SECONDS = 120.0


class ZulipError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(f"{code}: {message}")
        self.code = code


class BadEventQueueError(ZulipError):
    """The event queue expired or was deleted; register a new one."""


class ZulipClient:
    def __init__(self, config: ZulipConfig, http: httpx.Client | None = None) -> None:
        self.bot_email = config.bot_email
        self.http = http or httpx.Client()
        self.base_url = f"{config.site}/api/v1"
        self.auth = (config.bot_email, config.bot_api_key)

    def _call(
        self,
        method: str,
        path: str,
        params: dict[str, Any] | None = None,
        timeout: float = 30.0,
    ) -> dict[str, Any]:
        # Zulip expects non-string parameters JSON-encoded.
        encoded = {
            key: value if isinstance(value, str) else json.dumps(value)
            for key, value in (params or {}).items()
        }
        if method == "GET":
            response = self.http.request(
                method, self.base_url + path, params=encoded, auth=self.auth, timeout=timeout
            )
        else:
            response = self.http.request(
                method, self.base_url + path, data=encoded, auth=self.auth, timeout=timeout
            )
        try:
            body: dict[str, Any] = response.json()
        except ValueError:
            response.raise_for_status()
            raise
        if body.get("result") != "success":
            code = str(body.get("code", "BAD_REQUEST"))
            message = str(body.get("msg", response.reason_phrase))
            if code == "BAD_EVENT_QUEUE_ID":
                raise BadEventQueueError(code, message)
            raise ZulipError(code, message)
        return body

    def get_own_user(self) -> dict[str, Any]:
        return self._call("GET", "/users/me")

    def register(self, event_types: Sequence[str]) -> dict[str, Any]:
        """Registers an event queue.

        The result has `queue_id`, `last_event_id` and the
        organization's `realm_default_language`.
        """
        return self._call(
            "POST",
            "/register",
            {
                "event_types": list(event_types),
                "fetch_event_types": ["realm"],
                "client_capabilities": {
                    # Required by the server for historical reasons.
                    "notification_settings_null": False,
                    # Receive archiving as a channel update rather than
                    # as the channel disappearing.
                    "archived_channels": True,
                    "bulk_message_deletion": True,
                },
            },
        )

    def get_events(self, queue_id: str, last_event_id: int) -> list[dict[str, Any]]:
        body = self._call(
            "GET",
            "/events",
            {"queue_id": queue_id, "last_event_id": last_event_id},
            timeout=EVENTS_TIMEOUT_SECONDS,
        )
        events: list[dict[str, Any]] = body["events"]
        return events

    def delete_queue(self, queue_id: str) -> None:
        self._call("DELETE", "/events", {"queue_id": queue_id})

    def get_messages_after(self, anchor: int, limit: int) -> list[dict[str, Any]]:
        """Messages the bot can access with ID greater than `anchor`."""
        body = self._call(
            "GET",
            "/messages",
            {
                "anchor": anchor,
                "include_anchor": False,
                "num_before": 0,
                "num_after": limit,
                "apply_markdown": False,
            },
        )
        messages: list[dict[str, Any]] = body["messages"]
        return messages

    def get_messages_before(
        self, anchor: int, narrow: list[dict[str, Any]], limit: int
    ) -> list[dict[str, Any]]:
        """The latest messages in `narrow` with ID less than `anchor`, oldest first."""
        body = self._call(
            "GET",
            "/messages",
            {
                "anchor": anchor,
                "include_anchor": False,
                "num_before": limit,
                "num_after": 0,
                "narrow": narrow,
                "apply_markdown": False,
            },
        )
        messages: list[dict[str, Any]] = body["messages"]
        return messages

    def get_channel_messages_since(
        self, stream_id: int, since: datetime, limit: int
    ) -> list[dict[str, Any]]:
        """The channel's latest messages sent at or after `since`, oldest first, at most `limit`."""
        body = self._call(
            "GET",
            "/messages",
            {
                "anchor": "newest",
                "num_before": limit,
                "num_after": 0,
                "narrow": [{"operator": "channel", "operand": stream_id}],
                "apply_markdown": False,
            },
        )
        cutoff = since.timestamp()
        return [message for message in body["messages"] if message["timestamp"] >= cutoff]

    def get_user(self, user_id: int) -> dict[str, Any]:
        user: dict[str, Any] = self._call("GET", f"/users/{user_id}")["user"]
        return user

    def get_users(self) -> list[dict[str, Any]]:
        users: list[dict[str, Any]] = self._call("GET", "/users")["members"]
        return users

    def get_stream(self, stream_id: int) -> dict[str, Any]:
        stream: dict[str, Any] = self._call("GET", f"/streams/{stream_id}")["stream"]
        return stream

    def is_subscribed(self, user_id: int, stream_id: int) -> bool:
        body = self._call("GET", f"/users/{user_id}/subscriptions/{stream_id}")
        return bool(body["is_subscribed"])

    def subscribe_self(self, stream_name: str) -> None:
        """Joins a channel; fails for private channels the bot was not added to."""
        self._call("POST", "/users/me/subscriptions", {"subscriptions": [{"name": stream_name}]})

    def set_stream_topics_policy(self, stream_id: int, topics_policy: str) -> None:
        self._call("PATCH", f"/streams/{stream_id}", {"topics_policy": topics_policy})

    def rename_topic(self, message_id: int, topic: str) -> None:
        """Renames the whole topic of `message_id`, quietly."""
        self._call(
            "PATCH",
            f"/messages/{message_id}",
            {
                "topic": topic,
                "propagate_mode": "change_all",
                "send_notification_to_old_thread": False,
                "send_notification_to_new_thread": False,
            },
        )

    def send_stream_message(self, stream_id: int, topic: str, content: str) -> int:
        body = self._call(
            "POST",
            "/messages",
            {"type": "stream", "to": stream_id, "topic": topic, "content": content},
        )
        return int(body["id"])

    def send_direct_message(self, user_ids: Sequence[int], content: str) -> int:
        body = self._call(
            "POST", "/messages", {"type": "direct", "to": list(user_ids), "content": content}
        )
        return int(body["id"])
