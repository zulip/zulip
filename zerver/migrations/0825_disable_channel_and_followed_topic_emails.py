from django.db import migrations
from django.db.backends.base.schema import BaseDatabaseSchemaEditor
from django.db.migrations.state import StateApps
from django.db.models import Q

BATCH_SIZE = 1000


def disable_channel_and_followed_topic_emails(
    apps: StateApps, schema_editor: BaseDatabaseSchemaEditor
) -> None:
    """Turns off email notifications for channels and followed topics
    for users who have email notifications for direct messages and
    mentions turned off, along with any per-channel email notifications
    they turned on.
    """

    Realm = apps.get_model("zerver", "Realm")
    Subscription = apps.get_model("zerver", "Subscription")
    UserProfile = apps.get_model("zerver", "UserProfile")

    for realm_id in Realm.objects.order_by("id").values_list("id", flat=True).iterator():
        user_ids = list(
            UserProfile.objects.filter(
                realm_id=realm_id, enable_offline_email_notifications=False
            ).values_list("id", flat=True)
        )
        if len(user_ids) == 0:
            continue

        num_users_updated = 0
        num_subscriptions_updated = 0
        for batch_start in range(0, len(user_ids), BATCH_SIZE):
            batch_user_ids = user_ids[batch_start : batch_start + BATCH_SIZE]
            num_users_updated += (
                UserProfile.objects.filter(id__in=batch_user_ids)
                .filter(
                    Q(enable_stream_email_notifications=True)
                    | Q(enable_followed_topic_email_notifications=True)
                )
                .update(
                    enable_stream_email_notifications=False,
                    enable_followed_topic_email_notifications=False,
                )
            )
            num_subscriptions_updated += Subscription.objects.filter(
                user_profile_id__in=batch_user_ids, email_notifications=True
            ).update(email_notifications=False)
        if num_users_updated > 0 or num_subscriptions_updated > 0:
            print(
                f"Realm {realm_id}: turned off channel and followed topic emails for"
                f" {num_users_updated} users, and per-channel emails for"
                f" {num_subscriptions_updated} subscriptions."
            )


class Migration(migrations.Migration):
    atomic = False

    dependencies = [
        ("zerver", "0824_stream_default_code_block_language"),
    ]

    operations = [
        migrations.RunPython(
            disable_channel_and_followed_topic_emails,
            reverse_code=migrations.RunPython.noop,
            elidable=True,
        ),
    ]
