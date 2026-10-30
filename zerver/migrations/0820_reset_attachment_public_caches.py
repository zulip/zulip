from django.db import migrations
from django.db.backends.base.schema import BaseDatabaseSchemaEditor
from django.db.migrations.state import StateApps
from django.db.models import Max, Q

BATCH_SIZE = 10000


def reset_attachment_public_caches(
    apps: StateApps, schema_editor: BaseDatabaseSchemaEditor
) -> None:
    """Unsets the is_realm_public and is_web_public caches on attachments
    where they are set, so that they are recomputed on next access.

    Before the accompanying fixes, editing a file link out of a message,
    deleting or archiving a message, restoring messages from the archive,
    claiming an attachment concurrently with a cache reset, or importing
    a realm could leave these caches set even though no remaining message
    made the attachment public.
    """
    Attachment = apps.get_model("zerver", "Attachment")

    max_id = Attachment.objects.aggregate(Max("id"))["id__max"]
    if max_id is None:
        return

    lower_bound = 0
    while lower_bound < max_id:
        print(f"Processed {lower_bound}/{max_id} attachments.")
        Attachment.objects.filter(
            Q(is_realm_public=True) | Q(is_web_public=True),
            id__gt=lower_bound,
            id__lte=lower_bound + BATCH_SIZE,
        ).update(is_realm_public=None, is_web_public=None)
        lower_bound += BATCH_SIZE


class Migration(migrations.Migration):
    atomic = False

    dependencies = [
        # Because this will be backported to 12.x and 13.x, we only depend
        # on the last migration in 12.x
        ("zerver", "0814_backfill_userprofile_is_deleted"),
    ]

    operations = [
        migrations.RunPython(
            reset_attachment_public_caches,
            reverse_code=migrations.RunPython.noop,
            elidable=True,
        ),
    ]
