from django.conf import settings
from django.db import migrations, models

from zerver.lib.migrate import add_index


class Migration(migrations.Migration):
    atomic = not settings.MIGRATIONS_ADD_REMOVE_INDEXES_CONCURRENTLY

    dependencies = [
        ("zerver", "0822_merge"),
    ]

    operations = [
        add_index(
            model_name="reaction",
            index=models.Index(
                fields=["emoji_code", "message"], name="zerver_reaction_emoji_code_message_id"
            ),
        ),
    ]
