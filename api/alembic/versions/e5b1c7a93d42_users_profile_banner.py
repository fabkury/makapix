"""users: profile banner

Revision ID: e5b1c7a93d42
Revises: c4a9e1f37b20
Create Date: 2026-11-30

Profile banner (docs/profile-banner/): a live reference to an artwork post
plus the vertical focus of its cover crop. SET NULL on post hard-deletion.
"""

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision = "e5b1c7a93d42"
down_revision = "c4a9e1f37b20"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("banner_post_id", sa.Integer(), nullable=True))
    op.add_column(
        "users",
        sa.Column(
            "banner_position", sa.SmallInteger(), nullable=False, server_default="50"
        ),
    )
    op.create_index(
        op.f("ix_users_banner_post_id"), "users", ["banner_post_id"], unique=False
    )
    op.create_foreign_key(
        "fk_users_banner_post_id_posts",
        "users",
        "posts",
        ["banner_post_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint("fk_users_banner_post_id_posts", "users", type_="foreignkey")
    op.drop_index(op.f("ix_users_banner_post_id"), table_name="users")
    op.drop_column("users", "banner_position")
    op.drop_column("users", "banner_post_id")
