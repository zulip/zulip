from datetime import timedelta
from operator import itemgetter
from typing import TYPE_CHECKING, Literal
from unittest import mock

import orjson
import time_machine
from django.utils.timezone import now as timezone_now

from zerver.actions.create_user import do_activate_mirror_dummy_user
from zerver.actions.message_edit import get_mentions_for_message_updates
from zerver.actions.muted_users import do_mute_user
from zerver.actions.realm_settings import (
    do_change_realm_permission_group_setting,
    do_change_realm_plan_type,
    do_set_realm_property,
)
from zerver.actions.streams import (
    do_change_default_code_block_language,
    do_change_stream_group_based_setting,
    do_deactivate_stream,
)
from zerver.actions.user_groups import add_subgroups_to_user_group, check_add_user_group
from zerver.actions.user_settings import do_change_user_setting
from zerver.actions.user_topics import do_set_user_topic_visibility_policy
from zerver.actions.users import do_deactivate_user
from zerver.lib import utils
from zerver.lib.message import messages_for_ids, visible_edit_history_for_message
from zerver.lib.message_cache import MessageDict
from zerver.lib.stream_topic import StreamTopicTarget
from zerver.lib.test_classes import ZulipTestCase
from zerver.lib.test_helpers import most_recent_message, queries_captured
from zerver.lib.timestamp import datetime_to_timestamp
from zerver.lib.topic import TOPIC_NAME
from zerver.lib.types import FormattedEditHistoryEvent
from zerver.lib.utils import assert_is_not_none
from zerver.models import (
    Attachment,
    Message,
    NamedUserGroup,
    Realm,
    Subscription,
    UserProfile,
    UserTopic,
)
from zerver.models.groups import SystemGroups
from zerver.models.messages import UserMessage
from zerver.models.realms import MessageEditHistoryVisibilityPolicyEnum, get_realm
from zerver.models.streams import get_stream

if TYPE_CHECKING:
    from django.test.client import _MonkeyPatchedWSGIResponse as TestHttpResponse


class EditMessageTest(ZulipTestCase):
    def check_message(self, msg_id: int, topic_name: str, content: str) -> None:
        # Make sure we saved the message correctly to the DB.
        msg = Message.objects.select_related("realm").get(id=msg_id)
        self.assertEqual(msg.topic_name(), topic_name)
        self.assertEqual(msg.content, content)

        """
        We assume our caller just edited a message.

        Next, we will make sure we can fetch the message correctly.
        Message edits invalidate the cache (rather than eagerly
        rebuilding it), so the first access triggers a lazy rebuild
        from the database.  We verify the rebuild populates the cache
        by checking that a second fetch needs no message-table query.
        """

        with queries_captured(keep_cache_warm=True) as queries:
            (fetch_message_dict,) = messages_for_ids(
                message_ids=[msg.id],
                user_message_flags={msg_id: []},
                search_fields={},
                apply_markdown=False,
                client_gravatar=False,
                allow_empty_topic_name=True,
                message_edit_history_visibility_policy=MessageEditHistoryVisibilityPolicyEnum.all.value,
                user_profile=None,
                realm=msg.realm,
            )

        # The lazy rebuild should have populated the cache, so a
        # second fetch only needs a sender-info query, not a
        # message-table query.
        with queries_captured(keep_cache_warm=True) as queries:
            messages_for_ids(
                message_ids=[msg.id],
                user_message_flags={msg_id: []},
                search_fields={},
                apply_markdown=False,
                client_gravatar=False,
                allow_empty_topic_name=True,
                message_edit_history_visibility_policy=MessageEditHistoryVisibilityPolicyEnum.all.value,
                user_profile=None,
                realm=msg.realm,
            )

        self.assert_length(queries, 1)
        self.assertNotIn("message", queries[0].sql)

        self.assertEqual(
            fetch_message_dict[TOPIC_NAME],
            msg.topic_name(),
        )
        self.assertEqual(
            fetch_message_dict["content"],
            msg.content,
        )
        self.assertEqual(
            fetch_message_dict["sender_id"],
            msg.sender_id,
        )

        if msg.edit_history:
            message_edit_history = orjson.loads(msg.edit_history)
            for item in message_edit_history:
                if "prev_rendered_content_version" in item:
                    del item["prev_rendered_content_version"]

            self.assertEqual(
                fetch_message_dict["edit_history"],
                message_edit_history,
            )

    def check_message_flags(
        self, message_id: int, user_ids: list[int], flag: str, check_present: bool
    ) -> None:
        # Make sure we updated the message flags correctly to the DB.
        for user_id in user_ids:
            um = UserMessage.objects.get(
                user_profile_id=user_id,
                message_id=message_id,
            )
            if check_present:
                self.assertIn(flag, um.flags_list())
            else:
                self.assertNotIn(flag, um.flags_list())

    def test_edit_message_no_changes(self) -> None:
        self.login("hamlet")
        msg_id = self.send_stream_message(
            self.example_user("hamlet"), "Denmark", topic_name="editing", content="before edit"
        )
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {},
        )
        self.assert_json_error(result, "Nothing to change")

    # Right now, we prevent users from editing widgets.
    def test_edit_submessage(self) -> None:
        self.login("hamlet")
        msg_id = self.send_stream_message(
            self.example_user("hamlet"),
            "Denmark",
            topic_name="editing",
            content="/poll Games?\nYES\nNO",
        )
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": "/poll Games?\nYES\nNO\nMaybe",
            },
        )
        self.assert_json_error(result, "Widgets cannot be edited.")

    def test_query_count_on_messages_to_encoded_cache(self) -> None:
        # `messages_to_encoded_cache` method is used by the mechanisms
        # tested in this class. Hence, its performance is tested here.
        # Generate 2 messages
        user = self.example_user("hamlet")
        realm = user.realm
        self.login_user(user)
        stream_name = "public_stream"
        self.subscribe(user, stream_name)
        message_ids = []
        message_ids.append(self.send_stream_message(user, stream_name, "Message one"))
        user_2 = self.example_user("cordelia")
        self.subscribe(user_2, stream_name)
        message_ids.append(self.send_stream_message(user_2, stream_name, "Message two"))
        self.subscribe(self.notification_bot(realm), stream_name)
        message_ids.append(
            self.send_stream_message(self.notification_bot(realm), stream_name, "Message three")
        )
        messages = [
            Message.objects.select_related(*Message.DEFAULT_SELECT_RELATED).get(id=message_id)
            for message_id in message_ids
        ]

        # Check number of queries performed
        # 1 query for realm_id per message = 3
        # 1 query each for reactions & submessage for all messages = 2
        # 1 query for linkifiers
        # 1 query for display recipients
        with self.assert_database_query_count(7):
            MessageDict.messages_to_encoded_cache(messages)

        realm_id = 2  # Fetched from stream object
        # Check number of queries performed with realm_id
        with self.assert_database_query_count(3):
            MessageDict.messages_to_encoded_cache(messages, realm_id)

    def test_save_message(self) -> None:
        """This is also tested by a client test, but here we can verify
        the cache against the database"""
        self.login("hamlet")
        msg_id = self.send_stream_message(
            self.example_user("hamlet"), "Denmark", topic_name="editing", content="before edit"
        )
        with self.captureOnCommitCallbacks(execute=True):
            result = self.client_patch(
                f"/json/messages/{msg_id}",
                {
                    "content": "after edit",
                },
            )
        self.assert_json_success(result)
        self.check_message(msg_id, topic_name="editing", content="after edit")

        with self.captureOnCommitCallbacks(execute=True):
            result = self.client_patch(
                f"/json/messages/{msg_id}",
                {
                    "topic": "edited",
                },
            )
        self.assert_json_success(result)
        self.assertEqual(Message.objects.get(id=msg_id).topic_name(), "edited")

    def test_fetch_message_from_id(self) -> None:
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        self.login_user(hamlet)

        msg_id = self.send_personal_message(
            from_user=hamlet, to_user=cordelia, content="Outgoing direct message"
        )
        result = self.client_get("/json/messages/" + str(msg_id))
        response_dict = self.assert_json_success(result)
        self.assertEqual(response_dict["raw_content"], "Outgoing direct message")
        self.assertEqual(response_dict["message"]["id"], msg_id)
        self.assertEqual(
            response_dict["message"]["recipient_id"],
            self.get_dm_group_recipient(hamlet, cordelia).id,
        )
        self.assertEqual(response_dict["message"]["flags"], ["read"])
        self.assertEqual(response_dict["message"][TOPIC_NAME], "")

        msg_id = self.send_personal_message(
            from_user=cordelia, to_user=hamlet, content="Incoming direct message"
        )
        result = self.client_get("/json/messages/" + str(msg_id))
        response_dict = self.assert_json_success(result)
        self.assertEqual(response_dict["raw_content"], "Incoming direct message")
        self.assertEqual(response_dict["message"]["id"], msg_id)
        # Incoming DMs show the recipient_id that outgoing DMs would.
        self.assertEqual(
            response_dict["message"]["recipient_id"],
            self.get_dm_group_recipient(hamlet, cordelia).id,
        )
        self.assertEqual(response_dict["message"]["flags"], [])
        self.assertEqual(response_dict["message"][TOPIC_NAME], "")

        # Send message to web-public stream where hamlet is not subscribed.
        # This will test case of user having no `UserMessage` but having access
        # to message.
        web_public_stream = self.make_stream("web-public-stream", is_web_public=True)
        self.subscribe(self.example_user("cordelia"), web_public_stream.name)
        web_public_stream_msg_id = self.send_stream_message(
            self.example_user("cordelia"), web_public_stream.name, content="web-public message"
        )
        result = self.client_get("/json/messages/" + str(web_public_stream_msg_id))
        response_dict = self.assert_json_success(result)
        self.assertEqual(response_dict["raw_content"], "web-public message")
        self.assertEqual(response_dict["message"]["id"], web_public_stream_msg_id)
        self.assertEqual(response_dict["message"]["flags"], ["read", "historical"])

        # Spectator should be able to fetch message in web-public stream.
        self.logout()
        result = self.client_get("/json/messages/" + str(web_public_stream_msg_id))
        response_dict = self.assert_json_success(result)
        self.assertEqual(response_dict["raw_content"], "web-public message")
        self.assertEqual(response_dict["message"]["id"], web_public_stream_msg_id)

        # Verify default is apply_markdown=True
        self.assertEqual(response_dict["message"]["content"], "<p>web-public message</p>")

        # Verify apply_markdown=False works correctly.
        result = self.client_get(
            "/json/messages/" + str(web_public_stream_msg_id), {"apply_markdown": "false"}
        )
        response_dict = self.assert_json_success(result)
        self.assertEqual(response_dict["raw_content"], "web-public message")
        self.assertEqual(response_dict["message"]["content"], "web-public message")

        with self.settings(WEB_PUBLIC_STREAMS_ENABLED=False):
            result = self.client_get("/json/messages/" + str(web_public_stream_msg_id))
        self.assert_json_error(
            result, "Not logged in: API authentication or user session required", status_code=401
        )

        # Test error cases
        self.login("hamlet")
        result = self.client_get("/json/messages/999999")
        self.assert_json_error(result, "Invalid message(s)")

        self.login("cordelia")
        result = self.client_get(f"/json/messages/{msg_id}")
        self.assert_json_success(result)

        self.login("othello")
        result = self.client_get(f"/json/messages/{msg_id}")
        self.assert_json_error(result, "Invalid message(s)")

    def test_fetch_raw_message_spectator(self) -> None:
        user_profile = self.example_user("iago")
        self.login("iago")
        web_public_stream = self.make_stream("web-public-stream", is_web_public=True)
        self.subscribe(user_profile, web_public_stream.name)

        web_public_stream_msg_id = self.send_stream_message(
            user_profile, web_public_stream.name, content="web-public message"
        )

        non_web_public_stream = self.make_stream("non-web-public-stream")
        self.subscribe(user_profile, non_web_public_stream.name)
        non_web_public_stream_msg_id = self.send_stream_message(
            user_profile, non_web_public_stream.name, content="non-web-public message"
        )

        # Generate a direct message to use in verification.
        private_message_id = self.send_personal_message(user_profile, user_profile)

        invalid_message_id = private_message_id + 1000

        self.logout()

        # Confirm WEB_PUBLIC_STREAMS_ENABLED is enforced.
        with self.settings(WEB_PUBLIC_STREAMS_ENABLED=False):
            result = self.client_get("/json/messages/" + str(web_public_stream_msg_id))
        self.assert_json_error(
            result, "Not logged in: API authentication or user session required", 401
        )

        do_set_realm_property(
            user_profile.realm, "enable_spectator_access", False, acting_user=None
        )
        result = self.client_get("/json/messages/" + str(web_public_stream_msg_id))
        self.assert_json_error(
            result, "Not logged in: API authentication or user session required", 401
        )
        do_set_realm_property(user_profile.realm, "enable_spectator_access", True, acting_user=None)

        # Verify success with web-public stream and default SELF_HOSTED plan type.
        result = self.client_get("/json/messages/" + str(web_public_stream_msg_id))
        response_dict = self.assert_json_success(result)
        self.assertEqual(response_dict["raw_content"], "web-public message")
        self.assertEqual(response_dict["message"]["flags"], ["read"])

        # Verify LIMITED plan type does not allow web-public access.
        do_change_realm_plan_type(user_profile.realm, Realm.PLAN_TYPE_LIMITED, acting_user=None)
        result = self.client_get("/json/messages/" + str(web_public_stream_msg_id))
        self.assert_json_error(
            result, "Not logged in: API authentication or user session required", 401
        )

        do_set_realm_property(user_profile.realm, "enable_spectator_access", True, acting_user=None)
        result = self.client_get("/json/messages/" + str(web_public_stream_msg_id))
        self.assert_json_error(
            result, "Not logged in: API authentication or user session required", 401
        )

        # Verify works with STANDARD_FREE plan type too.
        do_change_realm_plan_type(
            user_profile.realm, Realm.PLAN_TYPE_STANDARD_FREE, acting_user=None
        )
        result = self.client_get("/json/messages/" + str(web_public_stream_msg_id))
        response_dict = self.assert_json_success(result)
        self.assertEqual(response_dict["raw_content"], "web-public message")

        # Verify direct messages are rejected.
        result = self.client_get("/json/messages/" + str(private_message_id))
        self.assert_json_error(
            result, "Not logged in: API authentication or user session required", 401
        )

        # Verify an actual public stream is required.
        result = self.client_get("/json/messages/" + str(non_web_public_stream_msg_id))
        self.assert_json_error(
            result, "Not logged in: API authentication or user session required", 401
        )

        # Verify invalid message IDs are rejected with the same error message.
        result = self.client_get("/json/messages/" + str(invalid_message_id))
        self.assert_json_error(
            result, "Not logged in: API authentication or user session required", 401
        )

        # Verify success with deactivated streams.
        do_deactivate_stream(web_public_stream, acting_user=None)
        result = self.client_get("/json/messages/" + str(web_public_stream_msg_id))
        response_dict = self.assert_json_success(result)
        self.assertEqual(response_dict["raw_content"], "web-public message")
        self.assertEqual(response_dict["message"]["flags"], ["read"])

    def test_fetch_raw_message_stream_wrong_realm(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        stream = self.make_stream("public_stream")
        self.subscribe(user_profile, stream.name)
        msg_id = self.send_stream_message(
            user_profile, stream.name, topic_name="test", content="test"
        )
        result = self.client_get(f"/json/messages/{msg_id}")
        self.assert_json_success(result)

        mit_user = self.mit_user("sipbtest")
        self.login_user(mit_user)
        result = self.client_get(f"/json/messages/{msg_id}", subdomain="zephyr")
        self.assert_json_error(result, "Invalid message(s)")

    def test_fetch_raw_message_private_stream(self) -> None:
        user_profile = self.example_user("hamlet")
        self.login_user(user_profile)
        stream = self.make_stream("private_stream", invite_only=True)
        self.subscribe(user_profile, stream.name)
        msg_id = self.send_stream_message(
            user_profile, stream.name, topic_name="test", content="test"
        )
        result = self.client_get(f"/json/messages/{msg_id}")
        self.assert_json_success(result)
        self.login("othello")
        result = self.client_get(f"/json/messages/{msg_id}")
        self.assert_json_error(result, "Invalid message(s)")

    def test_edit_message_no_permission(self) -> None:
        self.login("hamlet")
        msg_id = self.send_stream_message(
            self.example_user("iago"), "Denmark", topic_name="editing", content="before edit"
        )
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "content after edit",
            },
        )
        self.assert_json_error(result, "You don't have permission to edit this message")

        self.login("iago")
        realm = get_realm("zulip")
        do_set_realm_property(realm, "allow_message_editing", False, acting_user=None)
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "content after edit",
            },
        )
        self.assert_json_error(result, "Your organization has turned off message editing")

    def test_edit_message_no_content(self) -> None:
        self.login("hamlet")
        # Check message edit in stream for no content.
        msg_id = self.send_stream_message(
            self.example_user("hamlet"), "Denmark", topic_name="editing", content="before edit"
        )
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": " ",
            },
        )
        self.assert_json_success(result)
        content = Message.objects.filter(id=msg_id).values_list("content", flat=True)[0]
        self.assertEqual(content, "(deleted)")

        # Check message edit in DMs for no content.
        msg_id = self.send_personal_message(
            from_user=self.example_user("hamlet"), to_user=self.example_user("cordelia")
        )
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": " ",
            },
        )
        self.assert_json_success(result)
        content = Message.objects.filter(id=msg_id).values_list("content", flat=True)[0]
        self.assertEqual(content, "(deleted)")

    def test_edit_message_in_unsubscribed_private_stream(self) -> None:
        hamlet = self.example_user("hamlet")
        self.login("hamlet")

        stream = self.make_stream(
            "privatestream", invite_only=True, history_public_to_subscribers=False
        )
        self.subscribe(hamlet, "privatestream")
        msg_id = self.send_stream_message(
            hamlet, "privatestream", topic_name="editing", content="before edit"
        )

        # Ensure the user originally could edit the message. This ensures the
        # loss of the ability is caused by unsubscribing, rather than something
        # else wrong with the test's setup/assumptions.
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "test can edit before unsubscribing",
            },
        )
        self.assert_json_success(result)

        self.unsubscribe(hamlet, "privatestream")
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "after unsubscribing",
            },
        )
        self.assert_json_error(result, "Invalid message(s)")
        content = Message.objects.get(id=msg_id).content
        self.assertEqual(content, "test can edit before unsubscribing")

        hamlet_group = check_add_user_group(
            hamlet.realm,
            "prospero_group",
            [hamlet],
            acting_user=hamlet,
        )
        do_change_stream_group_based_setting(
            stream,
            "can_add_subscribers_group",
            hamlet_group,
            acting_user=hamlet,
        )
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "having content access after unsubscribing",
            },
        )
        self.assert_json_success(result)
        content = Message.objects.get(id=msg_id).content
        self.assertEqual(content, "having content access after unsubscribing")

    def test_edit_message_guest_in_unsubscribed_public_stream(self) -> None:
        guest_user = self.example_user("polonius")
        self.login("polonius")
        self.assertEqual(guest_user.role, UserProfile.ROLE_GUEST)

        self.make_stream("publicstream", invite_only=False)
        self.subscribe(guest_user, "publicstream")
        msg_id = self.send_stream_message(
            guest_user, "publicstream", topic_name="editing", content="before edit"
        )

        # Ensure the user originally could edit the message.
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "test can edit before unsubscribing",
            },
        )
        self.assert_json_success(result)

        self.unsubscribe(guest_user, "publicstream")
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "after unsubscribing",
            },
        )
        self.assert_json_error(result, "Invalid message(s)")
        content = Message.objects.get(id=msg_id).content
        self.assertEqual(content, "test can edit before unsubscribing")

    def test_edit_message_history_disabled(self) -> None:
        user_profile = self.example_user("hamlet")
        do_set_realm_property(
            user_profile.realm,
            "message_edit_history_visibility_policy",
            MessageEditHistoryVisibilityPolicyEnum.none,
            acting_user=None,
        )
        self.login("hamlet")

        # Single-line edit
        msg_id_1 = self.send_stream_message(
            self.example_user("hamlet"),
            "Denmark",
            topic_name="editing",
            content="content before edit",
        )

        new_content_1 = "content after edit"
        result_1 = self.client_patch(
            f"/json/messages/{msg_id_1}",
            {
                "content": new_content_1,
            },
        )
        self.assert_json_success(result_1)

        result = self.client_get(f"/json/messages/{msg_id_1}/history")
        self.assert_json_error(result, "Message edit history is disabled in this organization")

        # Now verify that if we fetch the message directly, there's no
        # edit history data attached.
        message_fetch_result = self.client_get(
            f"/json/messages/{msg_id_1}",
        )
        self.assert_json_success(message_fetch_result)
        message_dict = orjson.loads(message_fetch_result.content)["message"]
        self.assertNotIn("edit_history", message_dict)
        # We still have a last edit timestamp present.
        self.assertIn("last_edit_timestamp", message_dict)

    def test_edit_message_history(self) -> None:
        self.login("hamlet")

        # Single-line edit
        msg_id_1 = self.send_stream_message(
            self.example_user("hamlet"),
            "Denmark",
            topic_name="editing",
            content="content before edit",
        )
        new_content_1 = "content after edit"
        result_1 = self.client_patch(
            f"/json/messages/{msg_id_1}",
            {
                "content": new_content_1,
            },
        )
        self.assert_json_success(result_1)

        message_edit_history_1 = self.client_get(f"/json/messages/{msg_id_1}/history")
        json_response_1 = orjson.loads(message_edit_history_1.content)
        message_history_1 = json_response_1["message_history"]

        # Check content of message after edit.
        self.assertEqual(message_history_1[0]["rendered_content"], "<p>content before edit</p>")
        self.assertEqual(message_history_1[1]["rendered_content"], "<p>content after edit</p>")
        self.assertEqual(
            message_history_1[1]["content_html_diff"],
            (
                "<div><p>content "
                '<span class="highlight_text_inserted">after</span> '
                '<span class="highlight_text_deleted">before</span>'
                " edit</p></div>"
            ),
        )
        # Check content of message before edit.
        self.assertEqual(
            message_history_1[1]["prev_rendered_content"], "<p>content before edit</p>"
        )

        # Edits on new lines
        msg_id_2 = self.send_stream_message(
            self.example_user("hamlet"),
            "Denmark",
            topic_name="editing",
            content="content before edit, line 1\n\ncontent before edit, line 3",
        )
        new_content_2 = (
            "content before edit, line 1\ncontent after edit, line 2\ncontent before edit, line 3"
        )
        result_2 = self.client_patch(
            f"/json/messages/{msg_id_2}",
            {
                "content": new_content_2,
            },
        )
        self.assert_json_success(result_2)

        message_edit_history_2 = self.client_get(f"/json/messages/{msg_id_2}/history")
        json_response_2 = orjson.loads(message_edit_history_2.content)
        message_history_2 = json_response_2["message_history"]

        self.assertEqual(
            message_history_2[0]["rendered_content"],
            "<p>content before edit, line 1</p>\n<p>content before edit, line 3</p>",
        )
        self.assertEqual(
            message_history_2[1]["rendered_content"],
            (
                "<p>content before edit, line 1<br>\n"
                "content after edit, line 2<br>\n"
                "content before edit, line 3</p>"
            ),
        )
        self.assertEqual(
            message_history_2[1]["content_html_diff"],
            (
                "<div><p>content before edit, line 1<br> "
                'content <span class="highlight_text_inserted">after edit, line 2<br> '
                "content</span> before edit, line 3</p></div>"
            ),
        )
        self.assertEqual(
            message_history_2[1]["prev_rendered_content"],
            "<p>content before edit, line 1</p>\n<p>content before edit, line 3</p>",
        )

    def test_edit_direct_message_history(self) -> None:
        msg_id = self.send_personal_message(
            self.example_user("hamlet"),
            self.example_user("othello"),
            content="content before edit",
        )

        self.login("hamlet")
        new_content = "content after edit"
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": new_content,
            },
        )
        self.assert_json_success(result)

        message_edit_history = self.client_get(f"/json/messages/{msg_id}/history")
        json_response = orjson.loads(message_edit_history.content)
        message_history = json_response["message_history"]
        self.assertEqual(message_history[0]["content"], "content before edit")
        self.assertEqual(message_history[0]["rendered_content"], "<p>content before edit</p>")
        self.assertEqual(message_history[0]["topic"], "")

        self.assertEqual(message_history[1]["prev_content"], "content before edit")
        self.assertEqual(message_history[1]["prev_rendered_content"], "<p>content before edit</p>")
        self.assertEqual(message_history[1]["content"], "content after edit")
        self.assertEqual(message_history[1]["rendered_content"], "<p>content after edit</p>")
        self.assertEqual(message_history[1]["topic"], "")

        self.assertEqual(
            message_history[1]["content_html_diff"],
            '<div><p>content <span class="highlight_text_inserted">after</span> <span class="highlight_text_deleted">before</span> edit</p></div>',
        )

    def test_empty_message_edit(self) -> None:
        self.login("hamlet")
        msg_id = self.send_stream_message(
            self.example_user("hamlet"),
            "Denmark",
            topic_name="editing",
            content="We will edit this to render as empty.",
        )
        # Edit that manually to simulate a rendering bug
        message = Message.objects.get(id=msg_id)
        message.rendered_content = ""
        message.save(update_fields=["rendered_content"])

        self.assert_json_success(
            self.client_patch(
                "/json/messages/" + str(msg_id),
                {
                    "content": "We will edit this to also render as empty.",
                },
            )
        )
        # And again tweak to simulate a rendering bug
        message = Message.objects.get(id=msg_id)
        message.rendered_content = ""
        message.save(update_fields=["rendered_content"])

        history = self.client_get("/json/messages/" + str(msg_id) + "/history")
        message_history = orjson.loads(history.content)["message_history"]
        self.assertEqual(message_history[0]["rendered_content"], "")
        self.assertEqual(message_history[1]["rendered_content"], "")
        self.assertEqual(message_history[1]["content_html_diff"], "<div></div>")

    def test_edit_link(self) -> None:
        # Link editing
        self.login("hamlet")
        msg_id_1 = self.send_stream_message(
            self.example_user("hamlet"),
            "Denmark",
            topic_name="editing",
            content="Here is a link to [zulip](www.zulip.org).",
        )
        new_content_1 = "Here is a link to [zulip](www.zulipchat.com)."
        result_1 = self.client_patch(
            f"/json/messages/{msg_id_1}",
            {
                "content": new_content_1,
            },
        )
        self.assert_json_success(result_1)

        message_edit_history_1 = self.client_get(f"/json/messages/{msg_id_1}/history")
        json_response_1 = orjson.loads(message_edit_history_1.content)
        message_history_1 = json_response_1["message_history"]

        # Check content of message after edit.
        self.assertEqual(
            message_history_1[0]["rendered_content"],
            '<p>Here is a link to <a href="http://www.zulip.org">zulip</a>.</p>',
        )
        self.assertEqual(
            message_history_1[1]["rendered_content"],
            '<p>Here is a link to <a href="http://www.zulipchat.com">zulip</a>.</p>',
        )
        self.assertEqual(
            message_history_1[1]["content_html_diff"],
            (
                '<div><p>Here is a link to <a href="http://www.zulipchat.com"'
                ">zulip "
                '<span class="highlight_text_inserted"> Link: http://www.zulipchat.com'
                '</span> </a> <span class="highlight_text_inserted">.'
                '</span> <span class="highlight_text_deleted"> Link: http://www.zulip.org .'
                "</span> </p></div>"
            ),
        )

    def test_edit_history_prepended_in_database(self) -> None:
        hamlet = self.example_user("hamlet")
        self.login_user(hamlet)
        for recipient in ["dm", "stream"]:
            if recipient == "dm":
                msg_id = self.send_personal_message(
                    hamlet, self.example_user("cordelia"), "first version"
                )
            else:
                msg_id = self.send_stream_message(hamlet, "Denmark", "first version")
            for content in ["second version", "third version"]:
                with queries_captured() as queries:
                    result = self.client_patch(f"/json/messages/{msg_id}", {"content": content})
                self.assert_json_success(result)

            # Only the new edit history event, and not the existing
            # edit history, is sent to the database.
            update_sqls = [q.sql for q in queries if q.sql.startswith('UPDATE "zerver_message"')]
            self.assert_length(update_sqls, 1)
            self.assertIn("second version", update_sqls[0])
            self.assertNotIn("first version", update_sqls[0])

            # Nor is the existing edit history fetched from the
            # database. It's only measured there, to check its limits,
            # and only parsed when it's under the size limit.
            edit_history_select_sqls = [
                q.sql
                for q in queries
                if q.sql.startswith("SELECT") and '"zerver_message"."edit_history"' in q.sql
            ]
            self.assert_length(edit_history_select_sqls, 1)
            sql = edit_history_select_sqls[0]
            self.assertIn('CASE WHEN octet_length("zerver_message"."edit_history") <', sql)
            # The column only appears as the argument of a function or
            # cast; it isn't selected by itself.
            self.assertNotIn(
                '"zerver_message"."edit_history"',
                sql.replace('("zerver_message"."edit_history")', ""),
            )

            message = Message.objects.get(id=msg_id)
            self.assertEqual(message.content, "third version")
            edit_history = orjson.loads(assert_is_not_none(message.edit_history))
            self.assertEqual(
                [event["prev_content"] for event in edit_history],
                ["second version", "first version"],
            )

    def assert_edit_history_limit_error(
        self, result: "TestHttpResponse", *, for_bot: bool = False
    ) -> None:
        if for_bot:
            self.assert_json_error(
                result,
                "The edit history of this message has reached its limit. To keep editing it, set disable_edit_history to true.",
            )
        else:
            self.assert_json_error(
                result,
                "The edit history of this message has reached its limit. Send a new message instead.",
            )
        self.assertEqual(orjson.loads(result.content)["code"], "EDIT_HISTORY_LIMIT_EXCEEDED")

    def test_content_edit_count_limit(self) -> None:
        hamlet = self.example_user("hamlet")
        msg_id = self.send_stream_message(hamlet, "Denmark", "version 0", "topic 0")
        url = f"/api/v1/messages/{msg_id}"
        with self.settings(MAX_CONTENT_EDITS_PER_MESSAGE=2):
            # A message that was never edited has no edit history to
            # measure.
            with queries_captured() as queries:
                self.assert_json_success(self.api_patch(hamlet, url, {"content": "version 1"}))
            for query in queries:
                self.assertNotIn("octet_length", query.sql)

            # Moves don't count towards the limit, but a request that
            # both edits the content and moves the message does.
            for request in [
                {"topic": "topic 1"},
                {"content": "version 2", "topic": "topic 2"},
            ]:
                self.assert_json_success(self.api_patch(hamlet, url, request))

            self.assert_json_success(self.api_patch(hamlet, url, {"topic": "topic 3"}))
            self.assert_edit_history_limit_error(
                self.api_patch(hamlet, url, {"content": "version 3"})
            )
            # A request that also moves the message fails as a whole.
            self.assert_edit_history_limit_error(
                self.api_patch(hamlet, url, {"content": "version 3", "topic": "topic 4"})
            )

        message = Message.objects.get(id=msg_id)
        self.assertEqual((message.content, message.topic_name()), ("version 2", "topic 3"))
        self.assert_length(orjson.loads(assert_is_not_none(message.edit_history)), 4)
        self.assertIsNone(message.last_unrecorded_edit_time)

    def test_content_edit_count_limit_for_bots(self) -> None:
        bot = self.example_user("default_bot")
        msg_id = self.send_personal_message(bot, self.example_user("hamlet"), "version 0")
        url = f"/api/v1/messages/{msg_id}"
        with self.settings(MAX_CONTENT_EDITS_PER_MESSAGE_BY_BOTS=1):
            self.assert_json_success(self.api_patch(bot, url, {"content": "version 1"}))
            self.assert_edit_history_limit_error(
                self.api_patch(bot, url, {"content": "version 2"}), for_bot=True
            )
        self.assertEqual(Message.objects.get(id=msg_id).content, "version 1")

    def test_edit_history_size_limit(self) -> None:
        hamlet = self.example_user("hamlet")
        msg_id = self.send_stream_message(hamlet, "Denmark", "version 0", "topic 0")
        url = f"/api/v1/messages/{msg_id}"
        self.assert_json_success(self.api_patch(hamlet, url, {"content": "version 1"}))

        def edit_history_bytes() -> int:
            edit_history = assert_is_not_none(Message.objects.get(id=msg_id).edit_history)
            return len(edit_history.encode())

        with self.settings(MAX_EDIT_HISTORY_BYTES=edit_history_bytes()):
            self.assert_edit_history_limit_error(
                self.api_patch(hamlet, url, {"content": "version 2"})
            )
            self.assert_json_success(self.api_patch(hamlet, url, {"topic": "topic 1"}))

        with self.settings(MAX_EDIT_HISTORY_BYTES=edit_history_bytes() + 1):
            self.assert_json_success(self.api_patch(hamlet, url, {"content": "version 2"}))
        message = Message.objects.get(id=msg_id)
        self.assertEqual((message.content, message.topic_name()), ("version 2", "topic 1"))

        bot = self.example_user("default_bot")
        msg_id = self.send_personal_message(bot, hamlet, "version 0")
        url = f"/api/v1/messages/{msg_id}"
        self.assert_json_success(self.api_patch(bot, url, {"content": "version 1"}))
        with self.settings(MAX_EDIT_HISTORY_BYTES=edit_history_bytes()):
            self.assert_edit_history_limit_error(
                self.api_patch(bot, url, {"content": "version 2"}), for_bot=True
            )

    def send_message_with_edit_history_disabled(
        self, bot: UserProfile, recipient: dict[str, str]
    ) -> int:
        result = self.api_post(
            bot,
            "/api/v1/messages",
            {
                **recipient,
                "content": "version 0",
                "disable_edit_history": orjson.dumps(True).decode(),
            },
        )
        return self.assert_json_success(result)["id"]

    def test_content_edits_with_edit_history_disabled(self) -> None:
        bot = self.example_user("default_bot")
        self.subscribe(bot, "Denmark")
        time_zero = timezone_now().replace(microsecond=0)
        with time_machine.travel(time_zero, tick=False):
            msg_id = self.send_message_with_edit_history_disabled(
                bot, {"type": "channel", "to": orjson.dumps("Denmark").decode(), "topic": "topic"}
            )
        url = f"/api/v1/messages/{msg_id}"

        # The limits aren't checked, and the edit history isn't read or written.
        with self.settings(MAX_CONTENT_EDITS_PER_MESSAGE_BY_BOTS=1), queries_captured() as queries:
            for version in range(1, 4):
                with time_machine.travel(time_zero + timedelta(seconds=version), tick=False):
                    result = self.api_patch(bot, url, {"content": f"version {version}"})
                self.assert_json_success(result)
        for query in queries:
            self.assertNotIn("octet_length", query.sql)
            self.assertNotIn('"edit_history"', query.sql)
        message = Message.objects.get(id=msg_id)
        self.assertEqual(message.content, "version 3")
        self.assertIsNone(message.edit_history)
        self.assertIsNone(message.last_edit_time)
        self.assertEqual(message.last_unrecorded_edit_time, time_zero + timedelta(seconds=3))

        message_dict = self.assert_json_success(self.api_get(bot, url))["message"]
        self.assertTrue(message_dict["edit_history_disabled"])
        self.assertEqual(message_dict["last_edit_timestamp"], datetime_to_timestamp(time_zero) + 3)
        self.assertNotIn("edit_history", message_dict)
        self.assertNotIn("last_unrecorded_edit_timestamp", message_dict)

    def test_direct_message_content_edits_with_edit_history_disabled(self) -> None:
        bot = self.example_user("default_bot")
        hamlet = self.example_user("hamlet")
        msg_id = self.send_message_with_edit_history_disabled(
            bot, {"type": "direct", "to": orjson.dumps([hamlet.id]).decode()}
        )
        with queries_captured() as queries:
            result = self.api_patch(bot, f"/api/v1/messages/{msg_id}", {"content": "version 1"})
        self.assert_json_success(result)
        for query in queries:
            self.assertNotIn('"edit_history"', query.sql)
        message = Message.objects.get(id=msg_id)
        self.assertEqual(message.content, "version 1")
        self.assertIsNone(message.edit_history)
        self.assertIsNone(message.last_edit_time)
        self.assertIsNotNone(message.last_unrecorded_edit_time)

    def test_moves_with_edit_history_disabled(self) -> None:
        bot = self.example_user("default_bot")
        iago = self.example_user("iago")
        self.subscribe(bot, "Denmark")
        time_zero = timezone_now().replace(microsecond=0)
        sent_timestamp = datetime_to_timestamp(time_zero)
        with time_machine.travel(time_zero, tick=False):
            msg_id = self.send_message_with_edit_history_disabled(
                bot, {"type": "channel", "to": orjson.dumps("Denmark").decode(), "topic": "topic 0"}
            )
        url = f"/api/v1/messages/{msg_id}"

        def edit(user: UserProfile, request: dict[str, str], seconds: int) -> None:
            with time_machine.travel(time_zero + timedelta(seconds=seconds), tick=False):
                self.assert_json_success(self.api_patch(user, url, request))

        def fetch() -> dict[str, object]:
            return self.assert_json_success(self.api_get(bot, url))["message"]

        edit(bot, {"content": "version 1"}, 1)
        edit(iago, {"topic": "topic 1"}, 2)
        message_dict = fetch()
        self.assertEqual(
            message_dict["edit_history"],
            [
                {
                    "prev_topic": "topic 0",
                    "topic": "topic 1",
                    "timestamp": sent_timestamp + 2,
                    "user_id": iago.id,
                }
            ],
        )
        self.assertEqual(message_dict["last_edit_timestamp"], sent_timestamp + 1)
        self.assertEqual(message_dict["last_moved_timestamp"], sent_timestamp + 2)

        edit(bot, {"content": "version 2"}, 3)
        message_dict = fetch()
        self.assertEqual(message_dict["last_edit_timestamp"], sent_timestamp + 3)
        self.assertEqual(message_dict["last_moved_timestamp"], sent_timestamp + 2)

        edit(bot, {"content": "version 3", "topic": "topic 2"}, 4)
        edit_history = orjson.loads(assert_is_not_none(Message.objects.get(id=msg_id).edit_history))
        self.assertEqual(
            edit_history[0],
            {
                "prev_topic": "topic 1",
                "topic": "topic 2",
                "timestamp": sent_timestamp + 4,
                "user_id": bot.id,
            },
        )
        message_dict = fetch()
        self.assertEqual(message_dict["last_edit_timestamp"], sent_timestamp + 4)
        self.assertEqual(message_dict["last_moved_timestamp"], sent_timestamp + 4)

        # The organization shows all edit history, but this message's
        # history has only its moves.
        result = self.api_get(iago, f"/api/v1/messages/{msg_id}/history")
        self.assertEqual(
            self.assert_json_success(result)["message_history"],
            [
                {"topic": "topic 0", "timestamp": sent_timestamp, "user_id": bot.id},
                {
                    "prev_topic": "topic 0",
                    "topic": "topic 1",
                    "timestamp": sent_timestamp + 2,
                    "user_id": iago.id,
                },
                {
                    "prev_topic": "topic 1",
                    "topic": "topic 2",
                    "timestamp": sent_timestamp + 4,
                    "user_id": bot.id,
                },
            ],
        )

    def test_disable_edit_history_when_editing(self) -> None:
        bot = self.example_user("default_bot")
        hamlet = self.example_user("hamlet")
        msg_id = self.send_personal_message(bot, hamlet, "version 0")
        url = f"/api/v1/messages/{msg_id}"
        disable = {"disable_edit_history": orjson.dumps(True).decode()}
        enable = {"disable_edit_history": orjson.dumps(False).decode()}
        time_zero = timezone_now().replace(microsecond=0)

        def edit(request: dict[str, str], seconds: int) -> "TestHttpResponse":
            with time_machine.travel(time_zero + timedelta(seconds=seconds), tick=False):
                return self.api_patch(bot, url, request)

        with self.settings(MAX_CONTENT_EDITS_PER_MESSAGE_BY_BOTS=1):
            self.assert_json_success(edit({"content": "version 1", **enable}, 1))
            self.assert_edit_history_limit_error(edit({"content": "version 2"}, 2), for_bot=True)

            self.assert_json_success(edit({"content": "version 2", **disable}, 3))
            self.assert_json_success(edit({"content": "version 3"}, 4))
        message = Message.objects.get(id=msg_id)
        self.assertTrue(message.edit_history_disabled)
        self.assertEqual(message.content, "version 3")
        self.assertEqual(message.last_unrecorded_edit_time, time_zero + timedelta(seconds=4))

        edit_history = orjson.loads(assert_is_not_none(message.edit_history))
        self.assertEqual([event["prev_content"] for event in edit_history], ["version 0"])
        message_dict = self.assert_json_success(self.api_get(bot, url))["message"]
        self.assertEqual(message_dict["edit_history"], [])
        self.assertEqual(message_dict["last_edit_timestamp"], datetime_to_timestamp(time_zero) + 4)
        with mock.patch("zerver.views.message_edit.highlight_html_differences") as mock_html_diff:
            result = self.api_get(hamlet, f"/api/v1/messages/{msg_id}/history")
        mock_html_diff.assert_not_called()
        message_history = self.assert_json_success(result)["message_history"]
        self.assertEqual(
            [set(snapshot) for snapshot in message_history], [{"topic", "timestamp", "user_id"}]
        )

        self.assert_json_error(
            edit({"content": "version 4", **enable}, 5),
            "Edit history can't be enabled again once it's disabled.",
        )
        message = Message.objects.get(id=msg_id)
        self.assertTrue(message.edit_history_disabled)
        self.assertEqual(message.content, "version 3")

        other_bot = self.create_test_bot("other", hamlet)
        self.subscribe(bot, "Denmark")
        self.subscribe(other_bot, "Denmark")

        msg_id = self.send_stream_message(bot, "Denmark", "version 0", "status")
        result = self.api_patch(bot, f"/api/v1/messages/{msg_id}", {"topic": "moved", **disable})
        self.assert_json_success(result)
        message = Message.objects.get(id=msg_id)
        self.assertTrue(message.edit_history_disabled)
        edit_history = orjson.loads(assert_is_not_none(message.edit_history))
        self.assertEqual(
            [(event["prev_topic"], event["topic"]) for event in edit_history], [("status", "moved")]
        )

        for user, msg_id in [
            (hamlet, self.send_stream_message(hamlet, "Denmark", "version 0")),
            (other_bot, self.send_stream_message(bot, "Denmark", "version 0")),
        ]:
            result = self.api_patch(user, f"/api/v1/messages/{msg_id}", {"topic": "new", **disable})
            self.assert_json_error(
                result, "Only bots can disable edit history, and only for messages they sent."
            )
            self.assertFalse(Message.objects.get(id=msg_id).edit_history_disabled)

    def test_edit_history_unedited(self) -> None:
        self.login("hamlet")

        msg_id = self.send_stream_message(
            self.example_user("hamlet"),
            "Denmark",
            topic_name="editing",
            content="This message has not been edited.",
        )

        result = self.client_get(f"/json/messages/{msg_id}/history")

        message_history = self.assert_json_success(result)["message_history"]
        self.assert_length(message_history, 1)

    def test_mentions_for_message_updates(self) -> None:
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")

        self.login_user(hamlet)
        self.subscribe(hamlet, "Denmark")
        self.subscribe(cordelia, "Denmark")

        msg_id = self.send_stream_message(
            hamlet, "Denmark", content="@**Cordelia, Lear's daughter**"
        )
        message = Message.objects.get(id=msg_id)

        mention_user_ids = get_mentions_for_message_updates(message)
        self.assertEqual(mention_user_ids, {cordelia.id})

        self.soft_deactivate_user(cordelia)
        mention_user_ids = get_mentions_for_message_updates(message)
        self.assertEqual(mention_user_ids, {cordelia.id})

        msg_id = self.send_stream_message(hamlet, "Denmark", content="no mention")
        message = Message.objects.get(id=msg_id)

        with self.assert_database_query_count(1):
            mention_user_ids = get_mentions_for_message_updates(message)
        self.assertEqual(mention_user_ids, set())

    def test_edit_and_moved_timestamps(self) -> None:
        self.login("hamlet")
        hamlet = self.example_user("hamlet")
        stream_1 = self.make_stream("stream 1")
        stream_2 = self.make_stream("stream 2")
        self.subscribe(hamlet, stream_1.name)
        self.subscribe(hamlet, stream_2.name)
        time_zero = timezone_now().replace(microsecond=0)

        with time_machine.travel(time_zero, tick=False):
            first_message_id = self.send_stream_message(
                self.example_user("hamlet"),
                "stream 1",
                topic_name="topic 1",
                content="content 1",
            )

        first_message_edit_time = time_zero + timedelta(seconds=1)
        with time_machine.travel(first_message_edit_time, tick=False):
            result = self.client_patch(
                f"/json/messages/{first_message_id}",
                {
                    "content": "content 2",
                },
            )
            self.assert_json_success(result)
            message_fetch_result = self.client_get(
                f"/json/messages/{first_message_id}",
            )
            self.assert_json_success(message_fetch_result)
            message_dict = orjson.loads(message_fetch_result.content)["message"]
            self.assertEqual(
                message_dict["last_edit_timestamp"], datetime_to_timestamp(first_message_edit_time)
            )
            self.assertNotIn("last_moved_timestamp", message_dict)

        first_message_move_time = time_zero + timedelta(seconds=2)
        with time_machine.travel(first_message_move_time, tick=False):
            result = self.client_patch(
                f"/json/messages/{first_message_id}",
                {
                    "topic": "topic 2",
                },
            )
            self.assert_json_success(result)
            message_fetch_result = self.client_get(
                f"/json/messages/{first_message_id}",
            )
            self.assert_json_success(message_fetch_result)
            message_dict = orjson.loads(message_fetch_result.content)["message"]
            self.assertEqual(
                message_dict["last_edit_timestamp"], datetime_to_timestamp(first_message_edit_time)
            )
            self.assertEqual(
                message_dict["last_moved_timestamp"], datetime_to_timestamp(first_message_move_time)
            )

        with time_machine.travel(time_zero, tick=False):
            second_message_id = self.send_stream_message(
                self.example_user("hamlet"),
                "stream 2",
                topic_name="topic 2",
                content="content 2",
            )

        second_message_move_time = time_zero + timedelta(minutes=1)
        with time_machine.travel(second_message_move_time, tick=False):
            result = self.client_patch(
                f"/json/messages/{second_message_id}",
                {
                    "stream_id": stream_1.id,
                },
            )
            message_fetch_result = self.client_get(
                f"/json/messages/{second_message_id}",
            )
            self.assert_json_success(message_fetch_result)
            message_dict = orjson.loads(message_fetch_result.content)["message"]
            self.assert_json_success(result)
            self.assertNotIn("last_edit_timestamp", message_dict)
            self.assertEqual(
                message_dict["last_moved_timestamp"],
                datetime_to_timestamp(second_message_move_time),
            )

    def test_edit_cases(self) -> None:
        """This test verifies the accuracy of construction of Zulip's edit
        history data structures."""
        self.login("hamlet")
        hamlet = self.example_user("hamlet")
        stream_1 = self.make_stream("stream 1")
        stream_2 = self.make_stream("stream 2")
        stream_3 = self.make_stream("stream 3")
        self.subscribe(hamlet, stream_1.name)
        self.subscribe(hamlet, stream_2.name)
        self.subscribe(hamlet, stream_3.name)
        msg_id = self.send_stream_message(
            self.example_user("hamlet"), "stream 1", topic_name="topic 1", content="content 1"
        )

        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "content 2",
            },
        )
        self.assert_json_success(result)
        history = orjson.loads(assert_is_not_none(Message.objects.get(id=msg_id).edit_history))
        self.assertEqual(history[0]["prev_content"], "content 1")
        self.assertEqual(history[0]["user_id"], hamlet.id)
        self.assertEqual(
            set(history[0].keys()),
            {
                "timestamp",
                "prev_content",
                "user_id",
                "prev_rendered_content",
                "prev_rendered_content_version",
            },
        )

        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "topic": "topic 2",
            },
        )
        self.assert_json_success(result)
        history = orjson.loads(assert_is_not_none(Message.objects.get(id=msg_id).edit_history))
        self.assertEqual(history[0]["prev_topic"], "topic 1")
        self.assertEqual(history[0]["topic"], "topic 2")
        self.assertEqual(history[0]["user_id"], hamlet.id)
        self.assertEqual(
            set(history[0].keys()),
            {"timestamp", "prev_topic", "topic", "user_id"},
        )

        self.login("iago")
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "stream_id": stream_2.id,
            },
        )
        self.assert_json_success(result)
        history = orjson.loads(assert_is_not_none(Message.objects.get(id=msg_id).edit_history))
        self.assertEqual(history[0]["prev_stream"], stream_1.id)
        self.assertEqual(history[0]["stream"], stream_2.id)
        self.assertEqual(history[0]["user_id"], self.example_user("iago").id)
        self.assertEqual(set(history[0].keys()), {"timestamp", "prev_stream", "stream", "user_id"})

        self.login("hamlet")
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "content 3",
                "topic": "topic 3",
            },
        )
        self.assert_json_success(result)
        history = orjson.loads(assert_is_not_none(Message.objects.get(id=msg_id).edit_history))
        self.assertEqual(history[0]["prev_content"], "content 2")
        self.assertEqual(history[0]["prev_topic"], "topic 2")
        self.assertEqual(history[0]["topic"], "topic 3")
        self.assertEqual(history[0]["user_id"], hamlet.id)
        self.assertEqual(
            set(history[0].keys()),
            {
                "timestamp",
                "prev_topic",
                "topic",
                "prev_content",
                "user_id",
                "prev_rendered_content",
                "prev_rendered_content_version",
            },
        )

        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "content 4",
            },
        )
        self.assert_json_success(result)
        history = orjson.loads(assert_is_not_none(Message.objects.get(id=msg_id).edit_history))
        self.assertEqual(history[0]["prev_content"], "content 3")
        self.assertEqual(history[0]["user_id"], hamlet.id)

        self.login("iago")
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "topic": "topic 4",
                "stream_id": stream_3.id,
            },
        )
        self.assert_json_success(result)
        history = orjson.loads(assert_is_not_none(Message.objects.get(id=msg_id).edit_history))
        self.assertEqual(history[0]["prev_topic"], "topic 3")
        self.assertEqual(history[0]["topic"], "topic 4")
        self.assertEqual(history[0]["prev_stream"], stream_2.id)
        self.assertEqual(history[0]["stream"], stream_3.id)
        self.assertEqual(history[0]["user_id"], self.example_user("iago").id)
        self.assertEqual(
            set(history[0].keys()),
            {
                "timestamp",
                "prev_topic",
                "topic",
                "prev_stream",
                "stream",
                "user_id",
            },
        )

        # Now, we verify that all of the edits stored in the message.edit_history
        # have the correct data structure
        history = orjson.loads(assert_is_not_none(Message.objects.get(id=msg_id).edit_history))

        self.assertEqual(history[0]["prev_topic"], "topic 3")
        self.assertEqual(history[0]["topic"], "topic 4")
        self.assertEqual(history[0]["stream"], stream_3.id)
        self.assertEqual(history[0]["prev_stream"], stream_2.id)

        self.assertEqual(history[1]["prev_content"], "content 3")

        self.assertEqual(history[2]["prev_topic"], "topic 2")
        self.assertEqual(history[2]["topic"], "topic 3")
        self.assertEqual(history[2]["prev_content"], "content 2")

        self.assertEqual(history[3]["stream"], stream_2.id)
        self.assertEqual(history[3]["prev_stream"], stream_1.id)

        self.assertEqual(history[4]["prev_topic"], "topic 1")
        self.assertEqual(history[4]["topic"], "topic 2")

        self.assertEqual(history[5]["prev_content"], "content 1")

        # Now, we verify that the edit history data sent back has the
        # correct filled-out fields
        message_edit_history = self.client_get(f"/json/messages/{msg_id}/history")

        json_response = orjson.loads(message_edit_history.content)

        # We reverse the message history view output so that the IDs line up with the above.
        message_history = list(reversed(json_response["message_history"]))
        for i, entry in enumerate(message_history):
            expected_entries = {"content", "rendered_content", "topic", "timestamp", "user_id"}
            if i in {0, 2, 4}:
                expected_entries.add("prev_topic")
                expected_entries.add("topic")
            if i in {1, 2, 5}:
                expected_entries.add("prev_content")
                expected_entries.add("prev_rendered_content")
                expected_entries.add("content_html_diff")
            if i in {0, 3}:
                expected_entries.add("prev_stream")
                expected_entries.add("stream")
            self.assertEqual(expected_entries, set(entry.keys()))
        self.assert_length(message_history, 7)
        self.assertEqual(message_history[0]["topic"], "topic 4")
        self.assertEqual(message_history[0]["prev_topic"], "topic 3")
        self.assertEqual(message_history[0]["stream"], stream_3.id)
        self.assertEqual(message_history[0]["prev_stream"], stream_2.id)
        self.assertEqual(message_history[0]["content"], "content 4")

        self.assertEqual(message_history[1]["topic"], "topic 3")
        self.assertEqual(message_history[1]["content"], "content 4")
        self.assertEqual(message_history[1]["prev_content"], "content 3")

        self.assertEqual(message_history[2]["topic"], "topic 3")
        self.assertEqual(message_history[2]["prev_topic"], "topic 2")
        self.assertEqual(message_history[2]["content"], "content 3")
        self.assertEqual(message_history[2]["prev_content"], "content 2")

        self.assertEqual(message_history[3]["topic"], "topic 2")
        self.assertEqual(message_history[3]["stream"], stream_2.id)
        self.assertEqual(message_history[3]["prev_stream"], stream_1.id)
        self.assertEqual(message_history[3]["content"], "content 2")

        self.assertEqual(message_history[4]["topic"], "topic 2")
        self.assertEqual(message_history[4]["prev_topic"], "topic 1")
        self.assertEqual(message_history[4]["content"], "content 2")

        self.assertEqual(message_history[5]["topic"], "topic 1")
        self.assertEqual(message_history[5]["content"], "content 2")
        self.assertEqual(message_history[5]["prev_content"], "content 1")

        self.assertEqual(message_history[6]["content"], "content 1")
        self.assertEqual(message_history[6]["topic"], "topic 1")

    def test_visible_edit_history_for_message(self) -> None:
        user = self.example_user("hamlet")
        self.login("hamlet")
        stream_1 = self.make_stream("stream 1")
        stream_2 = self.make_stream("stream 2")
        stream_3 = self.make_stream("stream 3")
        self.subscribe(user, stream_1.name)
        self.subscribe(user, stream_2.name)
        msg_id = self.send_stream_message(
            self.example_user("hamlet"),
            "stream 1",
            topic_name="topic 1",
            content="CANARY 1",
        )

        result_1 = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "CANARY 2",
            },
        )
        self.assert_json_success(result_1)

        result_2 = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "topic": "topic 2",
            },
        )
        self.assert_json_success(result_2)

        result_3 = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "stream_id": stream_2.id,
            },
        )
        self.assert_json_success(result_3)

        result_4 = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "topic": "topic 3",
                "content": "CANARY 3",
            },
        )
        self.assert_json_success(result_4)

        result_5 = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "topic": "topic 4",
                "stream_id": stream_3.id,
            },
        )
        self.assert_json_success(result_5)

        do_set_realm_property(
            user.realm,
            "message_edit_history_visibility_policy",
            MessageEditHistoryVisibilityPolicyEnum.none,
            acting_user=None,
        )
        result_message_edit_history_none = self.client_get(f"/json/messages/{msg_id}/history")
        self.assert_json_error(
            result_message_edit_history_none,
            "Message edit history is disabled in this organization",
        )

        do_set_realm_property(
            user.realm,
            "message_edit_history_visibility_policy",
            MessageEditHistoryVisibilityPolicyEnum.moves,
            acting_user=None,
        )
        with mock.patch("zerver.views.message_edit.highlight_html_differences") as mock_html_diff:
            result_message_edit_history_moves_only = self.client_get(
                f"/json/messages/{msg_id}/history"
            )
        mock_html_diff.assert_not_called()
        json_response = orjson.loads(result_message_edit_history_moves_only.content)
        message_edit_history_moves_only = json_response["message_history"]

        self.assertNotIn(b"CANARY", result_message_edit_history_moves_only.content)
        for edit_history_entry in message_edit_history_moves_only:
            self.assertNotIn("content", edit_history_entry)
            self.assertNotIn("rendered_content", edit_history_entry)
            self.assertNotIn("prev_content", edit_history_entry)
            self.assertNotIn("prev_rendered_content", edit_history_entry)
            self.assertNotIn("content_html_diff", edit_history_entry)

        self.assert_length(message_edit_history_moves_only, 5)
        self.assertEqual(message_edit_history_moves_only[0]["topic"], "topic 1")

        self.assertEqual(message_edit_history_moves_only[1]["topic"], "topic 2")
        self.assertEqual(message_edit_history_moves_only[1]["prev_topic"], "topic 1")

        self.assertEqual(message_edit_history_moves_only[2]["topic"], "topic 2")
        self.assertEqual(message_edit_history_moves_only[2]["stream"], stream_2.id)
        self.assertEqual(message_edit_history_moves_only[2]["prev_stream"], stream_1.id)

        self.assertEqual(message_edit_history_moves_only[3]["topic"], "topic 3")
        self.assertEqual(message_edit_history_moves_only[3]["prev_topic"], "topic 2")

        self.assertEqual(message_edit_history_moves_only[4]["topic"], "topic 4")
        self.assertEqual(message_edit_history_moves_only[4]["prev_topic"], "topic 3")
        self.assertEqual(message_edit_history_moves_only[4]["stream"], stream_3.id)
        self.assertEqual(message_edit_history_moves_only[4]["prev_stream"], stream_2.id)

        do_set_realm_property(
            user.realm,
            "message_edit_history_visibility_policy",
            MessageEditHistoryVisibilityPolicyEnum.all,
            acting_user=None,
        )
        result_message_edit_history_all = self.client_get(f"/json/messages/{msg_id}/history")
        json_response = orjson.loads(result_message_edit_history_all.content)
        message_edit_history_all = json_response["message_history"]

        self.assert_length(message_edit_history_all, 6)
        self.assertEqual(message_edit_history_all[0]["content"], "CANARY 1")
        self.assertEqual(message_edit_history_all[0]["topic"], "topic 1")

        self.assertEqual(message_edit_history_all[1]["content"], "CANARY 2")
        self.assertEqual(message_edit_history_all[1]["prev_content"], "CANARY 1")
        self.assertEqual(message_edit_history_all[1]["topic"], "topic 1")

        self.assertEqual(message_edit_history_all[2]["content"], "CANARY 2")
        self.assertEqual(message_edit_history_all[2]["topic"], "topic 2")
        self.assertEqual(message_edit_history_all[2]["prev_topic"], "topic 1")

        self.assertEqual(message_edit_history_all[3]["content"], "CANARY 2")
        self.assertEqual(message_edit_history_all[3]["topic"], "topic 2")
        self.assertEqual(message_edit_history_all[3]["stream"], stream_2.id)
        self.assertEqual(message_edit_history_all[3]["prev_stream"], stream_1.id)

        self.assertEqual(message_edit_history_all[4]["content"], "CANARY 3")
        self.assertEqual(message_edit_history_all[4]["prev_content"], "CANARY 2")
        self.assertEqual(message_edit_history_all[4]["topic"], "topic 3")
        self.assertEqual(message_edit_history_all[4]["prev_topic"], "topic 2")

        self.assertEqual(message_edit_history_all[5]["content"], "CANARY 3")
        self.assertEqual(message_edit_history_all[5]["topic"], "topic 4")
        self.assertEqual(message_edit_history_all[5]["prev_topic"], "topic 3")
        self.assertEqual(message_edit_history_all[5]["stream"], stream_3.id)
        self.assertEqual(message_edit_history_all[5]["prev_stream"], stream_2.id)

    def test_visible_edit_history_with_raw_events(self) -> None:
        # visible_edit_history_for_message is also called from
        # messages_for_ids with the raw EditHistoryEvent shape stored
        # in the database, where topic/user_id/stream are only present
        # when those fields changed in that event. Verify that each
        # event shape is handled without KeyError and that no content
        # fields leak through.
        moves_policy = MessageEditHistoryVisibilityPolicyEnum.moves.value

        stream_only_move: list[FormattedEditHistoryEvent] = [
            {"timestamp": 1234, "user_id": 5, "prev_stream": 1, "stream": 2}
        ]
        self.assertEqual(
            visible_edit_history_for_message(moves_policy, stream_only_move),
            [{"timestamp": 1234, "user_id": 5, "stream": 2, "prev_stream": 1}],
        )

        topic_only_move: list[FormattedEditHistoryEvent] = [
            {"timestamp": 1234, "user_id": 5, "prev_topic": "a", "topic": "b"}
        ]
        self.assertEqual(
            visible_edit_history_for_message(moves_policy, topic_only_move),
            [{"timestamp": 1234, "user_id": 5, "topic": "b", "prev_topic": "a"}],
        )

        content_only_edit: list[FormattedEditHistoryEvent] = [
            {
                "timestamp": 1234,
                "user_id": 5,
                "prev_content": "old",
                "prev_rendered_content": "<p>old</p>",
            }
        ]
        self.assertEqual(visible_edit_history_for_message(moves_policy, content_only_edit), [])

        # Pre-March-2017 events have user_id == None (see EditHistoryEvent).
        null_user_id: list[FormattedEditHistoryEvent] = [
            {"timestamp": 1234, "user_id": None, "prev_topic": "a", "topic": "b"}
        ]
        self.assertEqual(
            visible_edit_history_for_message(moves_policy, null_user_id),
            [{"timestamp": 1234, "user_id": None, "topic": "b", "prev_topic": "a"}],
        )

        # Combined content+topic edit: content fields must not leak.
        content_and_topic: list[FormattedEditHistoryEvent] = [
            {
                "timestamp": 1234,
                "user_id": 5,
                "prev_topic": "a",
                "topic": "b",
                "prev_content": "old",
                "prev_rendered_content": "<p>old</p>",
            }
        ]
        self.assertEqual(
            visible_edit_history_for_message(moves_policy, content_and_topic),
            [{"timestamp": 1234, "user_id": 5, "topic": "b", "prev_topic": "a"}],
        )

    def test_edit_message_content_limit(self) -> None:
        def set_message_editing_params(
            allow_message_editing: bool,
            message_content_edit_limit_seconds: int | str,
            can_move_messages_between_topics_group: NamedUserGroup,
        ) -> None:
            result = self.client_patch(
                "/json/realm",
                {
                    "allow_message_editing": orjson.dumps(allow_message_editing).decode(),
                    "message_content_edit_limit_seconds": orjson.dumps(
                        message_content_edit_limit_seconds
                    ).decode(),
                    "can_move_messages_between_topics_group": orjson.dumps(
                        {
                            "new": can_move_messages_between_topics_group.id,
                        }
                    ).decode(),
                },
            )
            self.assert_json_success(result)

        def do_edit_message_assert_success(
            id_: int, unique_str: str, topic_only: bool = False
        ) -> None:
            new_topic_name = "topic" + unique_str
            new_content = "content" + unique_str
            params_dict = {"topic": new_topic_name}
            if not topic_only:
                params_dict["content"] = new_content
            result = self.client_patch(f"/json/messages/{id_}", params_dict)
            self.assert_json_success(result)
            if topic_only:
                self.assertEqual(Message.objects.get(id=id_).topic_name(), new_topic_name)
            else:
                self.check_message(id_, topic_name=new_topic_name, content=new_content)

        def do_edit_message_assert_error(
            id_: int, unique_str: str, error: str, topic_only: bool = False
        ) -> None:
            message = Message.objects.get(id=id_)
            old_topic_name = message.topic_name()
            old_content = message.content
            new_topic_name = "topic" + unique_str
            new_content = "content" + unique_str
            params_dict = {"topic": new_topic_name}
            if not topic_only:
                params_dict["content"] = new_content
            result = self.client_patch(f"/json/messages/{id_}", params_dict)
            message = Message.objects.get(id=id_)
            self.assert_json_error(result, error)

            msg = Message.objects.get(id=id_)
            self.assertEqual(msg.topic_name(), old_topic_name)
            self.assertEqual(msg.content, old_content)

        self.login("iago")
        # send a message in the past
        id_ = self.send_stream_message(
            self.example_user("iago"), "Denmark", content="content", topic_name="topic"
        )
        message = Message.objects.get(id=id_)
        message.date_sent -= timedelta(seconds=180)
        message.save()

        administrators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.ADMINISTRATORS,
            realm_for_sharding=get_realm("zulip"),
            is_system_group=True,
        )

        # test the various possible message editing settings
        # high enough time limit, all edits allowed
        set_message_editing_params(True, 240, administrators_system_group)
        do_edit_message_assert_success(id_, "A")

        # out of time, only topic editing allowed
        set_message_editing_params(True, 120, administrators_system_group)
        do_edit_message_assert_success(id_, "B", True)
        do_edit_message_assert_error(id_, "C", "The time limit for editing this message has passed")

        # infinite time, all edits allowed
        set_message_editing_params(True, "unlimited", administrators_system_group)
        do_edit_message_assert_success(id_, "D")

        # without allow_message_editing, editing content is not allowed but
        # editing topic is allowed if topic-edit time limit has not passed
        # irrespective of content-edit time limit.
        set_message_editing_params(False, 240, administrators_system_group)
        do_edit_message_assert_success(id_, "B", True)

        set_message_editing_params(False, 240, administrators_system_group)
        do_edit_message_assert_success(id_, "E", True)
        set_message_editing_params(False, 120, administrators_system_group)
        do_edit_message_assert_success(id_, "F", True)
        set_message_editing_params(False, "unlimited", administrators_system_group)
        do_edit_message_assert_success(id_, "G", True)

    def test_edit_message_in_archived_stream(self) -> None:
        user = self.example_user("hamlet")
        self.login("hamlet")
        stream_name = "archived stream"
        archived_stream = self.make_stream(stream_name)
        self.subscribe(user, stream_name)
        msg_id = self.send_stream_message(
            user, "archived stream", topic_name="editing", content="before edit"
        )
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "content after edit",
            },
        )
        self.assert_json_success(result)

        do_deactivate_stream(archived_stream, acting_user=None)

        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "editing second time",
            },
        )
        self.assert_json_error(result, "Invalid message(s)")

    def test_can_move_messages_between_topics_group(self) -> None:
        def set_message_editing_params(
            allow_message_editing: bool,
            message_content_edit_limit_seconds: int | str,
            can_move_messages_between_topics_group: NamedUserGroup,
        ) -> None:
            self.login("iago")
            result = self.client_patch(
                "/json/realm",
                {
                    "allow_message_editing": orjson.dumps(allow_message_editing).decode(),
                    "message_content_edit_limit_seconds": orjson.dumps(
                        message_content_edit_limit_seconds
                    ).decode(),
                    "can_move_messages_between_topics_group": orjson.dumps(
                        {
                            "new": can_move_messages_between_topics_group.id,
                        }
                    ).decode(),
                },
            )
            self.assert_json_success(result)

        def do_edit_message_assert_success(id_: int, unique_str: str, acting_user: str) -> None:
            self.login(acting_user)
            new_topic_name = "topic" + unique_str
            params_dict = {"topic": new_topic_name}
            result = self.client_patch(f"/json/messages/{id_}", params_dict)
            self.assert_json_success(result)
            self.assertEqual(Message.objects.get(id=id_).topic_name(), new_topic_name)

        def do_edit_message_assert_error(
            id_: int, unique_str: str, error: str, acting_user: str
        ) -> None:
            self.login(acting_user)
            message = Message.objects.get(id=id_)
            old_topic_name = message.topic_name()
            old_content = message.content
            new_topic_name = "topic" + unique_str
            params_dict = {"topic": new_topic_name}
            result = self.client_patch(f"/json/messages/{id_}", params_dict)
            message = Message.objects.get(id=id_)
            self.assert_json_error(result, error)
            msg = Message.objects.get(id=id_)
            self.assertEqual(msg.topic_name(), old_topic_name)
            self.assertEqual(msg.content, old_content)

        # send a message in the past
        id_ = self.send_stream_message(
            self.example_user("hamlet"), "Denmark", content="content", topic_name="topic"
        )
        message = Message.objects.get(id=id_)
        message.date_sent -= timedelta(seconds=180)
        message.save()

        # Guest user must be subscribed to the stream to access the message.
        polonius = self.example_user("polonius")
        realm = polonius.realm
        self.subscribe(polonius, "Denmark")

        administrators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.ADMINISTRATORS, realm_for_sharding=realm, is_system_group=True
        )
        full_members_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.FULL_MEMBERS, realm_for_sharding=realm, is_system_group=True
        )
        members_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MEMBERS, realm_for_sharding=realm, is_system_group=True
        )
        moderators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MODERATORS, realm_for_sharding=realm, is_system_group=True
        )
        everyone_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.EVERYONE, realm_for_sharding=realm, is_system_group=True
        )
        nobody_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.NOBODY, realm_for_sharding=realm, is_system_group=True
        )

        # any user can edit the topic of a message
        set_message_editing_params(True, "unlimited", everyone_system_group)
        do_edit_message_assert_success(id_, "A", "polonius")

        # only members can edit topic of a message
        set_message_editing_params(True, "unlimited", members_system_group)
        do_edit_message_assert_error(
            id_, "B", "You don't have permission to edit this message", "polonius"
        )
        do_edit_message_assert_success(id_, "B", "cordelia")

        # only full members can edit topic of a message
        set_message_editing_params(True, "unlimited", full_members_system_group)

        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")

        cordelia.date_joined = timezone_now() - timedelta(days=9)
        cordelia.save()
        hamlet.date_joined = timezone_now() - timedelta(days=9)
        hamlet.save()

        do_set_realm_property(cordelia.realm, "waiting_period_threshold", 10, acting_user=None)
        do_edit_message_assert_error(
            id_, "C", "You don't have permission to edit this message", "cordelia"
        )
        # User who sent the message but is not a full member cannot edit
        # the topic
        do_edit_message_assert_error(
            id_, "C", "You don't have permission to edit this message", "hamlet"
        )

        do_set_realm_property(cordelia.realm, "waiting_period_threshold", 8, acting_user=None)
        do_edit_message_assert_success(id_, "C", "cordelia")
        do_edit_message_assert_success(id_, "CD", "hamlet")

        # only moderators can edit topic of a message
        set_message_editing_params(True, "unlimited", moderators_system_group)
        do_edit_message_assert_error(
            id_, "D", "You don't have permission to edit this message", "cordelia"
        )
        # even user who sent the message but is not a moderator cannot edit the topic.
        do_edit_message_assert_error(
            id_, "D", "You don't have permission to edit this message", "hamlet"
        )
        do_edit_message_assert_success(id_, "D", "shiva")

        # only admins can edit the topics of messages
        set_message_editing_params(True, "unlimited", administrators_system_group)
        do_edit_message_assert_error(
            id_, "E", "You don't have permission to edit this message", "shiva"
        )
        do_edit_message_assert_success(id_, "E", "iago")

        set_message_editing_params(True, "unlimited", nobody_system_group)
        # owners and admins are allowed to edit the topics via channel-level
        # `can_move_messages_within_channel_group` permission
        do_edit_message_assert_success(id_, "H", "desdemona")
        do_edit_message_assert_success(id_, "I", "iago")
        do_edit_message_assert_error(
            id_, "E", "You don't have permission to edit this message", "shiva"
        )

        # users can edit topics even if allow_message_editing is False
        set_message_editing_params(False, "unlimited", everyone_system_group)
        do_edit_message_assert_success(id_, "D", "cordelia")

        # non-admin users cannot edit topics sent > 1 week ago including
        # sender of the message.
        message.date_sent -= timedelta(seconds=604900)
        message.save()
        set_message_editing_params(True, "unlimited", everyone_system_group)
        do_edit_message_assert_success(id_, "E", "iago")
        do_edit_message_assert_success(id_, "F", "shiva")
        do_edit_message_assert_error(
            id_, "G", "The time limit for editing this message's topic has passed.", "cordelia"
        )
        do_edit_message_assert_error(
            id_, "G", "The time limit for editing this message's topic has passed.", "hamlet"
        )

        # topic edit permissions apply on "no topic" messages as well
        message.set_topic_name("(no topic)")
        message.save()
        do_edit_message_assert_error(
            id_, "G", "The time limit for editing this message's topic has passed.", "cordelia"
        )

        # set the topic edit limit to two weeks
        do_set_realm_property(
            hamlet.realm,
            "move_messages_within_stream_limit_seconds",
            604800 * 2,
            acting_user=None,
        )
        do_edit_message_assert_success(id_, "G", "cordelia")
        do_edit_message_assert_success(id_, "H", "hamlet")

        # Test for checking setting for non-system user group.
        user_group = check_add_user_group(
            realm, "new_group", [polonius, cordelia], acting_user=cordelia
        )
        set_message_editing_params(True, "unlimited", user_group)
        # Polonius and Cordelia are in the allowed user group, so can move messages.
        do_edit_message_assert_success(id_, "I", "polonius")
        do_edit_message_assert_success(id_, "J", "cordelia")
        # Hamlet is not in the allowed user group, so cannot move messages.
        do_edit_message_assert_error(
            id_, "K", "You don't have permission to edit this message", "hamlet"
        )

        # Test for checking the setting for anonymous user group.
        anonymous_user_group = self.create_or_update_anonymous_group_for_setting(
            [cordelia],
            [administrators_system_group],
        )
        do_change_realm_permission_group_setting(
            realm,
            "can_move_messages_between_topics_group",
            anonymous_user_group,
            acting_user=None,
        )
        # Cordelia is the direct member of the anonymous user group, so can move messages.
        do_edit_message_assert_success(id_, "K", "cordelia")
        # Iago is in the `administrators_system_group` subgroup, so can move messages.
        do_edit_message_assert_success(id_, "L", "iago")
        # Shiva is not in the anonymous user group, so cannot move messages.
        do_edit_message_assert_error(
            id_, "M", "You don't have permission to edit this message", "shiva"
        )

    def test_content_edit_not_notified_without_message_access(self) -> None:
        # Editing a message's content must not notify users who can no
        # longer access it.
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        stream_name = "protected history private"
        self.make_stream(stream_name, invite_only=True, history_public_to_subscribers=False)
        self.subscribe(hamlet, stream_name)
        self.subscribe(cordelia, stream_name)
        message_id = self.send_stream_message(hamlet, stream_name, "Hello", topic_name="test")

        # Cordelia received the message, then unsubscribes. So
        # the UserMessage row remains, but can no longer access
        # the message in a protected-history channel.
        self.unsubscribe(cordelia, stream_name)
        self.assertTrue(
            UserMessage.objects.filter(user_profile=cordelia, message_id=message_id).exists()
        )

        self.login("hamlet")
        with self.capture_send_event_calls(expected_num_events=1) as events:
            result = self.client_patch(
                f"/json/messages/{message_id}",
                {"content": "Hello, edited"},
            )
        self.assert_json_success(result)

        self.assertTrue(
            UserMessage.objects.filter(user_profile=cordelia, message_id=message_id).exists()
        )

        self.assertEqual(events[0]["event"]["type"], "update_message")
        notified_user_ids = {user["id"] for user in events[0]["users"]}
        # Hamlet (still subscribed) is notified but Cordelia is not.
        self.assertIn(hamlet.id, notified_user_ids)
        self.assertNotIn(cordelia.id, notified_user_ids)

    @mock.patch("zerver.actions.message_edit.send_event_on_commit")
    def test_topic_wildcard_mention_in_followed_topic(
        self, mock_send_event: mock.MagicMock
    ) -> None:
        stream_name = "Macbeth"
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        self.make_stream(stream_name, history_public_to_subscribers=True)
        self.subscribe(hamlet, stream_name)
        self.subscribe(cordelia, stream_name)
        self.login_user(hamlet)

        do_set_user_topic_visibility_policy(
            user_profile=hamlet,
            stream=get_stream(stream_name, cordelia.realm),
            topic_name="test",
            visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
        )
        message_id = self.send_stream_message(hamlet, stream_name, "Hello everyone")

        users_to_be_notified = sorted(
            [
                {
                    "id": hamlet.id,
                    "flags": ["read", "topic_wildcard_mentioned"],
                },
                {
                    "id": cordelia.id,
                    "flags": [],
                },
            ],
            key=itemgetter("id"),
        )
        result = self.client_patch(
            f"/json/messages/{message_id}",
            {
                "content": "Hello @**topic**",
            },
        )
        self.assert_json_success(result)

        # Extract the send_event call where event type is 'update_message'.
        # Here we assert 'topic_wildcard_mention_in_followed_topic_user_ids'
        # has been set properly.
        called = False
        for call_args in mock_send_event.call_args_list:
            (_arg_realm, arg_event, arg_notified_users) = call_args[0]
            if arg_event.type == "update_message":
                self.assertEqual(arg_event.type, "update_message")
                self.assertEqual(
                    arg_event.topic_wildcard_mention_in_followed_topic_user_ids, [hamlet.id]
                )
                self.assertEqual(
                    sorted(arg_notified_users, key=itemgetter("id")), users_to_be_notified
                )
                called = True
        self.assertTrue(called)

    def test_edit_flags_soft_deactivated_users_without_usermessage(self) -> None:
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        othello = self.example_user("othello")
        self.make_stream("Macbeth")
        for user in [hamlet, cordelia, othello]:
            self.subscribe(user, "Macbeth")
        self.soft_deactivate_user(cordelia)
        self.soft_deactivate_user(othello)

        message_id = self.send_stream_message(hamlet, "Macbeth", "no mention")

        def get_flags(user: UserProfile) -> list[str] | None:
            user_message = UserMessage.objects.filter(
                user_profile=user, message_id=message_id
            ).first()
            if user_message is None:
                return None
            return user_message.flags_list()

        self.assertIsNone(get_flags(cordelia))
        self.assertIsNone(get_flags(othello))

        do_mute_user(cordelia, hamlet)
        self.login_user(hamlet)
        result = self.client_patch(
            f"/json/messages/{message_id}", {"content": "@**Cordelia, Lear's daughter**"}
        )
        self.assert_json_success(result)
        self.assertEqual(get_flags(cordelia), ["read", "mentioned"])
        self.assertIsNone(get_flags(othello))

        result = self.client_patch(f"/json/messages/{message_id}", {"content": "@**all**"})
        self.assert_json_success(result)
        self.assertEqual(get_flags(cordelia), ["read", "stream_wildcard_mentioned"])
        self.assertEqual(get_flags(othello), ["stream_wildcard_mentioned"])

    def test_edit_flags_soft_deactivated_users_resubscribed_since(self) -> None:
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        self.make_stream("Macbeth", invite_only=True, history_public_to_subscribers=False)
        self.subscribe(hamlet, "Macbeth")
        self.subscribe(cordelia, "Macbeth")
        self.soft_deactivate_user(cordelia)
        message_id = self.send_stream_message(hamlet, "Macbeth", "no mention")

        self.unsubscribe(cordelia, "Macbeth")
        self.subscribe(cordelia, "Macbeth")

        self.login_user(hamlet)
        result = self.client_patch(
            f"/json/messages/{message_id}", {"content": "@**Cordelia, Lear's daughter**"}
        )
        self.assert_json_success(result)
        user_message = UserMessage.objects.get(user_profile=cordelia, message_id=message_id)
        self.assertEqual(user_message.flags_list(), ["mentioned"])

    def test_edit_does_not_flag_soft_deactivated_users_subscribed_later(self) -> None:
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        self.make_stream("Macbeth", invite_only=True, history_public_to_subscribers=False)
        self.subscribe(hamlet, "Macbeth")
        message_id = self.send_stream_message(hamlet, "Macbeth", "no mention")

        self.soft_deactivate_user(cordelia)
        self.subscribe(cordelia, "Macbeth")

        self.login_user(hamlet)
        result = self.client_patch(
            f"/json/messages/{message_id}", {"content": "@**Cordelia, Lear's daughter**"}
        )
        self.assert_json_success(result)
        self.assertFalse(
            UserMessage.objects.filter(user_profile=cordelia, message_id=message_id).exists()
        )

    def test_edit_direct_message_to_former_mirror_dummy(self) -> None:
        """Mirror dummies don't get a UserMessage row for direct messages
        sent to them, and activating the account doesn't add one. So
        editing such a message must not add one either."""
        hamlet = self.example_user("hamlet")
        othello = self.example_user("othello")
        do_deactivate_user(othello, acting_user=None)
        othello.is_mirror_dummy = True
        othello.save(update_fields=["is_mirror_dummy"])
        message_id = self.send_personal_message(hamlet, othello, "no mention")

        do_activate_mirror_dummy_user(othello, acting_user=None)
        self.soft_deactivate_user(othello)

        self.login_user(hamlet)
        result = self.client_patch(
            f"/json/messages/{message_id}", {"content": "@**Othello, the Moor of Venice**"}
        )
        self.assert_json_success(result)
        self.assertFalse(
            UserMessage.objects.filter(user_profile=othello, message_id=message_id).exists()
        )

    @mock.patch("zerver.actions.message_edit.send_event_on_commit")
    def test_stream_wildcard_mention_in_followed_topic(
        self, mock_send_event: mock.MagicMock
    ) -> None:
        stream_name = "Macbeth"
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        self.make_stream(stream_name, history_public_to_subscribers=True)
        self.subscribe(hamlet, stream_name)
        self.subscribe(cordelia, stream_name)
        self.login_user(hamlet)

        do_set_user_topic_visibility_policy(
            user_profile=hamlet,
            stream=get_stream(stream_name, cordelia.realm),
            topic_name="test",
            visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
        )
        message_id = self.send_stream_message(hamlet, stream_name, "Hello everyone")

        users_to_be_notified = sorted(
            [
                {
                    "id": hamlet.id,
                    "flags": ["read", "stream_wildcard_mentioned"],
                },
                {
                    "id": cordelia.id,
                    "flags": ["stream_wildcard_mentioned"],
                },
            ],
            key=itemgetter("id"),
        )
        result = self.client_patch(
            f"/json/messages/{message_id}",
            {
                "content": "Hello @**all**",
            },
        )
        self.assert_json_success(result)

        # Extract the send_event call where event type is 'update_message'.
        # Here we assert 'stream_wildcard_mention_in_followed_topic_user_ids'
        # has been set properly.
        called = False
        for call_args in mock_send_event.call_args_list:
            (_arg_realm, arg_event, arg_notified_users) = call_args[0]
            if arg_event.type == "update_message":
                self.assertEqual(arg_event.type, "update_message")
                self.assertEqual(
                    arg_event.stream_wildcard_mention_in_followed_topic_user_ids, [hamlet.id]
                )
                self.assertEqual(
                    sorted(arg_notified_users, key=itemgetter("id")), users_to_be_notified
                )
                called = True
        self.assertTrue(called)

    @mock.patch("zerver.actions.message_edit.send_event_on_commit")
    def test_topic_wildcard_mention(self, mock_send_event: mock.MagicMock) -> None:
        stream_name = "Macbeth"
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        self.make_stream(stream_name, history_public_to_subscribers=True)
        self.subscribe(hamlet, stream_name)
        self.subscribe(cordelia, stream_name)
        self.login_user(hamlet)
        message_id = self.send_stream_message(hamlet, stream_name, "Hello everyone")

        self.check_message_flags(
            message_id,
            user_ids=[hamlet.id, cordelia.id],
            flag="topic_wildcard_mentioned",
            check_present=False,
        )

        users_to_be_notified = sorted(
            [
                {
                    "id": hamlet.id,
                    "flags": ["read", "topic_wildcard_mentioned"],
                },
                {
                    "id": cordelia.id,
                    "flags": [],
                },
            ],
            key=itemgetter("id"),
        )
        result = self.client_patch(
            f"/json/messages/{message_id}",
            {
                "content": "Hello @**topic**",
            },
        )
        self.assert_json_success(result)

        # Extract the send_event call where event type is 'update_message'.
        # Here we assert topic_wildcard_mention_user_ids has been set properly.
        called = False
        for call_args in mock_send_event.call_args_list:
            (_arg_realm, arg_event, arg_notified_users) = call_args[0]
            if arg_event.type == "update_message":
                self.assertEqual(arg_event.type, "update_message")
                self.assertEqual(arg_event.topic_wildcard_mention_user_ids, [hamlet.id])
                self.assertEqual(
                    sorted(arg_notified_users, key=itemgetter("id")), users_to_be_notified
                )
                called = True
        self.assertTrue(called)

        self.check_message_flags(
            message_id, user_ids=[hamlet.id], flag="topic_wildcard_mentioned", check_present=True
        )
        self.check_message_flags(
            message_id, user_ids=[cordelia.id], flag="topic_wildcard_mentioned", check_present=False
        )

    @mock.patch("zerver.actions.message_edit.send_event_on_commit")
    def test_remove_topic_wildcard_mention(self, mock_send_event: mock.MagicMock) -> None:
        stream_name = "Macbeth"
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        self.make_stream(stream_name, history_public_to_subscribers=True)
        self.subscribe(hamlet, stream_name)
        self.subscribe(cordelia, stream_name)
        self.login_user(hamlet)
        message_id = self.send_stream_message(hamlet, stream_name, "Hello @**topic**")

        self.check_message_flags(
            message_id, user_ids=[hamlet.id], flag="topic_wildcard_mentioned", check_present=True
        )
        self.check_message_flags(
            message_id, user_ids=[cordelia.id], flag="topic_wildcard_mentioned", check_present=False
        )

        users_to_be_notified = sorted(
            [
                {
                    "id": hamlet.id,
                    "flags": ["read"],
                },
                {
                    "id": cordelia.id,
                    "flags": [],
                },
            ],
            key=itemgetter("id"),
        )
        result = self.client_patch(
            f"/json/messages/{message_id}",
            {
                "content": "Hello everyone",
            },
        )
        self.assert_json_success(result)

        # Extract the send_event call where event type is 'update_message'.
        # Here we assert 'stream_wildcard_mention_user_ids' is empty and flag
        # is removed.
        called = False
        for call_args in mock_send_event.call_args_list:
            (_arg_realm, arg_event, arg_notified_users) = call_args[0]
            if arg_event.type == "update_message":
                self.assertEqual(arg_event.type, "update_message")
                self.assertEqual(arg_event.stream_wildcard_mention_user_ids, [])
                self.assertEqual(
                    sorted(arg_notified_users, key=itemgetter("id")), users_to_be_notified
                )
                called = True
        self.assertTrue(called)

        self.check_message_flags(
            message_id,
            user_ids=[hamlet.id, cordelia.id],
            flag="topic_wildcard_mentioned",
            check_present=False,
        )

    def test_topic_wildcard_mention_restrictions_when_editing(self) -> None:
        cordelia = self.example_user("cordelia")
        shiva = self.example_user("shiva")
        self.login("cordelia")
        stream_name = "Macbeth"
        self.make_stream(stream_name, history_public_to_subscribers=True)
        self.subscribe(cordelia, stream_name)
        self.subscribe(shiva, stream_name)
        message_id = self.send_stream_message(cordelia, stream_name, "Hello everyone")

        realm = cordelia.realm

        moderators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MODERATORS, realm_for_sharding=realm, is_system_group=True
        )

        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            moderators_system_group,
            acting_user=None,
        )

        # Less than 'Realm.WILDCARD_MENTION_THRESHOLD' participants
        participants_user_ids = set(range(1, 10))
        with mock.patch(
            "zerver.actions.message_edit.participants_for_topic", return_value=participants_user_ids
        ):
            result = self.client_patch(
                "/json/messages/" + str(message_id),
                {
                    "content": "Hello @**topic**",
                },
            )
        self.assert_json_success(result)

        # More than 'Realm.WILDCARD_MENTION_THRESHOLD' participants.
        participants_user_ids = set(range(1, 20))
        with mock.patch(
            "zerver.actions.message_edit.participants_for_topic", return_value=participants_user_ids
        ):
            result = self.client_patch(
                "/json/messages/" + str(message_id),
                {
                    "content": "Hello @**topic**",
                },
            )
        self.assert_json_error(
            result, "You do not have permission to use topic wildcard mentions in this topic."
        )

        # Shiva is moderator
        self.login("shiva")
        message_id = self.send_stream_message(shiva, stream_name, "Hi everyone")
        with mock.patch(
            "zerver.actions.message_edit.participants_for_topic", return_value=participants_user_ids
        ):
            result = self.client_patch(
                "/json/messages/" + str(message_id),
                {
                    "content": "Hello @**topic**",
                },
            )
        self.assert_json_success(result)

    @mock.patch("zerver.actions.message_edit.send_event_on_commit")
    def test_stream_wildcard_mention(self, mock_send_event: mock.MagicMock) -> None:
        stream_name = "Macbeth"
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        self.make_stream(stream_name, history_public_to_subscribers=True)
        self.subscribe(hamlet, stream_name)
        self.subscribe(cordelia, stream_name)
        self.login_user(hamlet)
        message_id = self.send_stream_message(hamlet, stream_name, "Hello everyone")

        self.check_message_flags(
            message_id,
            user_ids=[hamlet.id, cordelia.id],
            flag="stream_wildcard_mentioned",
            check_present=False,
        )

        users_to_be_notified = sorted(
            [
                {
                    "id": hamlet.id,
                    "flags": ["read", "stream_wildcard_mentioned"],
                },
                {
                    "id": cordelia.id,
                    "flags": ["stream_wildcard_mentioned"],
                },
            ],
            key=itemgetter("id"),
        )
        result = self.client_patch(
            f"/json/messages/{message_id}",
            {
                "content": "Hello @**everyone**",
            },
        )
        self.assert_json_success(result)

        # Extract the send_event call where event type is 'update_message'.
        # Here we assert 'stream_wildcard_mention_user_ids' has been set properly.
        called = False
        for call_args in mock_send_event.call_args_list:
            (_arg_realm, arg_event, arg_notified_users) = call_args[0]
            if arg_event.type == "update_message":
                self.assertEqual(arg_event.type, "update_message")
                self.assertEqual(
                    arg_event.stream_wildcard_mention_user_ids, [cordelia.id, hamlet.id]
                )
                self.assertEqual(
                    sorted(arg_notified_users, key=itemgetter("id")), users_to_be_notified
                )
                called = True
        self.assertTrue(called)

        self.check_message_flags(
            message_id,
            user_ids=[hamlet.id, cordelia.id],
            flag="stream_wildcard_mentioned",
            check_present=True,
        )

    @mock.patch("zerver.actions.message_edit.send_event_on_commit")
    def test_remove_stream_wildcard_mention(self, mock_send_event: mock.MagicMock) -> None:
        stream_name = "Macbeth"
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")
        self.make_stream(stream_name, history_public_to_subscribers=True)
        self.subscribe(hamlet, stream_name)
        self.subscribe(cordelia, stream_name)
        self.login_user(hamlet)
        message_id = self.send_stream_message(hamlet, stream_name, "Hello @**everyone**")

        self.check_message_flags(
            message_id,
            user_ids=[hamlet.id, cordelia.id],
            flag="stream_wildcard_mentioned",
            check_present=True,
        )

        users_to_be_notified = sorted(
            [
                {
                    "id": hamlet.id,
                    "flags": ["read"],
                },
                {
                    "id": cordelia.id,
                    "flags": [],
                },
            ],
            key=itemgetter("id"),
        )
        result = self.client_patch(
            f"/json/messages/{message_id}",
            {
                "content": "Hello everyone",
            },
        )
        self.assert_json_success(result)

        # Extract the send_event call where event type is 'update_message'.
        # Here we assert 'stream_wildcard_mention_user_ids' is empty and flag
        # is removed.
        called = False
        for call_args in mock_send_event.call_args_list:
            (_arg_realm, arg_event, arg_notified_users) = call_args[0]
            if arg_event.type == "update_message":
                self.assertEqual(arg_event.type, "update_message")
                self.assertEqual(arg_event.stream_wildcard_mention_user_ids, [])
                self.assertEqual(
                    sorted(arg_notified_users, key=itemgetter("id")), users_to_be_notified
                )
                called = True
        self.assertTrue(called)

        self.check_message_flags(
            message_id,
            user_ids=[hamlet.id, cordelia.id],
            flag="stream_wildcard_mentioned",
            check_present=False,
        )

    def test_stream_wildcard_mention_restrictions_when_editing(self) -> None:
        cordelia = self.example_user("cordelia")
        shiva = self.example_user("shiva")
        self.login("cordelia")
        stream_name = "Macbeth"
        self.make_stream(stream_name, history_public_to_subscribers=True)
        self.subscribe(cordelia, stream_name)
        self.subscribe(shiva, stream_name)
        message_id = self.send_stream_message(cordelia, stream_name, "Hello everyone")

        realm = cordelia.realm

        moderators_system_group = NamedUserGroup.objects.get(
            name=SystemGroups.MODERATORS, realm_for_sharding=realm, is_system_group=True
        )

        do_change_realm_permission_group_setting(
            realm,
            "can_mention_many_users_group",
            moderators_system_group,
            acting_user=None,
        )

        with mock.patch("zerver.lib.message.num_subscribers_for_stream_id", return_value=17):
            result = self.client_patch(
                "/json/messages/" + str(message_id),
                {
                    "content": "Hello @**everyone**",
                },
            )
        self.assert_json_error(
            result, "You do not have permission to use channel wildcard mentions in this channel."
        )

        with mock.patch("zerver.lib.message.num_subscribers_for_stream_id", return_value=14):
            result = self.client_patch(
                "/json/messages/" + str(message_id),
                {
                    "content": "Hello @**everyone**",
                },
            )
        self.assert_json_success(result)

        self.login("shiva")
        message_id = self.send_stream_message(shiva, stream_name, "Hi everyone")
        with mock.patch("zerver.lib.message.num_subscribers_for_stream_id", return_value=17):
            result = self.client_patch(
                "/json/messages/" + str(message_id),
                {
                    "content": "Hello @**everyone**",
                },
            )
        self.assert_json_success(result)

    def test_user_group_mentions_via_subgroup_when_editing(self) -> None:
        user_profile = self.example_user("iago")
        self.login("hamlet")
        self.subscribe(user_profile, "Denmark")
        my_group = check_add_user_group(
            user_profile.realm, "my_group", [user_profile], acting_user=user_profile
        )
        my_group_via_subgroup = check_add_user_group(
            user_profile.realm, "my_group_via_subgroup", [], acting_user=user_profile
        )
        add_subgroups_to_user_group(my_group_via_subgroup, [my_group], acting_user=None)

        self.send_stream_message(
            self.example_user("hamlet"), "Denmark", content="there is no mention"
        )

        message = most_recent_message(user_profile)
        assert (
            UserMessage.objects.get(
                user_profile=user_profile, message=message
            ).flags.mentioned.is_set
            is False
        )

        result = self.client_patch(
            "/json/messages/" + str(message.id),
            {
                "content": "test @*my_group_via_subgroup* mention",
            },
        )
        self.assert_json_success(result)

        assert UserMessage.objects.get(
            user_profile=user_profile, message=message
        ).flags.mentioned.is_set

    def test_user_group_mention_restrictions_while_editing(self) -> None:
        iago = self.example_user("iago")
        shiva = self.example_user("shiva")
        cordelia = self.example_user("cordelia")
        othello = self.example_user("othello")
        self.subscribe(iago, "test_stream")
        self.subscribe(shiva, "test_stream")
        self.subscribe(othello, "test_stream")
        self.subscribe(cordelia, "test_stream")

        leadership = check_add_user_group(
            othello.realm, "leadership", [othello], acting_user=othello
        )
        support = check_add_user_group(othello.realm, "support", [othello], acting_user=othello)

        moderators_system_group = NamedUserGroup.objects.get(
            realm_for_sharding=iago.realm, name=SystemGroups.MODERATORS, is_system_group=True
        )

        self.login("cordelia")
        msg_id = self.send_stream_message(cordelia, "test_stream", "Test message")
        content = "Edited test message @*leadership*"
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_success(result)

        leadership.can_mention_group = moderators_system_group
        leadership.save()

        msg_id = self.send_stream_message(cordelia, "test_stream", "Test message")
        content = "Edited test message @*leadership*"
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_error(
            result,
            f"You are not allowed to mention user group '{leadership.name}'.",
        )

        # The restriction does not apply on silent mention.
        msg_id = self.send_stream_message(cordelia, "test_stream", "Test message")
        content = "Edited test message @_*leadership*"
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_success(result)

        self.login("shiva")
        content = "Edited test message @*leadership*"
        msg_id = self.send_stream_message(shiva, "test_stream", "Test message")
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_success(result)

        self.login("iago")
        msg_id = self.send_stream_message(iago, "test_stream", "Test message")
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_success(result)

        test = check_add_user_group(shiva.realm, "test", [shiva], acting_user=shiva)
        add_subgroups_to_user_group(leadership, [test], acting_user=None)
        support.can_mention_group = leadership
        support.save()

        content = "Test mentioning user group @*support*"
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_error(
            result,
            f"You are not allowed to mention user group '{support.name}'.",
        )

        msg_id = self.send_stream_message(othello, "test_stream", "Test message")
        self.login("othello")
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_success(result)

        msg_id = self.send_stream_message(shiva, "test_stream", "Test message")
        self.login("shiva")
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_success(result)

        msg_id = self.send_stream_message(iago, "test_stream", "Test message")
        content = "Test mentioning user group @*support* @*leadership*"

        self.login("iago")
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_error(
            result,
            f"You are not allowed to mention user group '{support.name}'.",
        )

        msg_id = self.send_stream_message(othello, "test_stream", "Test message")
        self.login("othello")
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_error(
            result,
            f"You are not allowed to mention user group '{leadership.name}'.",
        )

        msg_id = self.send_stream_message(shiva, "test_stream", "Test message")
        self.login("shiva")
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_success(result)

        # Test all the cases when can_mention_group is not a named user group.
        content = "Test mentioning user group @*leadership*"
        user_group = self.create_or_update_anonymous_group_for_setting(
            [othello], [moderators_system_group]
        )
        leadership.can_mention_group = user_group
        leadership.save()

        msg_id = self.send_stream_message(othello, "test_stream", "Test message")
        self.login("othello")
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_success(result)

        msg_id = self.send_stream_message(shiva, "test_stream", "Test message")
        self.login("shiva")
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_success(result)

        msg_id = self.send_stream_message(iago, "test_stream", "Test message")
        self.login("iago")
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_success(result)

        msg_id = self.send_stream_message(cordelia, "test_stream", "Test message")
        self.login("cordelia")
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_error(
            result, f"You are not allowed to mention user group '{leadership.name}'."
        )

        content = "Test mentioning user group @_*leadership*"
        result = self.client_patch(
            "/json/messages/" + str(msg_id),
            {
                "content": content,
            },
        )
        self.assert_json_success(result)

    def test_remove_attachment_while_editing(self) -> None:
        # Try editing a message and removing a linked attachment that's
        # uploaded by us. Users should be able to detach their own attachments
        CONST_UPLOAD_PATH_PREFIX = "/user_uploads/"
        user_profile = self.example_user("hamlet")
        file1 = self.create_attachment_helper(user_profile)

        content = f"Init message [attachment1.txt]({file1})"
        self.login("hamlet")

        # Create two messages referencing the same attachment.
        original_msg_id = self.send_stream_message(
            user_profile,
            "Denmark",
            topic_name="editing",
            content=content,
        )

        attachments = Attachment.objects.filter(messages__in=[original_msg_id])
        self.assert_length(attachments, 1)
        path_id_set = CONST_UPLOAD_PATH_PREFIX + attachments[0].path_id
        self.assertEqual(path_id_set, file1)

        msg_id = self.send_stream_message(
            user_profile,
            "Denmark",
            topic_name="editing",
            content=content,
        )

        attachments = Attachment.objects.filter(messages__in=[msg_id])
        self.assert_length(attachments, 1)
        path_id_set = CONST_UPLOAD_PATH_PREFIX + attachments[0].path_id
        self.assertEqual(path_id_set, file1)

        # Try editing first message and removing one reference to the attachment.
        result = self.client_patch(
            f"/json/messages/{original_msg_id}",
            {
                "content": "Try editing a message with an attachment",
            },
        )
        result_content = orjson.loads(result.content)
        self.assertEqual(result_content["result"], "success")
        self.assert_length(result_content["detached_uploads"], 0)

        # Try editing second message, the only reference to the attachment now
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "Try editing a message with an attachment",
            },
        )
        result_content = orjson.loads(result.content)
        self.assertEqual(result_content["result"], "success")
        self.assert_length(result_content["detached_uploads"], 1)
        actual_path_id_set = (
            CONST_UPLOAD_PATH_PREFIX + result_content["detached_uploads"][0]["path_id"]
        )

        self.assertEqual(actual_path_id_set, file1)

        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "Try editing a message with no attachments",
            },
        )
        result_content = orjson.loads(result.content)
        self.assertEqual(result_content["result"], "success")
        self.assert_length(result_content["detached_uploads"], 0)

    def test_remove_another_user_attachment_while_editing(self) -> None:
        # Try editing a message and removing a linked attachment that's
        # uploaded by another user. Users should not be able to detach another
        # user's attachments.

        user_profile = self.example_user("hamlet")
        file1 = self.create_attachment_helper(user_profile)

        content = f"Init message [attachment1.txt]({file1})"

        # Send a message with attachment using another user profile.
        msg_id = self.send_stream_message(
            user_profile,
            "Denmark",
            topic_name="editing",
            content=content,
        )
        self.check_message(msg_id, topic_name="editing", content=content)
        attachments = Attachment.objects.filter(messages__in=[msg_id])
        self.assert_length(attachments, 1)

        # Send a message referencing to the attachment uploaded by another user.
        self.login("iago")
        msg_id = self.send_stream_message(
            self.example_user("iago"),
            "Denmark",
            topic_name="editing",
            content=content,
        )
        self.check_message(msg_id, topic_name="editing", content=content)
        attachments = Attachment.objects.filter(messages__in=[msg_id])
        self.assert_length(attachments, 1)

        # Try editing the message and removing the reference to the attachment.
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "Try editing a message with an attachment uploaded by another user",
            },
        )
        result_content = orjson.loads(result.content)
        self.assertEqual(result_content["result"], "success")
        self.assert_length(result_content["detached_uploads"], 0)

    def test_remove_another_user_deleted_attachment_while_editing(self) -> None:
        # Try editing a message and removing a linked attachment that's been
        # uploaded and deleted by the original user. Users should not be able
        # to detach another user's attachments.

        user_profile = self.example_user("hamlet")
        file1 = self.create_attachment_helper(user_profile)

        content = f"Init message [attachment1.txt]({file1})"

        # Send messages with the attachment on both users
        original_msg_id = self.send_stream_message(
            user_profile,
            "Denmark",
            topic_name="editing",
            content=content,
        )
        self.check_message(original_msg_id, topic_name="editing", content=content)
        attachments = Attachment.objects.filter(messages__in=[original_msg_id])
        self.assert_length(attachments, 1)

        msg_id = self.send_stream_message(
            self.example_user("iago"),
            "Denmark",
            topic_name="editing",
            content=content,
        )
        self.check_message(msg_id, topic_name="editing", content=content)
        attachments = Attachment.objects.filter(messages__in=[msg_id])
        self.assert_length(attachments, 1)

        # Delete the message reference from the attachment uploader
        self.login("hamlet")
        result = self.client_delete(f"/json/messages/{original_msg_id}")
        result_content = orjson.loads(result.content)
        self.assertEqual(result_content["result"], "success")

        # Try editing the message and removing the reference of the now deleted attachment.
        self.login("iago")
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "Try editing a message with an attachment uploaded by another user",
            },
        )
        result_content = orjson.loads(result.content)
        self.assertEqual(result_content["result"], "success")
        self.assert_length(result_content["detached_uploads"], 0)

    def test_edit_message_race_condition(self) -> None:
        # If two users try to edit the same message at the same time,
        # one of them should get an error message, as the `prev_content`
        # parameter passed to the PATCH call would be outdated and not
        # match.

        # If `prev_content` does not match the expected value, this means
        # the edit request is stale and should be rejected. We simulate
        # that here.
        self.login("hamlet")
        msg_id = self.send_stream_message(
            self.example_user("hamlet"),
            "Denmark",
            topic_name="editing",
            content="Init message",
        )
        init_msg = utils.sha256_hash("Init message")
        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "First user edit",
                "prev_content_sha256": init_msg,
            },
        )
        self.assert_json_success(result)
        self.check_message(msg_id, topic_name="editing", content="First user edit")

        result = self.client_patch(
            f"/json/messages/{msg_id}",
            {
                "content": "Second user edit",
                "prev_content_sha256": init_msg,
            },
        )
        self.assert_json_error(
            result,
            "'prev_content_sha256' value does not match the expected value.",
        )
        self.check_message(msg_id, topic_name="editing", content="First user edit")

    def check_automatic_change_visibility_policy_on_initiation_during_moving_messages(
        self,
        message_id: int,
        sender_id: int,
        stream_topic_target: StreamTopicTarget,
        visibility_policy: Literal[
            UserTopic.VisibilityPolicy.FOLLOWED, UserTopic.VisibilityPolicy.UNMUTED
        ],
        expected_follow_or_unmute_target_topic: bool | None = None,
    ) -> None:
        result = self.client_patch(
            f"/json/messages/{message_id}",
            {
                "stream_id": stream_topic_target.stream_id,
                "topic": stream_topic_target.topic_name,
            },
        )
        self.assert_json_success(result)

        user_ids = stream_topic_target.user_ids_with_visibility_policy(visibility_policy)

        if expected_follow_or_unmute_target_topic:
            self.assertIn(sender_id, user_ids)
        else:
            self.assertNotIn(sender_id, user_ids)

    def test_move_message_to_new_topic_with_automatic_follow_policy(self) -> None:
        self.login("iago")
        iago = self.example_user("iago")
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        shiva = self.example_user("shiva")

        users = [iago, cordelia, hamlet, shiva]
        stream = self.make_stream("new_stream")
        original_topic = "original"
        post_move = "post-move"

        for user in users:
            self.subscribe(user, stream.name)
            do_change_user_setting(
                user,
                "automatically_follow_topics_policy",
                UserProfile.AUTOMATICALLY_CHANGE_VISIBILITY_POLICY_ON_INITIATION,
                acting_user=None,
            )

        msg_ids = [
            self.send_stream_message(
                sender=sender,
                stream_name=stream.name,
                topic_name=original_topic,
                content=f"Message sent by {sender.full_name}",
            )
            for sender in users
        ]

        stream_topic_target_original = StreamTopicTarget(
            stream_id=stream.id,
            topic_name=original_topic,
        )

        user_ids = stream_topic_target_original.user_ids_with_visibility_policy(
            UserTopic.VisibilityPolicy.FOLLOWED
        )
        self.assertEqual(user_ids, {iago.id})

        stream_topic_target_post_move = StreamTopicTarget(
            stream_id=stream.id,
            topic_name=post_move,
        )

        # If the target topic has no message, then the visibility policy
        # of the sender of first message being moved to the topic is set
        # to FOLLOWED.
        self.check_automatic_change_visibility_policy_on_initiation_during_moving_messages(
            msg_ids[2],
            hamlet.id,
            stream_topic_target_post_move,
            UserTopic.VisibilityPolicy.FOLLOWED,
            True,
        )

        # If the target topic already has messages in it, then the visibility
        # policy of the sender of first message being moved to topic is only
        # set if it is sent before the first preexisting message of target
        # topic
        self.check_automatic_change_visibility_policy_on_initiation_during_moving_messages(
            msg_ids[3],
            shiva.id,
            stream_topic_target_post_move,
            UserTopic.VisibilityPolicy.FOLLOWED,
            False,
        )

        self.check_automatic_change_visibility_policy_on_initiation_during_moving_messages(
            msg_ids[1],
            cordelia.id,
            stream_topic_target_post_move,
            UserTopic.VisibilityPolicy.FOLLOWED,
            True,
        )

        # If the message is moved to a topic in a new private stream with
        # protected history, then visibility policy of sender is set to
        # FOLLOWED only if it can be accessed by the sender.
        private_stream = self.make_stream(
            "private", invite_only=True, history_public_to_subscribers=False
        )
        self.subscribe(iago, private_stream.name)
        self.subscribe(cordelia, private_stream.name)

        stream_topic_target_post_move = StreamTopicTarget(
            stream_id=private_stream.id,
            topic_name=post_move,
        )
        user_ids = stream_topic_target_post_move.user_ids_with_visibility_policy(
            UserTopic.VisibilityPolicy.FOLLOWED
        )
        self.assertEqual(user_ids, set())

        self.check_automatic_change_visibility_policy_on_initiation_during_moving_messages(
            msg_ids[2],
            hamlet.id,
            stream_topic_target_post_move,
            UserTopic.VisibilityPolicy.FOLLOWED,
            False,
        )

        self.check_automatic_change_visibility_policy_on_initiation_during_moving_messages(
            msg_ids[1],
            cordelia.id,
            stream_topic_target_post_move,
            UserTopic.VisibilityPolicy.FOLLOWED,
            True,
        )

    def test_move_message_to_new_topic_with_automatic_unmute_policy(self) -> None:
        self.login("iago")
        iago = self.example_user("iago")
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        shiva = self.example_user("shiva")

        users = [iago, cordelia, hamlet, shiva]
        stream = self.make_stream("new_stream")
        recipient = stream.recipient
        original_topic = "original"
        post_move = "post-move"

        for user in users:
            self.subscribe(user, stream.name)
            do_change_user_setting(
                user,
                "automatically_unmute_topics_in_muted_streams_policy",
                UserProfile.AUTOMATICALLY_CHANGE_VISIBILITY_POLICY_ON_INITIATION,
                acting_user=None,
            )
            subscription = Subscription.objects.get(recipient=recipient, user_profile=user)
            subscription.is_muted = True
            subscription.save()

        msg_ids = [
            self.send_stream_message(
                sender=sender,
                stream_name=stream.name,
                topic_name=original_topic,
                content=f"Message sent by {sender.full_name}",
            )
            for sender in users
        ]

        stream_topic_target_original = StreamTopicTarget(
            stream_id=stream.id,
            topic_name=original_topic,
        )

        user_ids = stream_topic_target_original.user_ids_with_visibility_policy(
            UserTopic.VisibilityPolicy.UNMUTED
        )
        self.assertEqual(user_ids, {iago.id})

        stream_topic_target_post_move = StreamTopicTarget(
            stream_id=stream.id,
            topic_name=post_move,
        )

        # If the target topic has no message, then the visibility policy
        # of the sender of first message being moved to the topic is set
        # to UNMUTED.
        self.check_automatic_change_visibility_policy_on_initiation_during_moving_messages(
            msg_ids[2],
            hamlet.id,
            stream_topic_target_post_move,
            UserTopic.VisibilityPolicy.UNMUTED,
            True,
        )

        # If the target topic already has messages in it, then the visibility
        # policy of the sender of first message being moved to topic is only
        # set if it is sent before the first preexisting message of target
        # topic
        self.check_automatic_change_visibility_policy_on_initiation_during_moving_messages(
            msg_ids[3],
            shiva.id,
            stream_topic_target_post_move,
            UserTopic.VisibilityPolicy.UNMUTED,
            False,
        )

        self.check_automatic_change_visibility_policy_on_initiation_during_moving_messages(
            msg_ids[1],
            cordelia.id,
            stream_topic_target_post_move,
            UserTopic.VisibilityPolicy.UNMUTED,
            True,
        )

    def test_automatic_unmute_policy_does_not_downgrade_followed_policy_on_move(self) -> None:
        # Moving a message copies the sender's visibility policy for the
        # original topic over to the target topic. The automatic
        # unmute-on-initiation policy must not then downgrade an
        # already-FOLLOWED policy to UNMUTED, since these automatic
        # policies may only increase visibility.
        self.login("iago")
        iago = self.example_user("iago")
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")

        stream = self.make_stream("new_stream")
        recipient = stream.recipient
        original_topic = "original"
        post_move = "post-move"

        do_change_user_setting(
            hamlet,
            "automatically_unmute_topics_in_muted_streams_policy",
            UserProfile.AUTOMATICALLY_CHANGE_VISIBILITY_POLICY_ON_INITIATION,
            acting_user=None,
        )

        for user in [iago, cordelia, hamlet]:
            self.subscribe(user, stream.name)

        for user in [cordelia, hamlet]:
            subscription = Subscription.objects.get(recipient=recipient, user_profile=user)
            subscription.is_muted = True
            subscription.save()

        # Two messages in the topic, so that moving Hamlet's message is
        # a partial move.
        self.send_stream_message(cordelia, stream.name, topic_name=original_topic)
        message_id = self.send_stream_message(hamlet, stream.name, topic_name=original_topic)

        # Hamlet follows the original topic, so the partial-move logic
        # copies FOLLOWED over to the target topic.
        do_set_user_topic_visibility_policy(
            user_profile=hamlet,
            stream=stream,
            topic_name=original_topic,
            visibility_policy=UserTopic.VisibilityPolicy.FOLLOWED,
        )

        result = self.client_patch(f"/json/messages/{message_id}", {"topic": post_move})
        self.assert_json_success(result)

        # FOLLOWED is preserved on the target topic, not overwritten with
        # UNMUTED by the automatic unmute-on-initiation policy.
        stream_topic_target = StreamTopicTarget(stream_id=stream.id, topic_name=post_move)
        self.assertEqual(
            stream_topic_target.user_id_to_visibility_policy_dict().get(hamlet.id),
            UserTopic.VisibilityPolicy.FOLLOWED,
        )

    def test_automatic_follow_policy_in_channel_with_protected_history(self) -> None:
        self.login("iago")
        iago = self.example_user("iago")
        hamlet = self.example_user("hamlet")

        do_change_user_setting(
            hamlet,
            "automatically_follow_topics_policy",
            UserProfile.AUTOMATICALLY_CHANGE_VISIBILITY_POLICY_ON_INITIATION,
            acting_user=None,
        )

        # Iago's message to "test topic" is not visible to Hamlet.
        core = self.make_stream("core", iago.realm, True, history_public_to_subscribers=False)
        self.subscribe(iago, "core")
        self.send_stream_message(iago, "core", topic_name="test topic")

        self.subscribe(hamlet, "core")
        self.send_stream_message(iago, "core", topic_name="#general")

        msg_id = self.send_stream_message(hamlet, "core", topic_name="#general")

        stream_topic_target_post_move = StreamTopicTarget(
            stream_id=core.id,
            topic_name="test topic",
        )

        self.assertEqual(
            stream_topic_target_post_move.user_ids_with_visibility_policy(
                UserTopic.VisibilityPolicy.FOLLOWED
            ),
            set(),
        )

        # Verify that Hamlet follows the topic after moving his
        # message, because as far as he knows, his message is now the
        # first message in "test topic".
        self.check_automatic_change_visibility_policy_on_initiation_during_moving_messages(
            msg_id,
            hamlet.id,
            stream_topic_target_post_move,
            UserTopic.VisibilityPolicy.FOLLOWED,
            True,
        )

        self.assertEqual(
            stream_topic_target_post_move.user_ids_with_visibility_policy(
                UserTopic.VisibilityPolicy.FOLLOWED
            ),
            {hamlet.id},
        )

    def test_default_code_block_language_on_editing_message(self) -> None:
        realm = get_realm("zulip")
        iago = self.example_user("iago")
        denmark = get_stream("Denmark", realm)
        verona = get_stream("Verona", realm)

        do_set_realm_property(realm, "default_code_block_language", "javascript", acting_user=iago)
        do_change_default_code_block_language(denmark, "python", acting_user=iago)
        do_change_default_code_block_language(verona, "rust", acting_user=iago)
        self.login_user(iago)

        message_content = "```\nprint('Hello, world!')\n```"

        # Stream level value should take precedence over the realm level value.
        msg_id = self.send_stream_message(iago, "Denmark", content=message_content)
        msg = Message.objects.get(id=msg_id)
        assert msg.rendered_content is not None
        self.assertIn('data-code-language="Python"', msg.rendered_content)

        # When editing the message content, the stream level value should still be used.
        edit_result = self.client_patch(
            "/json/messages/" + str(msg.id),
            {
                "content": "```\nprint('Hello, Zulip!')\n```",
            },
        )
        self.assert_json_success(edit_result)
        msg.refresh_from_db()
        self.assertIn('data-code-language="Python"', msg.rendered_content)

        # If the default code block language for stream is changed to empty string,
        # after editing the content message should be rendered using realm's default
        # code block language.
        do_change_default_code_block_language(denmark, "", acting_user=iago)
        edit_result = self.client_patch(
            "/json/messages/" + str(msg.id),
            {
                "content": "```\nprint('Hello, Zulip!')\n```",
            },
        )
        self.assert_json_success(edit_result)
        msg.refresh_from_db()
        self.assertIn('data-code-language="JavaScript"', msg.rendered_content)

        # When the message is moved to another stream, the language used to render
        # the code blocks should not change.
        edit_result = self.client_patch(
            "/json/messages/" + str(msg.id),
            {
                "stream_id": verona.id,
            },
        )
        self.assert_json_success(edit_result)
        msg.refresh_from_db()
        self.assertIn('data-code-language="JavaScript"', msg.rendered_content)

        # Lnaguage used to render the code blocks should change if the
        # message content is edited after the move.
        edit_result = self.client_patch(
            "/json/messages/" + str(msg.id),
            {
                "content": "```\nprint('Hello, Verona!')\n```",
            },
        )
        self.assert_json_success(edit_result)
        msg.refresh_from_db()
        self.assertIn('data-code-language="Rust"', msg.rendered_content)
