import django.db.models.deletion
from django.db import connection, migrations, models
from django.db.backends.base.schema import BaseDatabaseSchemaEditor
from django.db.migrations.state import StateApps
from psycopg2.sql import SQL, Identifier

from zerver.lib.partial import partial

TABLE_NAME = "zerver_huddle"


def add_unique_index_and_foreign_key(
    column: str,
    apps: StateApps,
    schema_editor: BaseDatabaseSchemaEditor,
) -> None:
    # first_message and last_message are OneToOneFields, so each needs a
    # unique index and a foreign key to zerver_message. Building either
    # the naive way takes an ACCESS EXCLUSIVE lock on zerver_huddle for
    # the duration, so we build the unique index CONCURRENTLY and add the
    # foreign key NOT VALID before validating it. This is safe because
    # the column was just added and is NULL for every existing row. The
    # steps are individually idempotent so a crashed run can be retried.
    unique_index_name = f"{TABLE_NAME}_{column}_uniq"
    foreign_key_name = f"{TABLE_NAME}_{column}_fk_zerver_message_id"

    with connection.cursor() as cursor:
        constraints = connection.introspection.get_constraints(cursor, TABLE_NAME)

        existing_unique = constraints.get(unique_index_name)
        if existing_unique is None:
            cursor.execute(
                SQL("CREATE UNIQUE INDEX CONCURRENTLY {index} ON {table} ({column})").format(
                    index=Identifier(unique_index_name),
                    table=Identifier(TABLE_NAME),
                    column=Identifier(column),
                )
            )
            # Promote the index to a table constraint, an instant
            # metadata-only operation.
            cursor.execute(
                SQL("ALTER TABLE {table} ADD CONSTRAINT {name} UNIQUE USING INDEX {name}").format(
                    table=Identifier(TABLE_NAME),
                    name=Identifier(unique_index_name),
                )
            )
        elif existing_unique.get("index"):
            # The index was created but a previous run crashed before
            # promoting it to a constraint.
            cursor.execute(
                SQL("ALTER TABLE {table} ADD CONSTRAINT {name} UNIQUE USING INDEX {name}").format(
                    table=Identifier(TABLE_NAME),
                    name=Identifier(unique_index_name),
                )
            )

        if foreign_key_name not in constraints:
            cursor.execute(
                SQL(
                    "ALTER TABLE {table} ADD CONSTRAINT {name} FOREIGN KEY ({column}) "
                    "REFERENCES zerver_message(id) DEFERRABLE INITIALLY DEFERRED NOT VALID"
                ).format(
                    table=Identifier(TABLE_NAME),
                    name=Identifier(foreign_key_name),
                    column=Identifier(column),
                )
            )
        cursor.execute(
            SQL("ALTER TABLE {table} VALIDATE CONSTRAINT {name}").format(
                table=Identifier(TABLE_NAME),
                name=Identifier(foreign_key_name),
            )
        )


def drop_unique_index_and_foreign_key(
    column: str,
    apps: StateApps,
    schema_editor: BaseDatabaseSchemaEditor,
) -> None:
    unique_index_name = f"{TABLE_NAME}_{column}_uniq"
    foreign_key_name = f"{TABLE_NAME}_{column}_fk_zerver_message_id"
    with connection.cursor() as cursor:
        cursor.execute(
            SQL("ALTER TABLE {table} DROP CONSTRAINT IF EXISTS {name}").format(
                table=Identifier(TABLE_NAME),
                name=Identifier(foreign_key_name),
            )
        )
        cursor.execute(
            SQL("ALTER TABLE {table} DROP CONSTRAINT IF EXISTS {name}").format(
                table=Identifier(TABLE_NAME),
                name=Identifier(unique_index_name),
            )
        )


class Migration(migrations.Migration):
    # CREATE INDEX CONCURRENTLY cannot run inside a transaction.
    atomic = False

    dependencies = [
        ("zerver", "0827_alter_realm_can_create_calls_group"),
    ]

    operations = [
        # Add the column with a database-level default so existing rows
        # are populated as a metadata-only operation, then drop the
        # default; new rows get the model's Python-level default.
        migrations.SeparateDatabaseAndState(
            database_operations=[
                migrations.RunSQL(
                    sql=(
                        "ALTER TABLE zerver_huddle "
                        "ADD COLUMN total_messages integer DEFAULT 0 NOT NULL; "
                        "ALTER TABLE zerver_huddle ALTER COLUMN total_messages DROP DEFAULT;"
                    ),
                    reverse_sql="ALTER TABLE zerver_huddle DROP COLUMN total_messages;",
                ),
            ],
            state_operations=[
                migrations.AddField(
                    model_name="directmessagegroup",
                    name="total_messages",
                    field=models.IntegerField(default=0),
                ),
            ],
        ),
        migrations.SeparateDatabaseAndState(
            database_operations=[
                # Add just the column: no foreign key and no index yet,
                # so this is a fast metadata-only operation.
                migrations.AddField(
                    model_name="directmessagegroup",
                    name="first_message",
                    field=models.ForeignKey(
                        db_constraint=False,
                        db_index=False,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="direct_message_group_first",
                        to="zerver.message",
                    ),
                ),
                migrations.RunPython(
                    partial(add_unique_index_and_foreign_key, "first_message_id"),
                    reverse_code=partial(drop_unique_index_and_foreign_key, "first_message_id"),
                ),
            ],
            state_operations=[
                migrations.AddField(
                    model_name="directmessagegroup",
                    name="first_message",
                    field=models.OneToOneField(
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="direct_message_group_first",
                        to="zerver.message",
                    ),
                ),
            ],
        ),
        migrations.SeparateDatabaseAndState(
            database_operations=[
                migrations.AddField(
                    model_name="directmessagegroup",
                    name="last_message",
                    field=models.ForeignKey(
                        db_constraint=False,
                        db_index=False,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="direct_message_group_last",
                        to="zerver.message",
                    ),
                ),
                migrations.RunPython(
                    partial(add_unique_index_and_foreign_key, "last_message_id"),
                    reverse_code=partial(drop_unique_index_and_foreign_key, "last_message_id"),
                ),
            ],
            state_operations=[
                migrations.AddField(
                    model_name="directmessagegroup",
                    name="last_message",
                    field=models.OneToOneField(
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="direct_message_group_last",
                        to="zerver.message",
                    ),
                ),
            ],
        ),
    ]
