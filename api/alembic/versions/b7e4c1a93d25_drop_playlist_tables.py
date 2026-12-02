"""drop the playlist tables

Playlists were never finished and were removed (docs/remove-playlists/).
The three tables were empty on both stacks. The upgrade refuses to run if
any playlist data exists, so nothing a member made is ever dropped silently.

Revision ID: b7e4c1a93d25
Revises: a6d3f0b92c14
Create Date: 2026-12-02 21:00:00.000000

"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision = "b7e4c1a93d25"
down_revision = "a6d3f0b92c14"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    counts = {
        "playlists": "SELECT count(*) FROM playlists",
        "playlist_posts": "SELECT count(*) FROM playlist_posts",
        "playlist_items": "SELECT count(*) FROM playlist_items",
        "posts of kind 'playlist'": "SELECT count(*) FROM posts WHERE kind = 'playlist'",
    }
    found = {
        name: n
        for name, sql in counts.items()
        if (n := conn.execute(sa.text(sql)).scalar())
    }
    if found:
        raise RuntimeError(
            f"Playlist data exists ({found}); refusing to drop it. "
            "Decide what to do with these rows, then run the upgrade again."
        )

    op.drop_table("playlist_items")
    op.drop_table("playlist_posts")
    op.drop_table("playlists")


def downgrade() -> None:
    op.create_table(
        "playlist_posts",
        sa.Column(
            "post_id",
            sa.Integer(),
            sa.ForeignKey("posts.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "legacy_playlist_id",
            postgresql.UUID(as_uuid=True),
            unique=True,
            nullable=True,
        ),
    )
    op.create_index(
        "ix_playlist_posts_legacy_playlist_id",
        "playlist_posts",
        ["legacy_playlist_id"],
        unique=True,
    )

    op.create_table(
        "playlist_items",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "playlist_post_id",
            sa.Integer(),
            sa.ForeignKey("posts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "artwork_post_id",
            sa.Integer(),
            sa.ForeignKey("posts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column(
            "dwell_time_ms", sa.Integer(), nullable=False, server_default="30000"
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_playlist_items_playlist_post_id", "playlist_items", ["playlist_post_id"]
    )
    op.create_index(
        "ix_playlist_items_artwork_post_id", "playlist_items", ["artwork_post_id"]
    )
    op.create_index("ix_playlist_items_created_at", "playlist_items", ["created_at"])
    op.create_index(
        "ix_playlist_items_playlist_position",
        "playlist_items",
        ["playlist_post_id", "position"],
    )
    op.create_unique_constraint(
        "uq_playlist_items_playlist_position",
        "playlist_items",
        ["playlist_post_id", "position"],
    )

    op.create_table(
        "playlists",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "owner_id",
            sa.Integer(),
            sa.ForeignKey("users.id"),
            nullable=False,
        ),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column(
            "post_ids",
            postgresql.ARRAY(sa.Integer()),
            nullable=False,
            server_default="{}",
        ),
        sa.Column("visible", sa.Boolean(), nullable=False, server_default="true"),
        sa.Column(
            "hidden_by_user", sa.Boolean(), nullable=False, server_default="false"
        ),
        sa.Column(
            "hidden_by_mod", sa.Boolean(), nullable=False, server_default="false"
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_playlists_id", "playlists", ["id"])
    op.create_index("ix_playlists_owner_id", "playlists", ["owner_id"])
    op.create_index("ix_playlists_visible", "playlists", ["visible"])
    op.create_index("ix_playlists_hidden_by_mod", "playlists", ["hidden_by_mod"])
    op.create_index("ix_playlists_created_at", "playlists", ["created_at"])
