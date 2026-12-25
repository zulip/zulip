import re
from typing import Any
from unittest import mock

from typing_extensions import override

from zerver.lib.attachments import user_attachments
from zerver.lib.test_classes import ZulipTestCase
from zerver.lib.test_helpers import get_test_image_file, queries_captured
from zerver.lib.thumbnail import ThumbnailFormat
from zerver.models import Attachment, ImageAttachment


class AttachmentsTests(ZulipTestCase):
    @override
    def setUp(self) -> None:
        super().setUp()
        user_profile = self.example_user("cordelia")
        self.attachment = Attachment.objects.create(
            file_name="test.txt",
            path_id="foo/bar/test.txt",
            owner=user_profile,
            realm=user_profile.realm,
            size=512,
        )

    def test_list_by_user(self) -> None:
        user_profile = self.example_user("cordelia")
        self.login_user(user_profile)
        result = self.client_get("/json/attachments")
        response_dict = self.assert_json_success(result)
        attachments = user_attachments(user_profile)
        self.assertEqual(response_dict["attachments"], attachments)

    def test_remove_attachment_exception(self) -> None:
        user_profile = self.example_user("cordelia")
        self.login_user(user_profile)
        with mock.patch(
            "zerver.lib.attachments.delete_message_attachment", side_effect=Exception()
        ):
            result = self.client_delete(f"/json/attachments/{self.attachment.id}")
        self.assert_json_error(
            result, "An error occurred while deleting the attachment. Please try again later."
        )

    @mock.patch("zerver.lib.attachments.delete_message_attachment")
    def test_remove_attachment_query_count_independent_of_message_count(self, ignored: Any) -> None:
        cordelia = self.example_user("cordelia")
        hamlet = self.example_user("hamlet")
        channel = self.make_stream("attachment_channel")
        self.subscribe(cordelia, channel.name)
        self.subscribe(hamlet, channel.name)
        self.login_user(cordelia)

        def count_delete_queries(num_messages: int) -> int:
            attachment = Attachment.objects.create(
                file_name="test.txt",
                path_id=f"foo/bar/{num_messages}/test.txt",
                owner=cordelia,
                realm=cordelia.realm,
                size=512,
            )
            message_ids = [
                self.send_stream_message(cordelia, channel.name, f"message {i}")
                for i in range(num_messages)
            ]
            attachment.messages.add(*message_ids)
            with queries_captured() as queries:
                result = self.client_delete(f"/json/attachments/{attachment.id}")
            self.assert_json_success(result)
            return len(queries)

        # Warm up any caches so the two measurements are comparable.
        count_delete_queries(1)
        self.assertEqual(count_delete_queries(1), count_delete_queries(10))

    @mock.patch("zerver.lib.attachments.delete_message_attachment")
    def test_remove_attachment_notifies_users_with_access(self, ignored: Any) -> None:
        cordelia = self.example_user("cordelia")  # owner
        hamlet = self.example_user("hamlet")  # only in the channel
        othello = self.example_user("othello")  # only in the DM
        iago = self.example_user("iago")  # in neither

        channel = self.make_stream("attachment_channel")
        self.subscribe(cordelia, channel.name)
        self.subscribe(hamlet, channel.name)
        channel_message_id = self.send_stream_message(cordelia, channel.name, "channel message")
        dm_message_id = self.send_personal_message(cordelia, othello, "dm message")
        self.attachment.messages.add(channel_message_id, dm_message_id)

        self.login_user(cordelia)
        with self.capture_send_event_calls(expected_num_events=3) as events:
            result = self.client_delete(f"/json/attachments/{self.attachment.id}")
        self.assert_json_success(result)

        message_ids_by_user_id: dict[int, list[int]] = {}
        for item in events:
            event = item["event"]
            self.assertEqual(event["type"], "attachment")
            self.assertEqual(event["op"], "remove")
            self.assertEqual(event["attachment"]["id"], self.attachment.id)
            self.assertEqual(event["attachment"]["path_id"], self.attachment.path_id)
            for user_id in item["users"]:
                self.assertNotIn(user_id, message_ids_by_user_id)
                message_ids_by_user_id[user_id] = event["attachment"]["message_ids"]

        self.assertEqual(
            message_ids_by_user_id,
            {
                cordelia.id: [channel_message_id, dm_message_id],
                hamlet.id: [channel_message_id],
                othello.id: [dm_message_id],
            },
        )
        self.assertNotIn(iago.id, message_ids_by_user_id)

    @mock.patch("zerver.lib.attachments.delete_message_attachment")
    def test_remove_attachment(self, ignored: Any) -> None:
        user_profile = self.example_user("cordelia")
        self.login_user(user_profile)
        result = self.client_delete(f"/json/attachments/{self.attachment.id}")
        self.assert_json_success(result)
        attachments = user_attachments(user_profile)
        self.assertEqual(attachments, [])

    @mock.patch("zerver.lib.attachments.delete_message_attachment")
    def test_remove_imageattachment(self, ignored: Any) -> None:
        self.login_user(self.example_user("hamlet"))
        with (
            self.thumbnail_formats(ThumbnailFormat("webp", 100, 75, animated=True)),
            get_test_image_file("img.png") as image_file,
        ):
            response = self.assert_json_success(
                self.client_post("/json/user_uploads", {"file": image_file})
            )

        path_id = re.sub(r"/user_uploads/", "", response["url"])
        self.assertEqual(Attachment.objects.filter(path_id=path_id).count(), 1)
        self.assertEqual(ImageAttachment.objects.filter(path_id=path_id).count(), 1)
        attachment = Attachment.objects.get(path_id=path_id)
        result = self.client_delete(f"/json/attachments/{attachment.id}")
        self.assert_json_success(result)
        self.assertEqual(Attachment.objects.filter(path_id=path_id).count(), 0)
        self.assertEqual(ImageAttachment.objects.filter(path_id=path_id).count(), 0)

    def test_list_another_user(self) -> None:
        user_profile = self.example_user("iago")
        self.login_user(user_profile)
        result = self.client_get("/json/attachments")
        response_dict = self.assert_json_success(result)
        self.assertEqual(response_dict["attachments"], [])

    def test_remove_another_user(self) -> None:
        user_profile = self.example_user("iago")
        self.login_user(user_profile)
        result = self.client_delete(f"/json/attachments/{self.attachment.id}")
        self.assert_json_error(result, "Invalid attachment")
        user_profile_to_remove = self.example_user("cordelia")
        attachments = user_attachments(user_profile_to_remove)
        self.assertEqual(attachments, [self.attachment.to_dict()])

    def test_list_unauthenticated(self) -> None:
        result = self.client_get("/json/attachments")
        self.assert_json_error(
            result, "Not logged in: API authentication or user session required", status_code=401
        )

    def test_delete_unauthenticated(self) -> None:
        result = self.client_delete(f"/json/attachments/{self.attachment.id}")
        self.assert_json_error(
            result, "Not logged in: API authentication or user session required", status_code=401
        )
