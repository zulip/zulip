from zerver.actions.realm_playgrounds import check_add_realm_playground
from zerver.actions.realm_settings import do_set_realm_property
from zerver.actions.streams import do_change_default_code_block_language
from zerver.lib.test_classes import ZulipTestCase
from zerver.models import Message, RealmPlayground, UserProfile
from zerver.models.realms import get_realm
from zerver.models.streams import get_stream


class RealmPlaygroundTests(ZulipTestCase):
    def test_create_one_playground_entry(self) -> None:
        iago = self.example_user("iago")

        payload = {
            "name": "Python playground",
            "pygments_language": "Python",
            "url_template": "https://python.example.com{code}",
        }
        # Now send a POST request to the API endpoint.
        resp = self.api_post(iago, "/api/v1/realm/playgrounds", payload)
        self.assert_json_success(resp)

        # Check if the actual object exists
        realm = get_realm("zulip")
        self.assertTrue(
            RealmPlayground.objects.filter(realm=realm, name="Python playground").exists()
        )

    def test_create_multiple_playgrounds_for_same_language(self) -> None:
        iago = self.example_user("iago")

        data = [
            {
                "name": "Python playground 1",
                "pygments_language": "Python",
                "url_template": "https://python.example.com{code}",
            },
            {
                "name": "Python playground 2",
                "pygments_language": "Python",
                "url_template": "https://python2.example.com{code}",
            },
        ]
        for payload in data:
            resp = self.api_post(iago, "/api/v1/realm/playgrounds", payload)
            self.assert_json_success(resp)

        realm = get_realm("zulip")
        self.assertTrue(
            RealmPlayground.objects.filter(realm=realm, name="Python playground 1").exists()
        )
        self.assertTrue(
            RealmPlayground.objects.filter(realm=realm, name="Python playground 2").exists()
        )

    def test_invalid_params(self) -> None:
        iago = self.example_user("iago")

        payload = {
            "name": "Invalid characters in pygments language",
            "pygments_language": "a$b$c",
            "url_template": "https://template.com{code}",
        }
        resp = self.api_post(iago, "/api/v1/realm/playgrounds", payload)
        self.assert_json_error(
            resp,
            "Invalid character in language: $",
        )

        payload = {
            "name": "Template with an unexpected variable",
            "pygments_language": "Python",
            "url_template": "https://template.com{?test,code}",
        }
        resp = self.api_post(iago, "/api/v1/realm/playgrounds", payload)
        self.assert_json_error(
            resp, '"code" should be the only variable present in the URL template'
        )

        payload = {
            "name": "Invalid URL template",
            "pygments_language": "Python",
            "url_template": "https://template.com?test={test",
        }
        resp = self.api_post(iago, "/api/v1/realm/playgrounds", payload)
        self.assert_json_error(resp, "Invalid URL template.")

        payload = {
            "name": "Template without the required variable",
            "pygments_language": "Python",
            "url_template": "https://template.com{?test}",
        }
        resp = self.api_post(iago, "/api/v1/realm/playgrounds", payload)
        self.assert_json_error(resp, 'Missing the required variable "code" in the URL template')

    def test_add_realm_playground_validation(self) -> None:
        iago = self.example_user("iago")

        # Test to check that spaces are rejected
        payload = {
            "name": "Bad Name",
            "pygments_language": "rust lang",
            "url_template": "https://example.com",
        }
        result = self.api_post(iago, "/api/v1/realm/playgrounds", payload)
        self.assert_json_error(
            result,
            "Invalid character in language:  ",
        )

        # Test to check that restricted keywords are rejected
        payload = {
            "name": "Bad Keyword",
            "pygments_language": "math",
            "url_template": "https://example.com",
        }
        result = self.api_post(iago, "/api/v1/realm/playgrounds", payload)
        self.assert_json_error(result, "Language 'math' is not allowed.")

    def test_create_already_existing_playground(self) -> None:
        iago = self.example_user("iago")

        payload = {
            "name": "Python playground",
            "pygments_language": "Python",
            "url_template": "https://python.example.com{code}",
        }
        resp = self.api_post(iago, "/api/v1/realm/playgrounds", payload)
        self.assert_json_success(resp)

        resp = self.api_post(iago, "/api/v1/realm/playgrounds", payload)
        self.assert_json_error(
            resp, "Realm playground with this Realm, Pygments language and Name already exists."
        )

    def test_not_realm_admin(self) -> None:
        hamlet = self.example_user("hamlet")

        resp = self.api_post(hamlet, "/api/v1/realm/playgrounds")
        self.assert_json_error(resp, "Must be an organization administrator")

        resp = self.api_delete(hamlet, "/api/v1/realm/playgrounds/1")
        self.assert_json_error(resp, "Must be an organization administrator")

    def create_playground(self, user: UserProfile, name: str, language: str) -> int:
        return check_add_realm_playground(
            user.realm,
            acting_user=user,
            name=name,
            pygments_language=language,
            url_template="https://example.com/run?code={code}",
        )

    def test_delete_realm_playground(self) -> None:
        iago = self.example_user("iago")
        playground_id = self.create_playground(iago, "Python playground", "Python")
        self.assertTrue(RealmPlayground.objects.filter(id=playground_id).exists())

        result = self.api_delete(iago, f"/api/v1/realm/playgrounds/{playground_id + 1}")
        self.assert_json_error(result, "Invalid playground")

        result = self.api_delete(iago, f"/api/v1/realm/playgrounds/{playground_id}")
        self.assert_json_success(result)
        self.assertFalse(RealmPlayground.objects.filter(id=playground_id).exists())

    def test_delete_default_code_block_language_playground(self) -> None:
        iago = self.example_user("iago")
        realm = iago.realm
        first_id = self.create_playground(iago, "Python playground", "Python")
        second_id = self.create_playground(iago, "Another Python playground", "Python")
        stream = get_stream("Denmark", realm)
        do_set_realm_property(realm, "default_code_block_language", "Python", acting_user=iago)
        do_change_default_code_block_language(stream, "Python", acting_user=iago)

        result = self.api_delete(iago, f"/api/v1/realm/playgrounds/{first_id}")
        self.assert_json_success(result)
        realm.refresh_from_db()
        stream.refresh_from_db()
        self.assertEqual(realm.default_code_block_language, "Python")
        self.assertEqual(stream.default_code_block_language, "Python")

        result = self.api_delete(iago, f"/api/v1/realm/playgrounds/{second_id}")
        self.assert_json_success(result)
        realm.refresh_from_db()
        stream.refresh_from_db()
        self.assertEqual(realm.default_code_block_language, "python")
        self.assertEqual(stream.default_code_block_language, "python")

    def test_delete_playground_switches_to_pygments_language(self) -> None:
        iago = self.example_user("iago")
        realm = iago.realm
        stream = get_stream("Denmark", realm)
        for language, pygments_alias in [
            ("Rust", "rust"),
            ("EmacsLisp", "emacs-lisp"),
            ("PY", "py"),
        ]:
            playground_id = self.create_playground(iago, "Playground", language)
            do_set_realm_property(realm, "default_code_block_language", language, acting_user=iago)
            do_change_default_code_block_language(stream, language, acting_user=iago)

            result = self.api_delete(iago, f"/api/v1/realm/playgrounds/{playground_id}")
            self.assert_json_success(result)
            realm.refresh_from_db()
            stream.refresh_from_db()
            self.assertEqual(realm.default_code_block_language, pygments_alias)
            self.assertEqual(stream.default_code_block_language, pygments_alias)

    def test_delete_playground_resets_matching_channel_defaults(self) -> None:
        iago = self.example_user("iago")
        realm = iago.realm
        playground_id = self.create_playground(iago, "Team DSL", "teamdsl")
        do_set_realm_property(realm, "default_code_block_language", "python", acting_user=iago)
        denmark = get_stream("Denmark", realm)
        core_team = get_stream("core team", realm)
        verona = get_stream("Verona", realm)
        cordelia = self.lear_user("cordelia")
        shakespeare = self.make_stream("Shakespeare", realm=cordelia.realm)
        do_change_default_code_block_language(denmark, "teamdsl", acting_user=iago)
        do_change_default_code_block_language(core_team, "teamdsl", acting_user=iago)
        do_change_default_code_block_language(verona, "rust", acting_user=iago)
        do_change_default_code_block_language(shakespeare, "teamdsl", acting_user=cordelia)

        result = self.api_delete(iago, f"/api/v1/realm/playgrounds/{playground_id}")
        self.assert_json_success(result)
        for stream in [denmark, core_team, verona, shakespeare]:
            stream.refresh_from_db()
        self.assertEqual(denmark.default_code_block_language, "")
        self.assertEqual(core_team.default_code_block_language, "")
        self.assertEqual(verona.default_code_block_language, "rust")
        self.assertEqual(shakespeare.default_code_block_language, "teamdsl")

        message_id = self.send_stream_message(iago, denmark.name, "```\nprint(42)\n```")
        message = Message.objects.get(id=message_id)
        assert message.rendered_content is not None
        self.assertIn('data-code-language="Python"', message.rendered_content)

    def test_delete_playground_preserves_pygments_alias(self) -> None:
        iago = self.example_user("iago")
        realm = iago.realm
        playground_id = self.create_playground(iago, "Python playground", "py")
        stream = get_stream("Denmark", realm)
        do_set_realm_property(realm, "default_code_block_language", "py", acting_user=iago)
        do_change_default_code_block_language(stream, "py", acting_user=iago)

        result = self.api_delete(iago, f"/api/v1/realm/playgrounds/{playground_id}")
        self.assert_json_success(result)
        realm.refresh_from_db()
        stream.refresh_from_db()
        self.assertEqual(realm.default_code_block_language, "py")
        self.assertEqual(stream.default_code_block_language, "py")
