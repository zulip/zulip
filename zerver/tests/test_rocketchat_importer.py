import os
from datetime import datetime, timezone
from typing import Any
from unittest import mock

import orjson

from zerver.data_import.import_util import (
    AttachmentRecordData,
    SubscriberHandler,
    UploadRecordData,
    ZerverFieldsT,
    build_recipients,
)
from zerver.data_import.rocketchat import (
    build_custom_emoji,
    build_reactions,
    categorize_channels_and_map_with_id,
    convert_channel_data,
    convert_direct_message_group_data,
    convert_stream_subscription_data,
    do_convert_data,
    map_receiver_id_to_recipient_id,
    map_user_id_to_user,
    map_username_to_user_id,
    process_message_attachment,
    process_users,
    rocketchat_data_to_dict,
    truncate_name,
)
from zerver.data_import.sequencer import IdMapper
from zerver.data_import.user_handler import UserHandler
from zerver.lib.emoji import name_to_codepoint
from zerver.lib.import_realm import do_import_realm
from zerver.lib.test_classes import ZulipTestCase
from zerver.models import Message, Reaction, Recipient, UserProfile
from zerver.models.realms import get_realm
from zerver.models.users import get_user


class RocketChatImporter(ZulipTestCase):
    def test_rocketchat_data_to_dict(self) -> None:
        fixture_dir_name = self.fixture_file_name("", "rocketchat_fixtures")
        rocketchat_data = rocketchat_data_to_dict(fixture_dir_name)
        self.assert_length(rocketchat_data, 5)

        self.assert_length(rocketchat_data["user"], 6)
        self.assertEqual(rocketchat_data["user"][2]["username"], "harry.potter")
        self.assert_length(rocketchat_data["user"][2]["__rooms"], 10)

        self.assert_length(rocketchat_data["room"], 16)
        self.assertEqual(rocketchat_data["room"][0]["_id"], "GENERAL")
        self.assertEqual(rocketchat_data["room"][0]["name"], "general")

        self.assert_length(rocketchat_data["custom_emoji"]["emoji"], 3)
        self.assertEqual(rocketchat_data["custom_emoji"]["emoji"][0]["name"], "tick")

    def test_map_user_id_to_user(self) -> None:
        fixture_dir_name = self.fixture_file_name("", "rocketchat_fixtures")
        rocketchat_data = rocketchat_data_to_dict(fixture_dir_name)

        user_id_to_user_map = map_user_id_to_user(rocketchat_data["user"])

        self.assert_length(rocketchat_data["user"], 6)
        self.assert_length(user_id_to_user_map, 6)

        self.assertEqual(
            user_id_to_user_map[rocketchat_data["user"][0]["_id"]], rocketchat_data["user"][0]
        )

    def test_map_username_to_user_id(self) -> None:
        fixture_dir_name = self.fixture_file_name("", "rocketchat_fixtures")
        rocketchat_data = rocketchat_data_to_dict(fixture_dir_name)

        user_id_to_user_map = map_user_id_to_user(rocketchat_data["user"])
        username_to_user_id_map = map_username_to_user_id(user_id_to_user_map)

        self.assert_length(rocketchat_data["user"], 6)
        self.assert_length(username_to_user_id_map, 6)

        self.assertEqual(
            username_to_user_id_map[rocketchat_data["user"][0]["username"]],
            rocketchat_data["user"][0]["_id"],
        )

    def test_process_users(self) -> None:
        fixture_dir_name = self.fixture_file_name("", "rocketchat_fixtures")
        rocketchat_data = rocketchat_data_to_dict(fixture_dir_name)

        user_id_to_user_map = map_user_id_to_user(rocketchat_data["user"])

        realm_id = 3
        domain_name = "zulip.com"

        user_handler = UserHandler()
        user_id_mapper = IdMapper[str]()

        process_users(
            user_id_to_user_map=user_id_to_user_map,
            realm_id=realm_id,
            domain_name=domain_name,
            user_handler=user_handler,
            user_id_mapper=user_id_mapper,
        )

        self.assert_length(user_handler.get_all_users(), 6)
        self.assertTrue(user_id_mapper.has(rocketchat_data["user"][0]["_id"]))
        self.assertTrue(user_id_mapper.has(rocketchat_data["user"][4]["_id"]))

        user_id = user_id_mapper.get(rocketchat_data["user"][0]["_id"])
        user = user_handler.get_user(user_id)

        self.assertEqual(user["full_name"], rocketchat_data["user"][0]["name"])
        self.assertEqual(user["avatar_source"], "J")
        self.assertEqual(user["delivery_email"], "rocket.cat-bot@zulip.com")
        self.assertEqual(user["email"], "rocket.cat-bot@zulip.com")
        self.assertEqual(user["full_name"], "Rocket.Cat")
        self.assertEqual(user["id"], 1)
        self.assertEqual(user["is_active"], False)
        self.assertEqual(user["is_mirror_dummy"], False)
        self.assertEqual(user["is_bot"], True)
        self.assertEqual(user["bot_type"], 1)
        self.assertEqual(user["bot_owner"], 2)
        self.assertEqual(user["role"], UserProfile.ROLE_MEMBER)
        self.assertEqual(user["realm"], realm_id)
        self.assertEqual(user["short_name"], "rocket.cat")
        self.assertEqual(user["timezone"], "UTC")
        self.assertEqual(user["is_imported_stub"], True)

        user_id = user_id_mapper.get(rocketchat_data["user"][2]["_id"])
        user = user_handler.get_user(user_id)

        self.assertEqual(user["full_name"], rocketchat_data["user"][2]["name"])
        self.assertEqual(user["avatar_source"], "J")
        self.assertEqual(user["delivery_email"], "harrypotter@email.com")
        self.assertEqual(user["email"], "harrypotter@email.com")
        self.assertEqual(user["full_name"], "Harry Potter")
        self.assertEqual(user["id"], 3)
        self.assertEqual(user["is_active"], True)
        self.assertEqual(user["is_mirror_dummy"], False)
        self.assertEqual(user["is_bot"], False)
        self.assertEqual(user["bot_type"], None)
        self.assertEqual(user["bot_owner"], None)
        self.assertEqual(user["role"], UserProfile.ROLE_REALM_OWNER)
        self.assertEqual(user["realm"], realm_id)
        self.assertEqual(user["short_name"], "harry.potter")
        self.assertEqual(user["timezone"], "UTC")
        self.assertEqual(user["is_imported_stub"], True)

        # Test `is_mirror_dummy` set for users of type `unknown`
        rocketchat_data["user"].append(
            {
                "_id": "s0m34ndmID",
                "createdAt": datetime(2019, 11, 6, 0, 38, 42, 796000, tzinfo=timezone.utc),
                "type": "unknown",
                "roles": ["unknown"],
                "name": "Unknown user",
                "username": "unknown",
            }
        )
        user_id_to_user_map = map_user_id_to_user(rocketchat_data["user"])

        process_users(
            user_id_to_user_map=user_id_to_user_map,
            realm_id=realm_id,
            domain_name=domain_name,
            user_handler=user_handler,
            user_id_mapper=user_id_mapper,
        )

        self.assert_length(user_handler.get_all_users(), 7)
        self.assertTrue(user_id_mapper.has(rocketchat_data["user"][6]["_id"]))

        user_id = user_id_mapper.get(rocketchat_data["user"][6]["_id"])
        user = user_handler.get_user(user_id)

        self.assertEqual(user["id"], 7)
        self.assertEqual(user["is_active"], False)
        self.assertEqual(user["is_mirror_dummy"], True)
        self.assertEqual(user["is_bot"], False)

        # Users with the "bot" role are bots, even if they have other
        # roles.
        admin_bot: dict[str, Any] = {
            "_id": "4dm1nB0tID",
            "createdAt": datetime(2019, 11, 6, 0, 38, 42, 796000, tzinfo=timezone.utc),
            "type": "user",
            "roles": ["admin", "bot"],
            "name": "Admin bot",
            "username": "admin.bot",
        }
        user_id_to_user_map = map_user_id_to_user([admin_bot, *rocketchat_data["user"]])

        process_users(
            user_id_to_user_map=user_id_to_user_map,
            realm_id=realm_id,
            domain_name=domain_name,
            user_handler=user_handler,
            user_id_mapper=user_id_mapper,
        )

        user_id = user_id_mapper.get(admin_bot["_id"])
        user = user_handler.get_user(user_id)

        self.assertEqual(user["is_active"], True)
        self.assertEqual(user["is_bot"], True)
        self.assertEqual(user["bot_type"], 1)
        self.assertEqual(user["bot_owner"], 2)
        self.assertEqual(user["role"], UserProfile.ROLE_REALM_OWNER)

        # Importer should raise error when user emails are malformed
        bad_email1 = rocketchat_data["user"][0]["emails"][0]["address"] = "test1@hotmai,l.om"
        bad_email2 = rocketchat_data["user"][1]["emails"][0]["address"] = "test2@gmail.c"
        user_id_to_user_map = map_user_id_to_user(rocketchat_data["user"])
        with self.assertRaises(Exception) as e:
            process_users(
                user_id_to_user_map=user_id_to_user_map,
                realm_id=realm_id,
                domain_name=domain_name,
                user_handler=user_handler,
                user_id_mapper=user_id_mapper,
            )
        error_message = str(e.exception)
        expected_error_message = f"Invalid email format, please fix the following email(s) and try again: {bad_email1}, {bad_email2}"
        self.assertEqual(error_message, expected_error_message)

    def test_categorize_channels_and_map_with_id(self) -> None:
        fixture_dir_name = self.fixture_file_name("", "rocketchat_fixtures")
        rocketchat_data = rocketchat_data_to_dict(fixture_dir_name)

        room_id_to_room_map: dict[str, dict[str, Any]] = {}
        team_id_to_team_map: dict[str, dict[str, Any]] = {}
        dsc_id_to_dsc_map: dict[str, dict[str, Any]] = {}
        direct_id_to_direct_map: dict[str, dict[str, Any]] = {}
        direct_message_group_id_to_direct_message_group_map: dict[str, dict[str, Any]] = {}
        livechat_id_to_livechat_map: dict[str, dict[str, Any]] = {}

        with self.assertLogs(level="INFO"):
            categorize_channels_and_map_with_id(
                channel_data=rocketchat_data["room"],
                room_id_to_room_map=room_id_to_room_map,
                team_id_to_team_map=team_id_to_team_map,
                dsc_id_to_dsc_map=dsc_id_to_dsc_map,
                direct_id_to_direct_map=direct_id_to_direct_map,
                direct_message_group_id_to_direct_message_group_map=direct_message_group_id_to_direct_message_group_map,
                livechat_id_to_livechat_map=livechat_id_to_livechat_map,
            )

        self.assert_length(rocketchat_data["room"], 16)
        # Teams are a subset of rooms.
        self.assert_length(room_id_to_room_map, 6)
        self.assert_length(team_id_to_team_map, 1)
        self.assert_length(dsc_id_to_dsc_map, 5)
        self.assert_length(direct_id_to_direct_map, 0)
        self.assert_length(direct_message_group_id_to_direct_message_group_map, 2)
        self.assert_length(livechat_id_to_livechat_map, 2)

        room_id = rocketchat_data["room"][0]["_id"]
        self.assertIn(room_id, room_id_to_room_map)
        self.assertEqual(room_id_to_room_map[room_id], rocketchat_data["room"][0])

        team_id = rocketchat_data["room"][3]["teamId"]
        self.assertIn(team_id, team_id_to_team_map)
        self.assertEqual(team_id_to_team_map[team_id], rocketchat_data["room"][3])

        dsc_id = rocketchat_data["room"][7]["_id"]
        self.assertIn(dsc_id, dsc_id_to_dsc_map)
        self.assertEqual(dsc_id_to_dsc_map[dsc_id], rocketchat_data["room"][7])

        direct_id = rocketchat_data["room"][4]["_id"]
        self.assertIn(direct_id, direct_message_group_id_to_direct_message_group_map)
        self.assertEqual(
            direct_message_group_id_to_direct_message_group_map[direct_id],
            rocketchat_data["room"][4],
        )

        direct_message_group_id = rocketchat_data["room"][12]["_id"]
        self.assertIn(direct_message_group_id, direct_message_group_id_to_direct_message_group_map)
        self.assertEqual(
            direct_message_group_id_to_direct_message_group_map[direct_message_group_id],
            rocketchat_data["room"][12],
        )

        livechat_id = rocketchat_data["room"][14]["_id"]
        self.assertIn(livechat_id, livechat_id_to_livechat_map)
        self.assertEqual(livechat_id_to_livechat_map[livechat_id], rocketchat_data["room"][14])

    def test_convert_channel_data(self) -> None:
        fixture_dir_name = self.fixture_file_name("", "rocketchat_fixtures")
        rocketchat_data = rocketchat_data_to_dict(fixture_dir_name)

        mock_realm_dict: ZerverFieldsT = dict(zerver_realm=[dict()])
        zerver_realm = mock_realm_dict["zerver_realm"]
        realm_id = 3
        stream_id_mapper = IdMapper[str]()

        room_id_to_room_map: dict[str, dict[str, Any]] = {}
        team_id_to_team_map: dict[str, dict[str, Any]] = {}
        dsc_id_to_dsc_map: dict[str, dict[str, Any]] = {}
        direct_id_to_direct_map: dict[str, dict[str, Any]] = {}
        direct_message_group_id_to_direct_message_group_map: dict[str, dict[str, Any]] = {}
        livechat_id_to_livechat_map: dict[str, dict[str, Any]] = {}

        with self.assertLogs(level="INFO"):
            categorize_channels_and_map_with_id(
                channel_data=rocketchat_data["room"],
                room_id_to_room_map=room_id_to_room_map,
                team_id_to_team_map=team_id_to_team_map,
                dsc_id_to_dsc_map=dsc_id_to_dsc_map,
                direct_id_to_direct_map=direct_id_to_direct_map,
                direct_message_group_id_to_direct_message_group_map=direct_message_group_id_to_direct_message_group_map,
                livechat_id_to_livechat_map=livechat_id_to_livechat_map,
            )

        zerver_stream = convert_channel_data(
            realm=mock_realm_dict,
            room_id_to_room_map=room_id_to_room_map,
            team_id_to_team_map=team_id_to_team_map,
            stream_id_mapper=stream_id_mapper,
            realm_id=realm_id,
        )

        # Only rooms are converted to streams.
        self.assert_length(room_id_to_room_map, 6)
        self.assert_length(zerver_stream, 6)

        # Normal public stream
        self.assertEqual(zerver_stream[0]["name"], "general")
        self.assertEqual(zerver_stream[0]["invite_only"], False)
        self.assertEqual(zerver_stream[0]["description"], "This is a general channel.")
        self.assertEqual(zerver_stream[0]["rendered_description"], "")
        self.assertEqual(zerver_stream[0]["stream_post_policy"], 1)
        self.assertEqual(zerver_stream[0]["realm"], realm_id)

        self.assertEqual(
            zerver_realm[0]["zulip_update_announcements_stream"], zerver_stream[0]["id"]
        )
        self.assertEqual(zerver_realm[0]["new_stream_announcements_stream"], zerver_stream[0]["id"])

        # Private stream
        self.assertEqual(zerver_stream[1]["name"], "random")
        self.assertEqual(zerver_stream[1]["invite_only"], True)
        self.assertEqual(zerver_stream[1]["description"], "")
        self.assertEqual(zerver_stream[1]["rendered_description"], "")
        self.assertEqual(zerver_stream[1]["stream_post_policy"], 1)
        self.assertEqual(zerver_stream[1]["realm"], realm_id)

        # Team main
        self.assertEqual(zerver_stream[3]["name"], "[TEAM] team-harry-potter")
        self.assertEqual(zerver_stream[3]["invite_only"], True)
        self.assertEqual(
            zerver_stream[3]["description"], "Welcome to the official Harry Potter team."
        )
        self.assertEqual(zerver_stream[3]["rendered_description"], "")
        self.assertEqual(zerver_stream[3]["stream_post_policy"], 1)
        self.assertEqual(zerver_stream[3]["realm"], realm_id)

        # Team channel
        self.assertEqual(zerver_stream[5]["name"], "thp-channel-2")
        self.assertEqual(zerver_stream[5]["invite_only"], False)
        self.assertEqual(zerver_stream[5]["description"], "[Team team-harry-potter channel]. ")
        self.assertEqual(zerver_stream[5]["rendered_description"], "")
        self.assertEqual(zerver_stream[5]["stream_post_policy"], 1)
        self.assertEqual(zerver_stream[5]["realm"], realm_id)

        # Archived channels are imported as archived.
        self.assertFalse(zerver_stream[0]["deactivated"])
        self.assertTrue(zerver_stream[5]["deactivated"])

    def test_convert_channel_data_with_archived_general_channel(self) -> None:
        fixture_dir_name = self.fixture_file_name("", "rocketchat_fixtures")
        rocketchat_data = rocketchat_data_to_dict(fixture_dir_name)

        mock_realm_dict: ZerverFieldsT = dict(zerver_realm=[dict()])
        room_id_to_room_map: dict[str, dict[str, Any]] = {}
        team_id_to_team_map: dict[str, dict[str, Any]] = {}

        with self.assertLogs(level="INFO"):
            categorize_channels_and_map_with_id(
                channel_data=rocketchat_data["room"],
                room_id_to_room_map=room_id_to_room_map,
                team_id_to_team_map=team_id_to_team_map,
                dsc_id_to_dsc_map={},
                direct_id_to_direct_map={},
                direct_message_group_id_to_direct_message_group_map={},
                livechat_id_to_livechat_map={},
            )
        general_room = next(
            room for room in room_id_to_room_map.values() if room["name"] == "general"
        )
        general_room["archived"] = True

        channels = convert_channel_data(
            realm=mock_realm_dict,
            room_id_to_room_map=room_id_to_room_map,
            team_id_to_team_map=team_id_to_team_map,
            stream_id_mapper=IdMapper[str](),
            realm_id=3,
        )

        self.assertEqual(channels[0]["name"], "general")
        self.assertTrue(channels[0]["deactivated"])
        self.assertNotIn("new_stream_announcements_stream", mock_realm_dict["zerver_realm"][0])
        self.assertNotIn("zulip_update_announcements_stream", mock_realm_dict["zerver_realm"][0])

    def test_convert_stream_subscription_data(self) -> None:
        fixture_dir_name = self.fixture_file_name("", "rocketchat_fixtures")
        rocketchat_data = rocketchat_data_to_dict(fixture_dir_name)

        mock_realm_dict: ZerverFieldsT = dict(zerver_realm=[dict()])
        realm_id = 3
        domain_name = "zulip.com"

        user_handler = UserHandler()
        subscriber_handler = SubscriberHandler[str]()
        user_id_mapper = IdMapper[str]()
        stream_id_mapper = IdMapper[str]()

        user_id_to_user_map = map_user_id_to_user(rocketchat_data["user"])

        process_users(
            user_id_to_user_map=user_id_to_user_map,
            realm_id=realm_id,
            domain_name=domain_name,
            user_handler=user_handler,
            user_id_mapper=user_id_mapper,
        )

        room_id_to_room_map: dict[str, dict[str, Any]] = {}
        team_id_to_team_map: dict[str, dict[str, Any]] = {}
        dsc_id_to_dsc_map: dict[str, dict[str, Any]] = {}
        direct_id_to_direct_map: dict[str, dict[str, Any]] = {}
        direct_message_group_id_to_direct_message_group_map: dict[str, dict[str, Any]] = {}
        livechat_id_to_livechat_map: dict[str, dict[str, Any]] = {}

        with self.assertLogs(level="INFO"):
            categorize_channels_and_map_with_id(
                channel_data=rocketchat_data["room"],
                room_id_to_room_map=room_id_to_room_map,
                team_id_to_team_map=team_id_to_team_map,
                dsc_id_to_dsc_map=dsc_id_to_dsc_map,
                direct_id_to_direct_map=direct_id_to_direct_map,
                direct_message_group_id_to_direct_message_group_map=direct_message_group_id_to_direct_message_group_map,
                livechat_id_to_livechat_map=livechat_id_to_livechat_map,
            )

        zerver_stream = convert_channel_data(
            realm=mock_realm_dict,
            room_id_to_room_map=room_id_to_room_map,
            team_id_to_team_map=team_id_to_team_map,
            stream_id_mapper=stream_id_mapper,
            realm_id=realm_id,
        )

        convert_stream_subscription_data(
            user_id_to_user_map=user_id_to_user_map,
            dsc_id_to_dsc_map=dsc_id_to_dsc_map,
            zerver_stream=zerver_stream,
            stream_id_mapper=stream_id_mapper,
            user_id_mapper=user_id_mapper,
            subscriber_handler=subscriber_handler,
        )

        priyansh_id = user_id_mapper.get(rocketchat_data["user"][1]["_id"])
        harry_id = user_id_mapper.get(rocketchat_data["user"][2]["_id"])
        hermione_id = user_id_mapper.get(rocketchat_data["user"][3]["_id"])
        ron_id = user_id_mapper.get(rocketchat_data["user"][4]["_id"])
        voldemort_id = user_id_mapper.get(rocketchat_data["user"][5]["_id"])

        self.assertEqual(
            subscriber_handler.get_users(stream_id=zerver_stream[0]["id"]),
            {priyansh_id, harry_id, ron_id, hermione_id, voldemort_id},
        )
        self.assertEqual(
            subscriber_handler.get_users(stream_id=zerver_stream[1]["id"]), {priyansh_id, harry_id}
        )
        self.assertEqual(
            subscriber_handler.get_users(stream_id=zerver_stream[2]["id"]), {harry_id, hermione_id}
        )
        self.assertEqual(
            subscriber_handler.get_users(stream_id=zerver_stream[3]["id"]),
            {harry_id, ron_id, hermione_id},
        )
        self.assertEqual(subscriber_handler.get_users(stream_id=zerver_stream[4]["id"]), {harry_id})
        self.assertEqual(subscriber_handler.get_users(stream_id=zerver_stream[5]["id"]), {harry_id})

        # Add a new channel with no user.
        no_user_channel: dict[str, Any] = {
            "_id": "rand0mID",
            "ts": datetime(2021, 7, 15, 10, 58, 23, 647000, tzinfo=timezone.utc),
            "t": "c",
            "name": "no-user-channel",
        }
        room_id_to_room_map[no_user_channel["_id"]] = no_user_channel

        zerver_stream = convert_channel_data(
            realm=mock_realm_dict,
            room_id_to_room_map=room_id_to_room_map,
            team_id_to_team_map=team_id_to_team_map,
            stream_id_mapper=stream_id_mapper,
            realm_id=realm_id,
        )

        convert_stream_subscription_data(
            user_id_to_user_map=user_id_to_user_map,
            dsc_id_to_dsc_map=dsc_id_to_dsc_map,
            zerver_stream=zerver_stream,
            stream_id_mapper=stream_id_mapper,
            user_id_mapper=user_id_mapper,
            subscriber_handler=subscriber_handler,
        )

        self.assert_length(subscriber_handler.get_users(stream_id=zerver_stream[6]["id"]), 0)
        self.assertFalse(zerver_stream[6]["deactivated"])

    def test_convert_direct_message_group_data(self) -> None:
        fixture_dir_name = self.fixture_file_name("", "rocketchat_fixtures")
        rocketchat_data = rocketchat_data_to_dict(fixture_dir_name)

        realm_id = 3
        domain_name = "zulip.com"

        user_handler = UserHandler()
        subscriber_handler = SubscriberHandler[str]()
        user_id_mapper = IdMapper[str]()
        direct_message_group_id_mapper = IdMapper[str]()

        user_id_to_user_map = map_user_id_to_user(rocketchat_data["user"])

        process_users(
            user_id_to_user_map=user_id_to_user_map,
            realm_id=realm_id,
            domain_name=domain_name,
            user_handler=user_handler,
            user_id_mapper=user_id_mapper,
        )

        direct_message_group_id_to_direct_message_group_map: dict[str, dict[str, Any]] = {}

        with self.assertLogs(level="INFO"):
            categorize_channels_and_map_with_id(
                channel_data=rocketchat_data["room"],
                room_id_to_room_map={},
                team_id_to_team_map={},
                dsc_id_to_dsc_map={},
                direct_id_to_direct_map={},
                direct_message_group_id_to_direct_message_group_map=direct_message_group_id_to_direct_message_group_map,
                livechat_id_to_livechat_map={},
            )

        zerver_direct_message_group = convert_direct_message_group_data(
            direct_message_group_id_to_direct_message_group_map=direct_message_group_id_to_direct_message_group_map,
            direct_message_group_id_mapper=direct_message_group_id_mapper,
            user_id_mapper=user_id_mapper,
            subscriber_handler=subscriber_handler,
        )

        self.assert_length(zerver_direct_message_group, 2)

        rc_direct_message_group_id = rocketchat_data["room"][4]["_id"]
        self.assertTrue(direct_message_group_id_mapper.has(rc_direct_message_group_id))

        direct_message_group_id = direct_message_group_id_mapper.get(rc_direct_message_group_id)
        self.assertEqual(
            subscriber_handler.get_users(direct_message_group_id=direct_message_group_id), {3, 4}
        )

        rc_direct_message_group_id = rocketchat_data["room"][12]["_id"]
        self.assertTrue(direct_message_group_id_mapper.has(rc_direct_message_group_id))

        direct_message_group_id = direct_message_group_id_mapper.get(rc_direct_message_group_id)
        self.assertEqual(
            subscriber_handler.get_users(direct_message_group_id=direct_message_group_id), {3, 4, 5}
        )

        # Direct message groups referencing a deleted user not in users.bson
        # should synthesize a Deleted user profile and reuse its ID.
        deleted_uid = "missingDMUser001"
        dm_with_deleted = {
            "dmWithDeleted": {
                "_id": "dmWithDeleted",
                "t": "d",
                "uids": [rocketchat_data["user"][2]["_id"], deleted_uid],
                "ts": datetime(2021, 11, 6, 12, 0, 0, tzinfo=timezone.utc),
            }
        }
        convert_direct_message_group_data(
            direct_message_group_id_to_direct_message_group_map=dm_with_deleted,
            direct_message_group_id_mapper=direct_message_group_id_mapper,
            user_id_mapper=user_id_mapper,
            subscriber_handler=subscriber_handler,
            realm_id=realm_id,
            domain_name=domain_name,
            user_handler=user_handler,
        )
        deleted_user_id = user_id_mapper.get(deleted_uid)
        deleted_user = user_handler.get_user(deleted_user_id)
        self.assertEqual(deleted_user["full_name"], "Deleted user")
        self.assertEqual(deleted_user["email"], f"deleteduser{deleted_user_id}@zulip.com")
        self.assertFalse(deleted_user["is_active"])
        self.assertTrue(deleted_user["is_mirror_dummy"])
        self.assertTrue(deleted_user["is_deleted"])
        self.assertFalse(deleted_user["is_imported_stub"])
        dm_group_id = direct_message_group_id_mapper.get("dmWithDeleted")
        self.assertEqual(
            subscriber_handler.get_users(direct_message_group_id=dm_group_id),
            {3, deleted_user_id},
        )

    def test_write_emoticon_data(self) -> None:
        fixture_dir_name = self.fixture_file_name("", "rocketchat_fixtures")
        rocketchat_data = rocketchat_data_to_dict(fixture_dir_name)
        output_dir = self.make_import_output_dir("rocketchat")

        with self.assertLogs(level="INFO"):
            zerver_realmemoji = build_custom_emoji(
                realm_id=3,
                custom_emoji_data=rocketchat_data["custom_emoji"],
                output_dir=output_dir,
            )

        self.assert_length(zerver_realmemoji, 5)
        self.assertEqual(zerver_realmemoji[0]["name"], "tick")
        self.assertEqual(zerver_realmemoji[0]["file_name"], "tick.png")
        self.assertEqual(zerver_realmemoji[0]["realm"], 3)
        self.assertEqual(zerver_realmemoji[0]["deactivated"], False)

        self.assertEqual(zerver_realmemoji[1]["name"], "check")
        self.assertEqual(zerver_realmemoji[1]["file_name"], "tick.png")
        self.assertEqual(zerver_realmemoji[1]["realm"], 3)
        self.assertEqual(zerver_realmemoji[1]["deactivated"], False)

        self.assertEqual(zerver_realmemoji[2]["name"], "zulip")
        self.assertEqual(zerver_realmemoji[2]["file_name"], "zulip.png")
        self.assertEqual(zerver_realmemoji[2]["realm"], 3)
        self.assertEqual(zerver_realmemoji[2]["deactivated"], False)

        records_file = os.path.join(output_dir, "emoji", "records.json")
        with open(records_file, "rb") as f:
            records_json = orjson.loads(f.read())

        self.assertEqual(records_json[0]["name"], "tick")
        self.assertEqual(records_json[0]["file_name"], "tick.png")
        self.assertEqual(records_json[0]["realm_id"], 3)
        self.assertEqual(records_json[1]["name"], "check")
        self.assertEqual(records_json[1]["file_name"], "tick.png")
        self.assertEqual(records_json[1]["realm_id"], 3)
        self.assertTrue(os.path.isfile(os.path.join(output_dir, "emoji", records_json[0]["path"])))

        self.assertEqual(records_json[2]["name"], "zulip")
        self.assertEqual(records_json[2]["file_name"], "zulip.png")
        self.assertEqual(records_json[2]["realm_id"], 3)
        self.assertTrue(os.path.isfile(os.path.join(output_dir, "emoji", records_json[2]["path"])))

    def test_write_emoticon_data_emoji_name_gets_sanitized(self) -> None:
        output_dir = self.make_import_output_dir("rocketchat")

        custom_emoji_data: dict[str, list[dict[str, Any]]] = {
            "emoji": [
                {
                    "name": "../../../etc/malicious",
                    "extension": "png",
                    "aliases": [],
                },
            ],
            "file": [],
            "chunk": [],
        }

        with self.assertLogs(level="INFO"):
            zerver_realmemoji = build_custom_emoji(
                realm_id=3,
                custom_emoji_data=custom_emoji_data,
                output_dir=output_dir,
            )

        self.assert_length(zerver_realmemoji, 1)
        # Verify the filename was sanitized to remove path separators.
        self.assertEqual(zerver_realmemoji[0]["file_name"], "......etcmalicious.png")

    def test_map_receiver_id_to_recipient_id(self) -> None:
        fixture_dir_name = self.fixture_file_name("", "rocketchat_fixtures")
        rocketchat_data = rocketchat_data_to_dict(fixture_dir_name)

        mock_realm_dict: ZerverFieldsT = dict(zerver_realm=[dict()])
        realm_id = 3
        domain_name = "zulip.com"

        user_handler = UserHandler()
        subscriber_handler = SubscriberHandler[str]()
        user_id_mapper = IdMapper[str]()
        stream_id_mapper = IdMapper[str]()
        direct_message_group_id_mapper = IdMapper[str]()

        user_id_to_user_map = map_user_id_to_user(rocketchat_data["user"])

        process_users(
            user_id_to_user_map=user_id_to_user_map,
            realm_id=realm_id,
            domain_name=domain_name,
            user_handler=user_handler,
            user_id_mapper=user_id_mapper,
        )

        room_id_to_room_map: dict[str, dict[str, Any]] = {}
        team_id_to_team_map: dict[str, dict[str, Any]] = {}
        dsc_id_to_dsc_map: dict[str, dict[str, Any]] = {}
        direct_id_to_direct_map: dict[str, dict[str, Any]] = {}
        direct_message_group_id_to_direct_message_group_map: dict[str, dict[str, Any]] = {}
        livechat_id_to_livechat_map: dict[str, dict[str, Any]] = {}

        with self.assertLogs(level="INFO"):
            categorize_channels_and_map_with_id(
                channel_data=rocketchat_data["room"],
                room_id_to_room_map=room_id_to_room_map,
                team_id_to_team_map=team_id_to_team_map,
                dsc_id_to_dsc_map=dsc_id_to_dsc_map,
                direct_id_to_direct_map=direct_id_to_direct_map,
                direct_message_group_id_to_direct_message_group_map=direct_message_group_id_to_direct_message_group_map,
                livechat_id_to_livechat_map=livechat_id_to_livechat_map,
            )

        zerver_stream = convert_channel_data(
            realm=mock_realm_dict,
            room_id_to_room_map=room_id_to_room_map,
            team_id_to_team_map=team_id_to_team_map,
            stream_id_mapper=stream_id_mapper,
            realm_id=realm_id,
        )

        zerver_direct_message_group = convert_direct_message_group_data(
            direct_message_group_id_to_direct_message_group_map=direct_message_group_id_to_direct_message_group_map,
            direct_message_group_id_mapper=direct_message_group_id_mapper,
            user_id_mapper=user_id_mapper,
            subscriber_handler=subscriber_handler,
        )

        all_users = user_handler.get_all_users()

        zerver_recipient = build_recipients(
            zerver_userprofile=all_users,
            zerver_stream=zerver_stream,
            zerver_direct_message_group=zerver_direct_message_group,
        )

        stream_id_to_recipient_id: dict[int, int] = {}
        user_id_to_recipient_id: dict[int, int] = {}
        direct_message_group_id_to_recipient_id: dict[int, int] = {}

        map_receiver_id_to_recipient_id(
            zerver_recipient=zerver_recipient,
            stream_id_to_recipient_id=stream_id_to_recipient_id,
            user_id_to_recipient_id=user_id_to_recipient_id,
            direct_message_group_id_to_recipient_id=direct_message_group_id_to_recipient_id,
        )

        # 6 for streams and 2 for DM groups.
        self.assert_length(zerver_recipient, 8)
        self.assert_length(stream_id_to_recipient_id, 6)
        self.assert_length(user_id_to_recipient_id, 0)
        self.assert_length(direct_message_group_id_to_recipient_id, 2)

        # Stream recipients are built first by `build_recipients`.
        self.assertEqual(
            stream_id_to_recipient_id[zerver_recipient[0]["type_id"]], zerver_recipient[0]["id"]
        )
        self.assertEqual(
            stream_id_to_recipient_id[zerver_recipient[1]["type_id"]], zerver_recipient[1]["id"]
        )

        self.assertEqual(
            direct_message_group_id_to_recipient_id[zerver_recipient[6]["type_id"]],
            zerver_recipient[6]["id"],
        )

    def test_build_reactions(self) -> None:
        fixture_dir_name = self.fixture_file_name("", "rocketchat_fixtures")
        rocketchat_data = rocketchat_data_to_dict(fixture_dir_name)
        output_dir = self.make_import_output_dir("rocketchat")

        with self.assertLogs(level="INFO"):
            zerver_realmemoji = build_custom_emoji(
                realm_id=3,
                custom_emoji_data=rocketchat_data["custom_emoji"],
                output_dir=output_dir,
            )

        total_reactions: list[ZerverFieldsT] = []

        reactions = [
            {"name": "grin", "user_id": 3},
            {"name": "grinning", "user_id": 3},
            {"name": "innocent", "user_id": 2},
            {"name": "star_struck", "user_id": 4},
            {"name": "heart", "user_id": 3},
            {"name": "rocket", "user_id": 4},
            {"name": "check", "user_id": 2},
            {"name": "zulip", "user_id": 3},
            {"name": "harry-ron", "user_id": 4},
        ]

        build_reactions(
            total_reactions=total_reactions,
            reactions=reactions,
            message_id=3,
            zerver_realmemoji=zerver_realmemoji,
        )

        # :grin: is not present in Zulip's default emoji set,
        # or in Reaction.UNICODE_EMOJI reaction type.
        self.assert_length(total_reactions, 8)

        grinning_emoji_code = name_to_codepoint["grinning"]
        innocent_emoji_code = name_to_codepoint["innocent"]
        heart_emoji_code = name_to_codepoint["heart"]
        rocket_emoji_code = name_to_codepoint["rocket"]
        star_struck_emoji_code = name_to_codepoint["star_struck"]

        realmemoji_code = {}
        for emoji in zerver_realmemoji:
            realmemoji_code[emoji["name"]] = emoji["id"]

        self.assertEqual(
            self.get_set(total_reactions, "reaction_type"),
            {Reaction.UNICODE_EMOJI, Reaction.REALM_EMOJI},
        )
        self.assertEqual(
            self.get_set(total_reactions, "emoji_name"),
            {
                "grinning",
                "innocent",
                "star_struck",
                "heart",
                "rocket",
                "check",
                "zulip",
                "harry-ron",
            },
        )
        self.assertEqual(
            self.get_set(total_reactions, "emoji_code"),
            {
                grinning_emoji_code,
                innocent_emoji_code,
                heart_emoji_code,
                rocket_emoji_code,
                star_struck_emoji_code,
                realmemoji_code["check"],
                realmemoji_code["zulip"],
                realmemoji_code["harry-ron"],
            },
        )
        self.assertEqual(self.get_set(total_reactions, "user_profile"), {2, 3, 4})
        self.assert_length(self.get_set(total_reactions, "id"), 8)
        self.assert_length(self.get_set(total_reactions, "message"), 1)

    def test_process_message_attachment(self) -> None:
        fixture_dir_name = self.fixture_file_name("", "rocketchat_fixtures")
        rocketchat_data = rocketchat_data_to_dict(fixture_dir_name)
        output_dir = self.make_import_output_dir("mattermost")

        user_id_to_user_map = map_user_id_to_user(rocketchat_data["user"])

        realm_id = 3
        domain_name = "zulip.com"

        user_handler = UserHandler()
        user_id_mapper = IdMapper[str]()

        process_users(
            user_id_to_user_map=user_id_to_user_map,
            realm_id=realm_id,
            domain_name=domain_name,
            user_handler=user_handler,
            user_id_mapper=user_id_mapper,
        )

        zerver_attachments: list[AttachmentRecordData] = []
        uploads_list: list[UploadRecordData] = []

        attachment_mock = mock.MagicMock()
        attachment_mock.return_value = (
            {
                "_id": "MmgXWQbD3hXYyGSai",
                "name": "harry-ron.jpg",
                "size": 149467,
                "type": "image/jpeg",
                "rid": "7scLEFgSgYXDqQwRM",
                "userId": "LdBZ7kPxtKESyHPEe",
                "store": "GridFS:Uploads",
                "_updatedAt": datetime(2021, 7, 30, 22, 3, 11, 351000, tzinfo=timezone.utc),
                "instanceId": "tYveC9XFjoWEn68mx",
                "identify": {"format": "jpeg", "size": {"width": 1500, "height": 750}},
                "complete": True,
                "etag": "Hp6BwNq6mjqmSe4GH",
                "path": "/ufs/GridFS:Uploads/MmgXWQbD3hXYyGSai/harry-ron.jpg",
                "progress": 1,
                "token": "08397aB979",
                "uploadedAt": datetime(2021, 7, 30, 22, 3, 12, 675000, tzinfo=timezone.utc),
                "uploading": False,
                "url": "http://localhost:3000/ufs/GridFS:Uploads/MmgXWQbD3hXYyGSai/harry-ron.jpg",
                "description": "Just a random pic!",
                "typeGroup": "image",
            },
            iter([b"moose\n", b"thing\n"]),
        )
        process_message_attachment(
            upload={"_id": "MmgXWQbD3hXYyGSai", "name": "harry-ron.jpg", "type": "image/jpeg"},
            realm_id=3,
            message_id=1,
            user_id=3,
            zerver_attachment=zerver_attachments,
            uploads_list=uploads_list,
            attachment_lookup=attachment_mock,
            output_dir=output_dir,
        )

        self.assert_length(zerver_attachments, 1)
        self.assertEqual(zerver_attachments[0].file_name, "harry-ron.jpg")
        self.assertEqual(zerver_attachments[0].owner, 3)
        self.assertEqual(
            user_handler.get_user(zerver_attachments[0].owner)["email"], "harrypotter@email.com"
        )
        # TODO: Assert this for False after fixing the file permissions in direct messages
        self.assertTrue(zerver_attachments[0].is_realm_public)

        self.assert_length(uploads_list, 1)
        self.assertEqual(uploads_list[0].user_profile_id, 3)

        attachment_out_path = os.path.join(output_dir, "uploads", zerver_attachments[0].path_id)
        self.assertTrue(os.path.exists(attachment_out_path))
        self.assertTrue(os.path.isfile(attachment_out_path))

    def test_make_user_messages_mixed_batch(self) -> None:
        """Test that make_user_messages correctly sets the is_private flag
        per-message even when a batch contains both channel and DM messages."""
        from zerver.data_import.import_util import make_user_messages

        # Build a batch with a channel message followed by a DM message
        zerver_message = [
            {
                "id": 1,
                "recipient": 10,
                "sender": 100,
                "is_channel_message": True,
            },
            {
                "id": 2,
                "recipient": 20,
                "sender": 200,
                "is_channel_message": False,
            },
        ]
        subscriber_map: dict[int, set[int]] = {10: {100, 101}, 20: {200, 201}}
        mention_map: dict[int, set[int]] = {1: set(), 2: set()}

        user_messages = make_user_messages(
            zerver_message=zerver_message,
            subscriber_map=subscriber_map,
            mention_map=mention_map,
        )

        # Channel message (id=1) should not have is_private flag (2048)
        channel_ums = [um for um in user_messages if um["message"] == 1]
        for um in channel_ums:
            self.assertFalse(um["flags_mask"] & 2048)

        # DM message (id=2) should have is_private flag (2048)
        dm_ums = [um for um in user_messages if um["message"] == 2]
        for um in dm_ums:
            self.assertTrue(um["flags_mask"] & 2048)

    def test_attachment_index_and_lookup(self) -> None:
        """Test the index-based attachment lookup: _build_chunk_index builds
        a correct offset index, and attachment_lookup uses it to find uploads
        and yield chunk data in correct n-order."""
        from bsonstream import KeyValueBSONInput

        from zerver.data_import.rocketchat import _build_chunk_index

        fixture_dir_name = self.fixture_file_name("", "rocketchat_fixtures")
        uploads_path = os.path.join(fixture_dir_name, "rocketchat_uploads.bson")
        chunks_path = os.path.join(fixture_dir_name, "rocketchat_uploads.chunks.bson")

        with (
            open(uploads_path, "rb") as uploads_fh,
            open(chunks_path, "rb") as chunks_fh,
        ):
            upload_index: dict[str, dict[str, Any]] = {}
            for doc in KeyValueBSONInput(fh=uploads_fh):
                upload_index[doc["_id"]] = doc

            chunk_index = _build_chunk_index(chunks_fh)

            self.assert_length(upload_index, 4)
            self.assert_length(chunk_index, 4)

            # harry-ron.jpg: single chunk
            self.assertIn("MmgXWQbD3hXYyGSai", chunk_index)
            self.assert_length(chunk_index["MmgXWQbD3hXYyGSai"], 1)

            # Hogwarts Curriculum.pdf: 3 chunks, stored as n=0,2,1 in file.
            # Index must be sorted by n.
            pdf_entries = chunk_index["4BoikTP2ZZkE5RsGh"]
            self.assert_length(pdf_entries, 3)
            self.assertEqual([n for n, _offset in pdf_entries], [0, 1, 2])

            # Verify seeking to indexed offsets yields correct data
            for n, offset in pdf_entries:
                chunks_fh.seek(offset)
                doc = KeyValueBSONInput(fh=chunks_fh).read()
                assert doc is not None
                self.assertEqual(doc["files_id"], "4BoikTP2ZZkE5RsGh")
                self.assertEqual(doc["n"], n)

            # Unknown upload
            self.assertNotIn("nonexistent_id", upload_index)

    def test_process_message_attachment_unknown(self) -> None:
        """Test that process_message_attachment handles an unknown attachment
        (attachment_lookup returns None) by returning empty content."""

        output_dir = self.make_import_output_dir("mattermost")

        zerver_attachments: list[AttachmentRecordData] = []
        uploads_list: list[UploadRecordData] = []

        attachment_mock = mock.MagicMock()
        attachment_mock.return_value = None

        with self.assertLogs(level="INFO") as info_log:
            content, has_image = process_message_attachment(
                upload={"_id": "unknown_id", "name": "missing.jpg", "type": "image/jpeg"},
                realm_id=3,
                message_id=42,
                user_id=3,
                zerver_attachment=zerver_attachments,
                uploads_list=uploads_list,
                attachment_lookup=attachment_mock,
                output_dir=output_dir,
            )

        self.assertEqual(content, "")
        self.assertFalse(has_image)
        self.assert_length(zerver_attachments, 0)
        self.assert_length(uploads_list, 0)
        self.assertIn(
            "INFO:root:Skipping unknown attachment of message_id: 42",
            info_log.output,
        )

    def read_file(self, team_output_dir: str, output_file: str) -> Any:
        full_path = os.path.join(team_output_dir, output_file)
        with open(full_path, "rb") as f:
            return orjson.loads(f.read())

    def read_message_files(self, output_dir: str) -> dict[str, list[Any]]:
        """Read all messages-NNNNNN.json files and combine them."""
        all_messages: list[Any] = []
        all_usermessages: list[Any] = []
        dump_file_id = 1
        while True:
            message_file = os.path.join(output_dir, f"messages-{dump_file_id:06}.json")
            if not os.path.exists(message_file):
                break
            data = self.read_file(output_dir, f"messages-{dump_file_id:06}.json")
            all_messages.extend(data["zerver_message"])
            all_usermessages.extend(data["zerver_usermessage"])
            dump_file_id += 1
        return {"zerver_message": all_messages, "zerver_usermessage": all_usermessages}

    def test_do_convert_data(self) -> None:
        rocketchat_data_dir = self.fixture_file_name("", "rocketchat_fixtures")
        output_dir = self.make_import_output_dir("rocketchat")

        with (
            self.assertLogs(level="INFO") as info_log,
            self.settings(EXTERNAL_HOST="zulip.example.com"),
            mock.patch("zerver.data_import.rocketchat.MESSAGE_BATCH_SIZE", 5),
        ):
            # We need to mock EXTERNAL_HOST to be a valid domain because rocketchat's importer
            # uses it to generate email addresses for users without an email specified.
            do_convert_data(
                rocketchat_data_dir=rocketchat_data_dir,
                output_dir=output_dir,
            )
        self.assertEqual(
            info_log.output,
            [
                "INFO:root:Starting to process custom emoji",
                "INFO:root:Done processing emoji",
                "INFO:root:Direct message group channel found. UIDs: ['LdBZ7kPxtKESyHPEe', 'M2sXGqoQRJQwQoXY2']",
                "INFO:root:Direct message group channel found. UIDs: ['LdBZ7kPxtKESyHPEe', 'NTzobKvioAAdsAJHv']",
                "INFO:root:Direct message group channel found. UIDs: ['LdBZ7kPxtKESyHPEe', 'M2sXGqoQRJQwQoXY2', 'os6N2Xg2JkNMCSW9Z']",
                "INFO:root:skipping direct messages discussion mention: Discussion with Hermione",
                "INFO:root:Exporting migration status",
            ],
        )

        self.assertEqual(os.path.exists(os.path.join(output_dir, "avatars")), True)
        self.assertEqual(os.path.exists(os.path.join(output_dir, "emoji")), True)
        self.assertEqual(os.path.exists(os.path.join(output_dir, "uploads")), True)
        self.assertEqual(os.path.exists(os.path.join(output_dir, "attachment.json")), True)
        self.assertTrue(os.path.exists(output_dir + "/migration_status.json"))

        realm = self.read_file(output_dir, "realm.json")

        self.assertEqual(
            "Organization imported from Rocket.Chat!", realm["zerver_realm"][0]["description"]
        )

        exported_user_ids = self.get_set(realm["zerver_userprofile"], "id")
        self.assert_length(exported_user_ids, 7)

        exported_user_full_names = self.get_set(realm["zerver_userprofile"], "full_name")
        self.assertEqual(
            exported_user_full_names,
            {
                "Rocket.Cat",
                "Priyansh Garg",
                "Harry Potter",
                "Hermione Granger",
                "Ron Weasley",
                "Lord Voldemort",
                "Deleted user",
            },
        )

        exported_user_emails = self.get_set(realm["zerver_userprofile"], "email")
        self.assertEqual(
            exported_user_emails,
            {
                "rocket.cat-bot@zulip.example.com",
                "priyansh3133@email.com",
                "harrypotter@email.com",
                "hermionegranger@email.com",
                "ronweasley@email.com",
                "lordvoldemort@email.com",
                "deleteduser7@zulip.example.com",
            },
        )

        self.assert_length(realm["zerver_stream"], 6)
        exported_stream_names = self.get_set(realm["zerver_stream"], "name")
        self.assertEqual(
            exported_stream_names,
            {
                "general",
                "random",
                "gryffindor-common-room",
                "[TEAM] team-harry-potter",
                "heya",
                "thp-channel-2",
            },
        )
        self.assertEqual(
            self.get_set(realm["zerver_stream"], "realm"), {realm["zerver_realm"][0]["id"]}
        )
        self.assertEqual(
            {stream["name"] for stream in realm["zerver_stream"] if stream["deactivated"]},
            {"thp-channel-2"},
        )

        self.assert_length(realm["zerver_defaultstream"], 0)

        exported_recipient_ids = self.get_set(realm["zerver_recipient"], "id")
        # 6 streams + 2 DM groups (no personal recipients after import).
        self.assert_length(exported_recipient_ids, 8)
        exported_recipient_types = self.get_set(realm["zerver_recipient"], "type")
        self.assertEqual(
            exported_recipient_types,
            {Recipient.STREAM, Recipient.DIRECT_MESSAGE_GROUP},
        )

        messages = self.read_message_files(output_dir)

        exported_messages_id = self.get_set(messages["zerver_message"], "id")
        self.assertIn(messages["zerver_message"][0]["sender"], exported_user_ids)
        self.assertIn(messages["zerver_message"][0]["recipient"], exported_recipient_ids)
        self.assertIn(
            messages["zerver_message"][0]["content"], "Hey everyone, how's it going??\n\n"
        )

        exported_usermessage_userprofiles = self.get_set(
            messages["zerver_usermessage"], "user_profile"
        )
        # Rocket.Cat is not subscribed to any recipient (stream/direct messages) with messages.
        self.assert_length(exported_usermessage_userprofiles, 6)
        exported_usermessage_messages = self.get_set(messages["zerver_usermessage"], "message")
        self.assertEqual(exported_usermessage_messages, exported_messages_id)

        with self.assertLogs(level="INFO"):
            do_import_realm(
                import_dir=output_dir,
                subdomain="hogwarts",
            )

        realm = get_realm("hogwarts")

        self.assertFalse(get_user("rocket.cat-bot@zulip.example.com", realm).is_mirror_dummy)
        self.assertTrue(get_user("rocket.cat-bot@zulip.example.com", realm).is_bot)
        self.assertFalse(get_user("harrypotter@email.com", realm).is_mirror_dummy)
        self.assertFalse(get_user("harrypotter@email.com", realm).is_bot)
        self.assertFalse(get_user("ronweasley@email.com", realm).is_mirror_dummy)
        self.assertFalse(get_user("ronweasley@email.com", realm).is_bot)
        self.assertFalse(get_user("hermionegranger@email.com", realm).is_mirror_dummy)
        self.assertFalse(get_user("hermionegranger@email.com", realm).is_bot)

        deleted_user = get_user("deleteduser7@zulip.example.com", realm)
        self.assertEqual(deleted_user.full_name, "Deleted user")
        self.assertEqual(deleted_user.delivery_email, "deleteduser7@zulip.example.com")
        self.assertFalse(deleted_user.is_active)
        self.assertTrue(deleted_user.is_mirror_dummy)
        self.assertTrue(deleted_user.is_deleted)
        self.assertFalse(deleted_user.is_bot)
        self.assertIsNone(deleted_user.bot_type)
        self.assertIsNone(deleted_user.bot_owner)
        self.assertEqual(deleted_user.role, UserProfile.ROLE_MEMBER)
        self.assertEqual(deleted_user.timezone, "")
        self.assertEqual(deleted_user.default_language, "en")
        self.assertEqual(
            deleted_user.email_address_visibility,
            UserProfile.EMAIL_ADDRESS_VISIBILITY_EVERYONE,
        )
        self.assertFalse(deleted_user.is_imported_stub)
        self.assertFalse(deleted_user.has_usable_password())

        imported_messages = Message.objects.filter(realm_id=realm.id)
        for message in imported_messages:
            self.assertIsNotNone(message.rendered_content)
        # After removing user_joined, added_user, discussion_created, etc.
        # messages.
        self.assert_length(imported_messages, 60)

        stream_messages = imported_messages.filter(recipient__type=Recipient.STREAM).order_by(
            "date_sent"
        )
        stream_recipients = stream_messages.values_list("recipient", flat=True)
        self.assert_length(stream_messages, 46)
        self.assert_length(set(stream_recipients), 5)
        self.assertEqual(stream_messages[0].sender.email, "priyansh3133@email.com")
        self.assertEqual(stream_messages[0].content, "Hey everyone, how's it going??")

        self.assertEqual(stream_messages[23].sender.email, "harrypotter@email.com")
        self.assertRegex(
            stream_messages[23].content,
            "Just a random pic!\n\n\\[harry-ron.jpg\\]\\(.*\\)",
        )
        self.assertTrue(stream_messages[23].has_attachment)
        self.assertTrue(stream_messages[23].has_image)
        self.assertTrue(stream_messages[23].has_link)

        deleted_user_messages = stream_messages.filter(sender=deleted_user)
        self.assert_length(deleted_user_messages, 2)
        self.assertEqual(deleted_user_messages[0].content, "First message from a deleted user.")
        self.assertEqual(
            deleted_user_messages[1].content, "Second message from the same deleted user."
        )

        group_direct_messages = imported_messages.filter(
            recipient__type=Recipient.DIRECT_MESSAGE_GROUP
        ).order_by("date_sent")
        direct_message_group_recipients = group_direct_messages.values_list("recipient", flat=True)
        self.assert_length(group_direct_messages, 14)
        self.assert_length(set(direct_message_group_recipients), 8)
        self.assertEqual(group_direct_messages[0].sender.email, "harrypotter@email.com")

        self.verify_emoji_code_foreign_keys()

    def test_truncate_name(self) -> None:
        self.assertEqual("foobar", truncate_name("foobar", 42, 60))

        self.assertEqual("1234567890 [42]", truncate_name("12345678901234567890", 42, 15))
