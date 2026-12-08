"""posts.public_declined_at

docs/mod-queue/: a moderator can decline public release of a pending post.
The post leaves the approval queue and stays off feeds; the timestamp marks
the decision (NULL = no decline in force).

Revision ID: d3a8e5b17c40
Revises: c2f9d4a61b38
Create Date: 2026-12-08 12:00:00.000000

"""

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision = "d3a8e5b17c40"
down_revision = "c2f9d4a61b38"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "posts",
        sa.Column("public_declined_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("posts", "public_declined_at")
