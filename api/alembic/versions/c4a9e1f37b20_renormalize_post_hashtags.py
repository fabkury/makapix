"""Re-normalize stored post hashtags under the foolproof-input rules.

Hand-written data migration (docs/hashtag-input/README.md). Before this
effort only commas separated hashtags, so the database holds two kinds of
malformed tags:

  * several hashtags typed without commas and stored as one
    ("n64 #zelda #zora")  -> split at every separator: n64, zelda, zora
  * deliberate multi-word tags ("video game")  -> joined: videogame

Tags are also lowercased and de-duplicated; posts.mod_hashtags gets the same
treatment and stays a subset of posts.hashtags. Only posts holding a tag with
whitespace, "#" or a comma are touched. No schema change.

Revision ID: c4a9e1f37b20
Revises: b7e2d4f6a8c1
Create Date: 2026-11-30
"""

import re

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision = "c4a9e1f37b20"
down_revision = "b7e2d4f6a8c1"
branch_labels = None
depends_on = None

# Frozen copy of app.utils.hashtags._SEPARATORS (migrations don't import app code).
_SEPARATORS = re.compile(r"[\s#＃,，、]+")
_HASH = re.compile(r"[#＃]")


def _fix(tags: list[str] | None) -> list[str]:
    out: list[str] = []
    for raw in tags or []:
        if _HASH.search(raw):
            parts = _SEPARATORS.split(raw)  # several hashtags in one string
        else:
            parts = [_SEPARATORS.sub("", raw)]  # one multi-word hashtag
        for tag in parts:
            tag = tag.lower()
            if tag and tag not in out:
                out.append(tag)
    return out


def upgrade() -> None:
    conn = op.get_bind()
    rows = conn.execute(sa.text("""
            SELECT id, hashtags, mod_hashtags
            FROM posts
            WHERE EXISTS (
                SELECT 1
                FROM unnest(coalesce(hashtags, '{}') || coalesce(mod_hashtags, '{}')) AS t
                WHERE t ~ '[\\s#＃,，、]'
            )
            FOR UPDATE
            """)).fetchall()
    update = sa.text(
        "UPDATE posts SET hashtags = :hashtags, mod_hashtags = :mod WHERE id = :id"
    ).bindparams(
        sa.bindparam("hashtags", type_=postgresql.ARRAY(sa.String())),
        sa.bindparam("mod", type_=postgresql.ARRAY(sa.String())),
    )
    for post_id, hashtags, mod_hashtags in rows:
        mod = _fix(mod_hashtags)
        tags = _fix(hashtags)
        tags += [t for t in mod if t not in tags]
        conn.execute(update, {"id": post_id, "hashtags": tags, "mod": mod})
    print(f"renormalize_post_hashtags: {len(rows)} posts updated")


def downgrade() -> None:
    # The original strings cannot be reconstructed; the new form is valid
    # under the old rules too.
    pass
