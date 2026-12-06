"""push tokens, push preferences, followed_post batch size

docs/live-updates-push/: the app's OS push returns (device tokens and
per-member category switches), and the inbox gains the followed_post type,
whose items carry how many artworks the batch holds.

Revision ID: c2f9d4a61b38
Revises: b7e4c1a93d25
Create Date: 2026-12-04 12:00:00.000000

"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision = "c2f9d4a61b38"
down_revision = "b7e4c1a93d25"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "push_tokens",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("token", sa.String(length=512), nullable=False),
        sa.Column("platform", sa.String(length=10), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "last_seen_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.UniqueConstraint("token", name="uq_push_tokens_token"),
    )
    op.create_index("ix_push_tokens_user_id", "push_tokens", ["user_id"])
    op.create_index("ix_push_tokens_last_seen_at", "push_tokens", ["last_seen_at"])
    op.add_column(
        "users", sa.Column("push_prefs", postgresql.JSONB(), nullable=True)
    )
    op.add_column(
        "social_notifications",
        sa.Column("content_count", sa.Integer(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("social_notifications", "content_count")
    op.drop_column("users", "push_prefs")
    op.drop_index("ix_push_tokens_last_seen_at", table_name="push_tokens")
    op.drop_index("ix_push_tokens_user_id", table_name="push_tokens")
    op.drop_table("push_tokens")
