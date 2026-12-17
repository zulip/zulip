import re

import orjson

from zerver.lib.narrow_helpers import NarrowTerm
from zerver.lib.test_classes import ZulipTestCase
from zerver.lib.url_decoding import UNKNOWN_USER_ID, is_same_server_message_link, parse_narrow_url


class URLDecodeTest(ZulipTestCase):
    def test_is_same_server_message_link(self) -> None:
        tests = orjson.loads(self.fixture_data("message_link_test_cases.json"))
        for test in tests:
            self.assertEqual(
                is_same_server_message_link(test["message_link"]), test["expected_output"]
            )


class NarrowURLDecodeTest(ZulipTestCase):
    def test_decode_narrow_url(self) -> None:
        tests = orjson.loads(self.fixture_data("narrow_url_to_narrow_terms.json"))

        for test_case in tests:
            with self.subTest(name=test_case["name"]):
                channel_ids_by_name = {
                    name.lower(): channel_id
                    for name, channel_id in test_case.get("channels", {}).items()
                }
                parsed_terms = parse_narrow_url(test_case["near_link"], channel_ids_by_name)
                expected_output = test_case.get("expected_output")

                if expected_output is None:
                    self.assertEqual(parsed_terms, expected_output)
                else:
                    assert parsed_terms is not None
                    expected_narrow_terms: list[NarrowTerm] = [
                        NarrowTerm(**term) for term in expected_output
                    ]
                    self.assertListEqual(parsed_terms, expected_narrow_terms)

    def test_decode_narrow_url_with_huge_ids(self) -> None:
        # Python's `int` raises an error for strings this long.
        huge_id = "1" * 5000
        self.assertEqual(
            parse_narrow_url(f"http://testserver/#narrow/dm/{huge_id},15-group"),
            [NarrowTerm("dm", [UNKNOWN_USER_ID, 15], negated=False)],
        )
        self.assertIsNone(parse_narrow_url(f"http://testserver/#narrow/channel/{huge_id}-foo"))
        self.assertIsNone(parse_narrow_url(f"http://testserver/#narrow/near/{huge_id}"))

    def test_zulip_urls_documentation_examples(self) -> None:
        tests = orjson.loads(self.fixture_data("narrow_url_to_narrow_terms.json"))
        tested_fragments = {test_case["near_link"].partition("#")[2] for test_case in tests}
        with open("api_docs/zulip-urls.md") as f:
            example_fragments = re.findall(
                r"`https://zulip\.example\.com/#(narrow/[^`]*)`", f.read()
            )
        self.assertGreater(len(example_fragments), 0)
        for fragment in example_fragments:
            self.assertIn(fragment, tested_fragments)
