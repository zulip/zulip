# These are tests for Zulip's database migrations.  System documented at:
#   https://zulip.readthedocs.io/en/latest/subsystems/schema-migrations.html
#
# You can also read
#   https://www.caktusgroup.com/blog/2016/02/02/writing-unit-tests-django-migrations/
# to get a tutorial on the framework that inspired this feature.
from unittest.mock import patch

from django.db.migrations.state import StateApps
from typing_extensions import override

from zerver.lib.test_classes import MigrationsTestCase

# Important note: These tests are very expensive, and details of
# Django's database transaction model mean it does not super work to
# have a lot of migrations tested in this file at once; so we usually
# delete the old migration tests when adding a new one, so this file
# always has a single migration test in it as an example.
#
# The error you get with multiple similar tests doing migrations on
# the same table is this (table name may vary):
#
#   django.db.utils.OperationalError: cannot ALTER TABLE
#   "zerver_subscription" because it has pending trigger events


class DisableChannelAndFollowedTopicEmails(MigrationsTestCase):
    migrate_from = "0824_stream_default_code_block_language"
    migrate_to = "0825_disable_channel_and_followed_topic_emails"

    @override
    def setUp(self) -> None:
        with patch("builtins.print") as _:
            super().setUp()

    @override
    def setUpBeforeMigration(self, apps: StateApps) -> None:
        Realm = apps.get_model("zerver", "Realm")
        Stream = apps.get_model("zerver", "Stream")
        Subscription = apps.get_model("zerver", "Subscription")
        UserProfile = apps.get_model("zerver", "UserProfile")
        realm = Realm.objects.get(string_id="zulip")
        denmark = Stream.objects.get(realm=realm, name="Denmark")
        verona = Stream.objects.get(realm=realm, name="Verona")

        # Hamlet turned off email notifications for direct messages and
        # mentions, but has channel emails on, overall and for Denmark.
        hamlet = UserProfile.objects.get(realm=realm, delivery_email="hamlet@zulip.com")
        UserProfile.objects.filter(id=hamlet.id).update(
            enable_offline_email_notifications=False, enable_stream_email_notifications=True
        )
        self.assertEqual(
            Subscription.objects.filter(
                user_profile=hamlet, recipient_id=denmark.recipient_id
            ).update(email_notifications=True),
            1,
        )
        self.hamlet_id = hamlet.id
        self.denmark_recipient_id = denmark.recipient_id
        self.verona_recipient_id = verona.recipient_id

        # Cordelia has email notifications for direct messages and
        # mentions on, so the migration must leave her settings alone.
        cordelia = UserProfile.objects.get(realm=realm, delivery_email="cordelia@zulip.com")
        UserProfile.objects.filter(id=cordelia.id).update(enable_stream_email_notifications=True)
        self.assertEqual(
            Subscription.objects.filter(
                user_profile=cordelia, recipient_id=verona.recipient_id
            ).update(email_notifications=True),
            1,
        )
        self.cordelia_id = cordelia.id

    def test_channel_and_followed_topic_emails_disabled(self) -> None:
        Subscription = self.apps.get_model("zerver", "Subscription")
        UserProfile = self.apps.get_model("zerver", "UserProfile")

        hamlet = UserProfile.objects.get(id=self.hamlet_id)
        self.assertFalse(hamlet.enable_offline_email_notifications)
        self.assertFalse(hamlet.enable_stream_email_notifications)
        self.assertFalse(hamlet.enable_followed_topic_email_notifications)
        hamlet_subscriptions = Subscription.objects.filter(user_profile_id=self.hamlet_id)
        self.assertFalse(
            hamlet_subscriptions.get(recipient_id=self.denmark_recipient_id).email_notifications
        )
        self.assertIsNone(
            hamlet_subscriptions.get(recipient_id=self.verona_recipient_id).email_notifications
        )

        cordelia = UserProfile.objects.get(id=self.cordelia_id)
        self.assertTrue(cordelia.enable_offline_email_notifications)
        self.assertTrue(cordelia.enable_stream_email_notifications)
        self.assertTrue(cordelia.enable_followed_topic_email_notifications)
        self.assertTrue(
            Subscription.objects.get(
                user_profile_id=self.cordelia_id, recipient_id=self.verona_recipient_id
            ).email_notifications
        )
