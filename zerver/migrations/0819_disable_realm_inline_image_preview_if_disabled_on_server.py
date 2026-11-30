from django.conf import settings
from django.db import migrations
from django.db.backends.base.schema import BaseDatabaseSchemaEditor
from django.db.migrations.state import StateApps


def disable_realm_inline_image_preview(
    apps: StateApps, schema_editor: BaseDatabaseSchemaEditor
) -> None:
    Realm = apps.get_model("zerver", "Realm")

    # The INLINE_IMAGE_PREVIEW setting is no longer defined in
    # default_settings, but servers that disabled it still have it in
    # /etc/zulip/settings.py.
    if not getattr(settings, "INLINE_IMAGE_PREVIEW", True):
        Realm.objects.update(inline_image_preview=False)


class Migration(migrations.Migration):
    dependencies = [
        ("zerver", "0818_usersetting_web_right_click_opens_message_actions_menu"),
    ]

    operations = [
        migrations.RunPython(
            disable_realm_inline_image_preview,
            elidable=True,
            reverse_code=migrations.RunPython.noop,
        ),
    ]
