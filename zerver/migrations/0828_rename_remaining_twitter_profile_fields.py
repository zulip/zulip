import orjson
from django.db import migrations
from django.db.backends.base.schema import BaseDatabaseSchemaEditor
from django.db.migrations.state import StateApps
from django.db.models import Value
from django.db.models.functions import Replace


def update_twitter_to_x(apps: StateApps, schema_editor: BaseDatabaseSchemaEditor) -> None:
    CustomProfileField = apps.get_model("zerver", "CustomProfileField")
    EXTERNAL_ACCOUNT = 7

    old_value = orjson.dumps({"subtype": "twitter"}).decode()
    new_value = orjson.dumps({"subtype": "x"}).decode()

    # Previous migrations (0769, 0795) matched by the English name
    # column, but the name is stored under the admin's active locale,
    # so rows created in non-English realms kept subtype="twitter".
    # Match those remaining rows by subtype directly, and swap "Twitter"
    # to "X" within the stored name so the label stays in its original
    # language. The pt_PT translation was "X ou Twitter"; collapse
    # that phrase first so the generic Replace doesn't turn it into
    # "X ou X".
    CustomProfileField.objects.filter(field_type=EXTERNAL_ACCOUNT, field_data=old_value).update(
        name=Replace(
            Replace("name", Value("X ou Twitter"), Value("X")),
            Value("Twitter"),
            Value("X"),
        ),
        field_data=new_value,
        hint="",
    )


class Migration(migrations.Migration):
    dependencies = [
        ("zerver", "0827_alter_realm_can_create_calls_group"),
    ]

    operations = [
        migrations.RunPython(
            update_twitter_to_x,
            reverse_code=migrations.RunPython.noop,
            elidable=True,
        ),
    ]
