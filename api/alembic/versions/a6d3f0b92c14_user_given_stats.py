"""user_given_stats: what a member gave to other artists

One row per member who ever gave an Artwork View or an Impression
(docs/given-stats/). The shown counters start at zero (S3): members with raw
view events the rollup has not consumed yet get a negative settled baseline
equal to those events, so when their days roll up the baseline cancels them
and nothing from before this migration is ever counted.

Revision ID: a6d3f0b92c14
Revises: f3c8a2d51e07
Create Date: 2026-12-02 18:00:00.000000

"""

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision = "a6d3f0b92c14"
down_revision = "f3c8a2d51e07"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_given_stats",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("views_given", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column(
            "impressions_given", sa.BigInteger(), nullable=False, server_default="0"
        ),
        sa.Column("views_settled", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column(
            "impressions_settled", sa.BigInteger(), nullable=False, server_default="0"
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id"),
    )

    # Zero-start baseline. "Not consumed yet" = UTC days after the view-events
    # watermark (all raw rows when there is no watermark: the rollup then
    # self-seeds below the oldest one). Same counting rules as the nightly
    # reconcile in services/given_stats.py.
    op.execute("""
        INSERT INTO user_given_stats
            (user_id, views_given, impressions_given,
             views_settled, impressions_settled)
        SELECT e.viewer_user_id, 0, 0,
               -COUNT(DISTINCT (e.post_id,
                                (e.created_at AT TIME ZONE 'UTC')::date))
                   FILTER (WHERE e.view_type IN ('view', 'intentional')),
               -COUNT(*) FILTER (WHERE e.view_type = 'impression')
        FROM view_events e
        WHERE e.viewer_user_id IS NOT NULL
          AND (e.created_at AT TIME ZONE 'UTC')::date > COALESCE(
                (SELECT value_date FROM rollup_watermarks
                 WHERE name = 'view_events'),
                DATE '0001-01-01')
        GROUP BY e.viewer_user_id
        """)


def downgrade() -> None:
    op.drop_table("user_given_stats")
