from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("zerver", "0824_stream_default_code_block_language"),
    ]

    operations = [
        migrations.AlterField(
            model_name="realmuserdefault",
            name="emojiset",
            field=models.CharField(
                choices=[
                    ("google", "Google"),
                    ("twitter", "Twitter"),
                    ("native", "Native"),
                    ("text", "Plain text"),
                ],
                default="google",
                max_length=20,
            ),
        ),
        migrations.AlterField(
            model_name="userprofile",
            name="emojiset",
            field=models.CharField(
                choices=[
                    ("google", "Google"),
                    ("twitter", "Twitter"),
                    ("native", "Native"),
                    ("text", "Plain text"),
                ],
                default="google",
                max_length=20,
            ),
        ),
    ]
