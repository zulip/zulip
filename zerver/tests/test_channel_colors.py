from unittest import mock

import orjson

from zerver.actions.streams import bulk_remove_subscriptions
from zerver.lib.stream_color import STREAM_ASSIGNMENT_COLORS
from zerver.lib.test_classes import ZulipTestCase
from zerver.lib.test_helpers import most_recent_message
from zerver.models import Stream, Subscription, UserProfile
from zerver.models.realm_audit_logs import AuditLogEventType, RealmAuditLog


class ChannelColorTest(ZulipTestCase):
    def set_default_color(self, stream: Stream, color: str | None) -> None:
        result = self.api_patch(
            self.example_user("iago"),
            f"/api/v1/streams/{stream.id}",
            {"default_color": orjson.dumps(color).decode()},
        )
        self.assert_json_success(result)
        stream.refresh_from_db()
        self.assertEqual(stream.default_color, color)

    def assert_color(
        self, user: UserProfile, stream: Stream, color: str, *, inherited: bool
    ) -> str:
        result = self.api_get(user, "/api/v1/users/me/subscriptions")
        data = self.assert_json_success(result)
        subscription = next(s for s in data["subscriptions"] if s["stream_id"] == stream.id)
        self.assertEqual(subscription["color"], color)
        self.assertEqual(subscription["color_is_default"], inherited)
        self.assertEqual(subscription["default_color"], stream.default_color)
        return subscription["auto_color"]

    def set_personal_color(self, user: UserProfile, stream: Stream, color: str | None) -> None:
        result = self.api_post(
            user,
            "/api/v1/users/me/subscriptions/properties",
            {
                "subscription_data": orjson.dumps(
                    [{"stream_id": stream.id, "property": "color", "value": color}]
                ).decode()
            },
        )
        self.assert_json_success(result)

    def test_existing_colors_are_preserved(self) -> None:
        user = self.example_user("hamlet")
        stream = self.subscribe(user, "existing-colors")
        Subscription.objects.filter(user_profile=user, recipient=stream.recipient).update(
            color="#123456", auto_color=None
        )
        self.set_default_color(stream, "#abcdef")
        self.assert_color(user, stream, "#123456", inherited=False)
        self.set_default_color(stream, None)
        self.assert_color(user, stream, "#123456", inherited=False)

    def test_inheritance_and_personal_override(self) -> None:
        user = self.example_user("hamlet")
        stream = self.make_stream("default-colors")
        self.set_default_color(stream, "#123456")
        self.subscribe(user, stream.name)
        auto_color = self.assert_color(user, stream, "#123456", inherited=True)
        self.set_default_color(stream, "#abcdef")
        self.assert_color(user, stream, "#abcdef", inherited=True)
        self.set_personal_color(user, stream, "#abcdef")
        self.set_default_color(stream, "#654321")
        self.assert_color(user, stream, "#abcdef", inherited=False)
        with self.capture_send_event_calls(expected_num_events=1) as events:
            self.set_personal_color(user, stream, None)
        self.assertEqual(
            events[0]["event"],
            {
                "type": "subscription",
                "op": "update",
                "stream_id": stream.id,
                "property": "color",
                "value": "#654321",
                "auto_color": auto_color,
                "color_is_default": True,
            },
        )
        self.assert_color(user, stream, "#654321", inherited=True)
        self.set_default_color(stream, None)
        self.assert_color(user, stream, auto_color, inherited=True)
        self.set_default_color(stream, "#112233")
        self.assert_color(user, stream, "#112233", inherited=True)

    def test_reset_preserves_legacy_fallback_color(self) -> None:
        user = self.example_user("hamlet")
        stream = self.subscribe(user, "legacy-colors")
        Subscription.objects.filter(user_profile=user, recipient=stream.recipient).update(
            color="#123456", auto_color=None
        )
        self.set_personal_color(user, stream, "#abcdef")
        self.set_personal_color(user, stream, None)
        self.assert_color(user, stream, "#123456", inherited=True)

    def test_resubscribe_preserves_color_preference(self) -> None:
        user = self.example_user("hamlet")
        stream = self.subscribe(user, "resubscribe-colors")
        self.set_default_color(stream, "#123456")
        for personal_color in ("#abcdef", None):
            self.set_personal_color(user, stream, personal_color)
            bulk_remove_subscriptions(user.realm, [user], [stream], acting_user=user)
            self.subscribe(user, stream.name)
            self.assert_color(
                user, stream, personal_color or "#123456", inherited=personal_color is None
            )

    def test_explicit_subscription_color_overrides_default(self) -> None:
        user = self.example_user("hamlet")
        stream = self.make_stream("explicit-colors")
        self.set_default_color(stream, "#123456")
        result = self.api_post(
            user,
            "/api/v1/users/me/subscriptions",
            {"subscriptions": orjson.dumps([{"name": stream.name, "color": "#abcdef"}]).decode()},
        )
        self.assert_json_success(result)
        self.assert_color(user, stream, "#abcdef", inherited=False)

    def test_admin_color_events_and_notice(self) -> None:
        user = self.example_user("hamlet")
        stream = self.subscribe(user, "color-events")
        with (
            mock.patch("zerver.actions.streams.maybe_send_channel_events_notice"),
            self.capture_send_event_calls(expected_num_events=2) as events,
        ):
            self.set_default_color(stream, "#123456")
        self.assertEqual(events[0]["event"]["property"], "default_color")
        self.assertEqual(events[1]["event"]["value"], "#123456")
        self.assertEqual(events[1]["event"]["color_is_default"], True)
        self.assertEqual(events[1]["users"], [user.id])
        self.set_default_color(stream, "#abcdef")
        self.assertIn("changed the default color", most_recent_message(user).content)
        log = RealmAuditLog.objects.filter(
            modified_stream=stream, event_type=AuditLogEventType.CHANNEL_PROPERTY_CHANGED
        ).latest("id")
        self.assertEqual(log.extra_data["property"], "default_color")
        with self.capture_send_event_calls(expected_num_events=0):
            self.set_default_color(stream, "#abcdef")
        self.set_default_color(stream, None)
        self.assertIn("cleared the default color", most_recent_message(user).content)

    def test_invalid_default_color_and_permissions(self) -> None:
        stream = self.make_stream("invalid-colors")
        admin = self.example_user("iago")
        for value in ("red", "#12345g", "", True, 123):
            result = self.api_patch(
                admin,
                f"/api/v1/streams/{stream.id}",
                {"default_color": orjson.dumps(value).decode()},
            )
            self.assertEqual(result.status_code, 400)
            stream.refresh_from_db()
            self.assertIsNone(stream.default_color)
        for color in ("#123456", None):
            result = self.api_patch(
                self.example_user("hamlet"),
                f"/api/v1/streams/{stream.id}",
                {"default_color": orjson.dumps(color).decode()},
            )
            self.assert_json_error(result, "You do not have permission to administer this channel.")

    def test_reset_color_with_single_property_endpoint(self) -> None:
        user = self.example_user("hamlet")
        stream = self.subscribe(user, "reset-color")
        self.set_personal_color(user, stream, "#abcdef")
        self.set_default_color(stream, "#123456")
        result = self.api_patch(
            user,
            f"/api/v1/users/me/subscriptions/{stream.id}",
            {"property": "color", "value": "null"},
        )
        self.assert_json_success(result)
        self.assert_color(user, stream, "#123456", inherited=True)

    def test_missing_automatic_color_has_stable_fallback(self) -> None:
        user = self.example_user("hamlet")
        stream = self.subscribe(user, "missing-automatic-color")
        assert stream.recipient_id is not None
        Subscription.objects.filter(user_profile=user, recipient=stream.recipient).update(
            color=None, auto_color=None
        )
        expected_color = STREAM_ASSIGNMENT_COLORS[
            stream.recipient_id % len(STREAM_ASSIGNMENT_COLORS)
        ]
        self.assert_color(user, stream, expected_color, inherited=True)
        self.set_default_color(stream, "#123456")
        self.set_default_color(stream, None)
        self.assert_color(user, stream, expected_color, inherited=True)

    def test_invalid_color_does_not_apply_other_settings(self) -> None:
        stream = self.make_stream("invalid-color-request")
        result = self.api_patch(
            self.example_user("iago"),
            f"/api/v1/streams/{stream.id}",
            {
                "new_name": "should-not-be-renamed",
                "default_color": orjson.dumps("invalid").decode(),
            },
        )
        self.assert_json_error(result, "default_color is not a valid hex color code")
        stream.refresh_from_db()
        self.assertEqual(stream.name, "invalid-color-request")
