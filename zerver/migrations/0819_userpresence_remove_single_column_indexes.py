import django.db.models.deletion
import django.utils.timezone
from django.conf import settings
from django.db import migrations, models

from zerver.lib.migrate import remove_field_indexes


class Migration(migrations.Migration):
    atomic = not settings.MIGRATIONS_ADD_REMOVE_INDEXES_CONCURRENTLY

    dependencies = [
        ("zerver", "0818_usersetting_web_right_click_opens_message_actions_menu"),
    ]

    operations = [
        migrations.SeparateDatabaseAndState(
            database_operations=[
                remove_field_indexes(
                    "zerver",
                    "userpresence",
                    ["realm", "last_update_id", "last_connected_time", "last_active_time"],
                ),
            ],
            state_operations=[
                migrations.AlterField(
                    model_name="userpresence",
                    name="realm",
                    field=models.ForeignKey(
                        db_index=False,
                        on_delete=django.db.models.deletion.CASCADE,
                        to="zerver.realm",
                    ),
                ),
                migrations.AlterField(
                    model_name="userpresence",
                    name="last_update_id",
                    field=models.PositiveBigIntegerField(default=0),
                ),
                migrations.AlterField(
                    model_name="userpresence",
                    name="last_connected_time",
                    field=models.DateTimeField(default=django.utils.timezone.now, null=True),
                ),
                migrations.AlterField(
                    model_name="userpresence",
                    name="last_active_time",
                    field=models.DateTimeField(default=django.utils.timezone.now, null=True),
                ),
            ],
        ),
    ]
