import os

import orjson

from zerver.lib.narrow_helpers import NarrowTerm
from zerver.lib.test_classes import ZulipTestCase
from zerver.lib.types import UserDisplayRecipient
from zerver.lib.url_decoding import parse_narrow_url
from zerver.lib.url_encoding import (
    direct_message_group_narrow_url,
    encode_channel,
    encode_hash_component,
    encode_user_ids,
    message_link_url,
    search_terms_to_hash,
    stream_message_url,
    user_ids_to_slug,
)
from zerver.models.messages import Message
from zerver.models.realms import get_realm
from zerver.models.streams import get_stream


class URLEncodeTest(ZulipTestCase):
    def test_encode_hash_component(self) -> None:
        fixture_path = os.path.join(
            os.path.dirname(__file__), "fixtures/url_encoding_test_cases.json"
        )
        with open(fixture_path, "rb") as f:
            data = orjson.loads(f.read())
        for test in data:
            with self.subTest(name=test["name"]):
                self.assertEqual(encode_hash_component(test["input"]), test["expected_output"])

    def test_encode_channel(self) -> None:
        # We have more tests for this function in `test_topic_link_utils.py`
        self.assertEqual(encode_channel(9, "Verona"), "9-Verona")
        self.assertEqual(encode_channel(123, "General"), "123-General")
        self.assertEqual(encode_channel(7, "random_channel"), "7-random_channel")
        self.assertEqual(encode_channel(9, "Verona", with_operator=True), "channel/9-Verona")

    def test_encode_user_ids(self) -> None:
        # Group narrow URL has 3 or more user IDs
        self.assertEqual(encode_user_ids([1, 2, 3]), "1,2,3-group")
        self.assertEqual(encode_user_ids([3, 1, 2]), "1,2,3-group")

        # One-on-one narrow URL has 2 user IDs
        self.assertEqual(encode_user_ids([1, 2]), "1,2")

        # Narrow URL to ones own direct message conversation
        self.assertEqual(encode_user_ids([1]), "1")

        self.assertEqual(encode_user_ids([1, 2, 3], with_operator=True), "dm/1,2,3-group")
        with self.assertRaises(AssertionError):
            encode_user_ids([])

    def test_user_ids_to_slug(self) -> None:
        def assert_name_hint(full_name: str, expected_slug: str) -> None:
            self.assertEqual(user_ids_to_slug([9], {9: full_name}), expected_slug)

        assert_name_hint("King Hamlet", "9-King-Hamlet")
        assert_name_hint("ZOE", "9-ZOE")
        assert_name_hint("  User Name  ", "9--User-Name-")
        assert_name_hint("User  Name", "9-User-Name")
        assert_name_hint("User/Name", "9-User-Name")
        assert_name_hint("User%Name", "9-User-Name")
        assert_name_hint("User<Name>", "9-User-Name-")
        assert_name_hint('User"Name`', "9-User-Name-")
        assert_name_hint('User/ % < > ` " Name', "9-User-Name")
        assert_name_hint("User--Name", "9-User--Name")
        assert_name_hint("User%%Name", "9-User-Name")
        assert_name_hint("User_Name", "9-User_Name")
        assert_name_hint("User\u200bName", "9-User-Name")
        # A permanently unassigned code point, which `re2`'s \p{C} doesn't match.
        assert_name_hint("User\ufdd0Name", "9-User-Name")
        assert_name_hint("Cordelia, Lear's daughter", "9-Cordelia.2C-Lear.27s-daughter")

        self.assertEqual(user_ids_to_slug([9, 10], {9: "King Hamlet"}), "9,10-group")
        self.assertEqual(user_ids_to_slug([404], {}), "404")

    def test_search_terms_to_hash(self) -> None:
        channel_names = {9: "Verona", 10: "design team"}
        user_full_names = {12: "King Hamlet", 35: "Iago", 8: "Bob :) (he/him)", 7: "Zoë"}

        def assert_url(terms: list[NarrowTerm], expected_url: str) -> None:
            url = search_terms_to_hash(
                terms, channel_names=channel_names, user_full_names=user_full_names
            )
            self.assertEqual(url, expected_url)

        assert_url([], "#narrow")
        assert_url(
            [
                NarrowTerm(operator="channel", operand=10, negated=False),
                NarrowTerm(operator="topic", operand="desktop / web (beta)", negated=False),
                NarrowTerm(operator="near", operand=555, negated=False),
            ],
            "#narrow/channel/10-design-team/topic/desktop.20.2F.20web.20.28beta.29/near/555",
        )
        assert_url(
            [
                NarrowTerm(operator="channel", operand=9, negated=False),
                NarrowTerm(operator="topic", operand="", negated=False),
                NarrowTerm(operator="with", operand=12, negated=False),
            ],
            "#narrow/channel/9-Verona/topic//with/12",
        )
        assert_url(
            [
                NarrowTerm(operator="dm", operand=[12], negated=False),
                NarrowTerm(operator="near", operand=19, negated=False),
            ],
            "#narrow/dm/12-King-Hamlet/near/19",
        )
        assert_url(
            [NarrowTerm(operator="dm", operand=[15, 12, 13], negated=False)],
            "#narrow/dm/15,12,13-group",
        )
        assert_url(
            [NarrowTerm(operator="dm-including", operand=[35], negated=False)],
            "#narrow/dm-including/35-Iago",
        )
        assert_url(
            [
                NarrowTerm(operator="sender", operand=12, negated=False),
                NarrowTerm(operator="mentions", operand=35, negated=True),
                NarrowTerm(operator="has", operand="image", negated=False),
                NarrowTerm(operator="search", operand='"hello world"', negated=False),
            ],
            "#narrow/sender/12-King-Hamlet/-mentions/35-Iago/has/image/search/.22hello.20world.22",
        )

        # Name hints are encoded, so that they don't break Markdown links.
        assert_url(
            [
                NarrowTerm(operator="sender", operand=8, negated=False),
                NarrowTerm(operator="dm", operand=[7], negated=False),
            ],
            "#narrow/sender/8-Bob-.3A.29-.28he-him.29/dm/7-Zo.C3.AB",
        )
        assert_url([NarrowTerm(operator="dm", operand=[], negated=False)], "#narrow/dm/")
        assert_url(
            [
                NarrowTerm(operator="sender", operand="me", negated=False),
                NarrowTerm(operator="mentions", operand="me", negated=True),
                NarrowTerm(operator="dm-including", operand="me", negated=False),
            ],
            "#narrow/sender/me/-mentions/me/dm-including/me",
        )

        terms = [
            NarrowTerm(operator="channel", operand=99, negated=False),
            NarrowTerm(operator="sender", operand=404, negated=False),
        ]
        assert_url(terms, "#narrow/channel/99/sender/404")
        self.assertEqual(parse_narrow_url("#narrow/channel/99/sender/404"), terms)

    def test_direct_message_group_narrow_url(self) -> None:
        hamlet = self.example_user("hamlet")

        def assert_narrow_url(user_full_names: dict[int, str], expected_slug: str) -> None:
            display_recipient = [
                UserDisplayRecipient(
                    email="", full_name=full_name, id=user_id, is_mirror_dummy=False
                )
                for user_id, full_name in user_full_names.items()
            ]
            self.assertEqual(
                direct_message_group_narrow_url(user=hamlet, display_recipient=display_recipient),
                f"{hamlet.realm.url}/#narrow/dm/{expected_slug}",
            )

        assert_narrow_url({hamlet.id: "King Hamlet"}, f"{hamlet.id}-King-Hamlet")
        assert_narrow_url({hamlet.id: "King Hamlet", 404: "Iago"}, "404-Iago")
        # Like in the web app, the other users' IDs are sorted.
        assert_narrow_url({hamlet.id: "King Hamlet", 405: "Iago", 404: "Othello"}, "404,405-group")

    def test_stream_message_url(self) -> None:
        realm = get_realm("zulip")
        topic = "test topic"
        channel = get_stream("Verona", realm)
        channel_message_id = self.send_stream_message(
            sender=self.example_user("hamlet"), stream_name=channel.name, topic_name=topic
        )
        channel_message = Message.objects.get(id=channel_message_id, realm=realm)
        message_dict = dict(
            id=channel_message_id,
            stream_id=channel.id,
            display_recipient=channel_message.recipient.label(),
            topic=topic,
        )
        channel_message_url = stream_message_url(
            realm,
            message_dict,
        )
        expected_channel_message_url = f"{realm.url}/#narrow/{encode_channel(channel.id, channel.name, True)}/topic/{encode_hash_component(topic)}/near/{channel_message_id}"
        self.assertEqual(channel_message_url, expected_channel_message_url)

        relative_channel_message_url = stream_message_url(None, message_dict)
        expected_relative_channel_message_url = f"#narrow/{encode_channel(channel.id, channel.name, True)}/topic/{encode_hash_component(topic)}/near/{channel_message_id}"
        self.assertEqual(relative_channel_message_url, expected_relative_channel_message_url)

    def test_message_link_url_without_a_realm(self) -> None:
        realm = get_realm("zulip")
        channel_message = dict(
            type="stream",
            id=555,
            stream_id=9,
            display_recipient="Verona",
            topic="test topic",
        )
        direct_message = dict(
            type="personal",
            id=556,
            display_recipient=[dict(id=77), dict(id=80)],
        )

        self.assertEqual(
            message_link_url(realm, channel_message),
            f"{realm.url}/#narrow/channel/9-Verona/topic/test.20topic/near/555",
        )
        self.assertEqual(
            message_link_url(None, channel_message),
            "#narrow/channel/9-Verona/topic/test.20topic/near/555",
        )

        self.assertEqual(
            message_link_url(realm, direct_message),
            f"{realm.url}/#narrow/dm/77,80/near/556",
        )
        self.assertEqual(
            message_link_url(None, direct_message),
            "#narrow/dm/77,80/near/556",
        )
