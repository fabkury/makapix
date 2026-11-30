"""drop vault_sharding_stats_daily

The legacy 3-level vault layout is retired (docs/vault-resharding/): its
files are deleted and the Moderator Dashboard instrumentation that gated the
retirement is gone, so the table has no reader or writer left. The final
numbers are archived in docs/vault-resharding/PROGRESS.md.

Downgrade recreates the empty table; the rows are not restored.

Revision ID: f3c8a2d51e07
Revises: e5b1c7a93d42
Create Date: 2026-11-30 21:40:00.000000

"""

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision = "f3c8a2d51e07"
down_revision = "e5b1c7a93d42"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_table("vault_sharding_stats_daily")


def downgrade() -> None:
    op.create_table(
        "vault_sharding_stats_daily",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("asset_class", sa.String(length=16), nullable=False),
        sa.Column("shard_level", sa.SmallInteger(), nullable=False),
        sa.Column("post_id", sa.Integer(), nullable=True),
        sa.Column("downloads_human", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("downloads_bot", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("misses", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.ForeignKeyConstraint(["post_id"], ["posts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "date",
            "asset_class",
            "shard_level",
            "post_id",
            name="uq_vault_sharding_stats_daily",
            postgresql_nulls_not_distinct=True,
        ),
    )
    op.create_index(
        "ix_vault_sharding_stats_daily_date",
        "vault_sharding_stats_daily",
        ["date"],
        unique=False,
    )
    op.create_index(
        "ix_vault_sharding_stats_daily_post_id",
        "vault_sharding_stats_daily",
        ["post_id"],
        unique=False,
    )
