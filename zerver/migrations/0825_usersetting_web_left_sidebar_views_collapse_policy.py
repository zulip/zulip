from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("zerver", "0824_stream_default_code_block_language"),
    ]

    operations = [
        migrations.AddField(
            model_name="realmuserdefault",
            name="web_left_sidebar_views_collapse_policy",
            field=models.PositiveSmallIntegerField(db_default=1, default=1),
        ),
        migrations.AddField(
            model_name="userprofile",
            name="web_left_sidebar_views_collapse_policy",
            field=models.PositiveSmallIntegerField(db_default=1, default=1),
        ),
    ]
