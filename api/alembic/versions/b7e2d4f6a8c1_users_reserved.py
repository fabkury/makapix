"""users.reserved — accounts kept out of the community

Revision ID: b7e2d4f6a8c1
Revises: a1c4e9d27b63
Create Date: 2026-11-30

Adds users.reserved (boolean, NOT NULL, default false) for reserved accounts
(docs/reserved-accounts/): working logins whose rows app/reserved.py hides
from everyone else. The partial index keeps the "which ids are reserved"
subquery, attached to every ORM SELECT, an index-only lookup.

Schema only: an account is reserved by an operator with
api/scripts/reserve_account.py, never by a migration.

Hand-written (not autogenerate) to avoid dragging along unrelated, pre-existing
model/DB drift — same precedent as revision b3d9a1c40f21.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "b7e2d4f6a8c1"
down_revision = "a1c4e9d27b63"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "reserved", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
    )
    op.create_index(
        "ix_users_reserved", "users", ["id"], postgresql_where=sa.text("reserved")
    )


def downgrade() -> None:
    op.drop_index("ix_users_reserved", table_name="users")
    op.drop_column("users", "reserved")
