"""Create statuses shared by every board

Revision ID: 0010
Revises: 0009
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

BUILT_IN = (("Cần làm", "todo"), ("Đang làm", "doing"), ("Chờ duyệt", "review"), ("Xong", "done"))


def upgrade() -> None:
    statuses = op.create_table(
        "statuses",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("kind", sa.Text(), server_default="custom", nullable=False),
        sa.Column("color", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_statuses")),
    )
    op.create_index("uq_statuses_position", "statuses", ["position"], unique=True)
    op.create_index(
        "uq_statuses_kind",
        "statuses",
        ["kind"],
        unique=True,
        postgresql_where=sa.text("kind <> 'custom'"),
    )
    op.bulk_insert(
        statuses,
        [
            {"name": name, "position": position, "kind": kind}
            for position, (name, kind) in enumerate(BUILT_IN)
        ],
    )
    op.add_column("board_columns", sa.Column("status_id", sa.BigInteger(), nullable=True))
    # Every board so far has the four built-in columns, in this order.
    op.execute(
        "UPDATE board_columns SET status_id = statuses.id"
        " FROM statuses WHERE statuses.position = board_columns.position"
    )
    op.alter_column("board_columns", "status_id", nullable=False)
    op.create_foreign_key(
        op.f("fk_board_columns_status_id_statuses"),
        "board_columns",
        "statuses",
        ["status_id"],
        ["id"],
    )
    op.create_index(
        "uq_board_columns_board_id_status_id",
        "board_columns",
        ["board_id", "status_id"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("uq_board_columns_board_id_status_id", table_name="board_columns")
    op.drop_constraint(
        op.f("fk_board_columns_status_id_statuses"), "board_columns", type_="foreignkey"
    )
    op.drop_column("board_columns", "status_id")
    op.drop_index("uq_statuses_kind", table_name="statuses")
    op.drop_index("uq_statuses_position", table_name="statuses")
    op.drop_table("statuses")
