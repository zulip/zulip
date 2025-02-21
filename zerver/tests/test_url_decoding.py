import orjson

from zerver.lib.narrow_helpers import NarrowTerm
from zerver.lib.test_classes import ZulipTestCase
from zerver.lib.url_decoding import Filter, is_same_server_message_link, parse_narrow_url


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
                parsed_terms = parse_narrow_url(test_case["near_link"])
                expected_output = test_case.get("expected_output")

                if expected_output is None:
                    self.assertEqual(parsed_terms, expected_output)
                else:
                    assert parsed_terms is not None
                    expected_narrow_terms: list[NarrowTerm] = [
                        NarrowTerm(**term) for term in expected_output
                    ]
                    self.assertListEqual(parsed_terms, expected_narrow_terms)


class NarrowTermFilterTest(ZulipTestCase):
    def test_canonicalize_term(self) -> None:
        tests = orjson.loads(self.fixture_data("narrow_term_fixture.json"))
        for test_name, test_cases in tests.items():
            for test_case in test_cases:
                term = NarrowTerm(**test_case["term"])
                with self.subTest(name=test_name, term=term):
                    # Terms that canonicalizing doesn't change omit `canonical_term`.
                    expected_canonical_term = NarrowTerm(
                        **test_case.get("canonical_term", test_case["term"])
                    )
                    canonical_term = Filter.canonicalize_term(term)
                    self.assertEqual(canonical_term, expected_canonical_term)

    def test_canonicalize_term_copies_list_operand(self) -> None:
        user_ids = [1, 2]
        canonical_term = Filter.canonicalize_term(
            NarrowTerm(operator="dm", operand=user_ids, negated=False)
        )
        assert isinstance(canonical_term.operand, list)
        canonical_term.operand.append(3)
        self.assertEqual(user_ids, [1, 2])

    def test_fix_redundant_is_private(self) -> None:
        dm_term = NarrowTerm(negated=False, operator="dm", operand=[1])
        near_term = NarrowTerm(negated=False, operator="near", operand=2)
        negated_is_dm_term = NarrowTerm(negated=True, operator="is", operand="dm")
        narrow_filter = Filter(
            [
                NarrowTerm(negated=False, operator="is", operand="private"),
                dm_term,
                near_term,
                negated_is_dm_term,
            ]
        )
        self.assertEqual(narrow_filter.terms(), [dm_term, near_term, negated_is_dm_term])

        # A negated `dm` term doesn't make `is:dm` redundant.
        negated_dm_term = NarrowTerm(negated=True, operator="dm", operand=[1])
        is_dm_term = NarrowTerm(negated=False, operator="is", operand="dm")
        narrow_filter = Filter([negated_dm_term, is_dm_term])
        self.assertEqual(narrow_filter.terms(), [negated_dm_term, is_dm_term])

    def test_filter_from_narrow_url(self) -> None:
        tests = orjson.loads(self.fixture_data("narrow_url_to_filter_terms.json"))
        for test_case in tests:
            with self.subTest(name=test_case["name"]):
                terms = parse_narrow_url(test_case["url"])
                assert terms is not None
                narrow_filter = Filter(terms)
                expected_terms = [NarrowTerm(**term) for term in test_case["expected_terms"]]
                self.assertEqual(narrow_filter.terms(), expected_terms)
