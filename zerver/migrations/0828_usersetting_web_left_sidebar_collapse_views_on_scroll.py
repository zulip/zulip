from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("zerver", "0827_alter_realm_can_create_calls_group"),
    ]

    operations = [
        migrations.AddField(
            model_name="realmuserdefault",
            name="web_left_sidebar_collapse_views_on_scroll",
            field=models.BooleanField(db_default=True, default=True),
        ),
        migrations.AddField(
            model_name="userprofile",
            name="web_left_sidebar_collapse_views_on_scroll",
            field=models.BooleanField(db_default=True, default=True),
        ),
    ]
