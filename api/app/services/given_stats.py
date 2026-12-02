"""Given stats: the Artwork Views and Impressions a member gave to other
artists (docs/given-stats/).

`user_given_stats` holds two pairs of integers per member. ``*_given`` is the
number profiles show, bumped at ingestion. ``*_settled`` is the exact total
of the UTC days the nightly rollup has consumed. After settling, the rollup
rewrites ``*_given`` as settled + raw events after the watermark, so a missed
or doubled increment heals within a day (S11) — the per-member twin of the
posts.view_count reconcile in view_metrics.py.

Counting rules mirror the received side: a View counts once per (member,
artwork, UTC day); an Impression is every showing. A member's own artworks
never appear: self-views are not recorded. Reserved accounts' views are not
recorded either, so none of the raw SQL here needs a `users.reserved` test.

Every function takes the caller's Session and leaves the commit to it.
"""

from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.orm import Session

from .view_metrics import VIEW_EVENTS_WATERMARK


def bump_given(db: Session, user_id: int, *, views: int, impressions: int) -> None:
    """Ingestion: add to the shown counters of one member (creates the row)."""
    if not views and not impressions:
        return
    db.execute(
        text("""
            INSERT INTO user_given_stats (user_id, views_given, impressions_given)
            VALUES (:user_id, :views, :impressions)
            ON CONFLICT (user_id) DO UPDATE SET
              views_given = user_given_stats.views_given + EXCLUDED.views_given,
              impressions_given =
                user_given_stats.impressions_given + EXCLUDED.impressions_given
            """),
        {"user_id": user_id, "views": views, "impressions": impressions},
    )


def settle_given(db: Session, per_member: dict[int, tuple[int, int]]) -> None:
    """Rollup: add one consumed UTC day's exact (views, impressions) per
    member to the settled totals. Members deleted since are skipped."""
    rows = [
        {"user_id": uid, "views": v, "impressions": i}
        for uid, (v, i) in per_member.items()
        if v or i
    ]
    if not rows:
        return
    db.execute(
        text("""
            INSERT INTO user_given_stats
                (user_id, views_settled, impressions_settled)
            SELECT :user_id, :views, :impressions
            WHERE EXISTS (SELECT 1 FROM users WHERE id = :user_id)
            ON CONFLICT (user_id) DO UPDATE SET
              views_settled =
                user_given_stats.views_settled + EXCLUDED.views_settled,
              impressions_settled =
                user_given_stats.impressions_settled
                + EXCLUDED.impressions_settled
            """),
        rows,
    )


def reconcile_given(db: Session) -> int:
    """Rewrite every shown counter as settled + raw events after the
    watermark. One pass over the un-rolled raw events. Returns rows changed.
    With no watermark all raw rows count (pre-seed / tests)."""
    watermark = db.execute(
        text("SELECT value_date FROM rollup_watermarks WHERE name = :name"),
        {"name": VIEW_EVENTS_WATERMARK},
    ).scalar()
    raw_filter = (
        "AND (e.created_at AT TIME ZONE 'UTC')::date > :watermark"
        if watermark is not None
        else ""
    )
    params = {"watermark": watermark} if watermark is not None else {}
    raw = f"""
        SELECT e.viewer_user_id AS user_id,
               COUNT(DISTINCT (e.post_id,
                               (e.created_at AT TIME ZONE 'UTC')::date))
                 FILTER (WHERE e.view_type IN ('view', 'intentional')) AS views,
               COUNT(*) FILTER (WHERE e.view_type = 'impression') AS impressions
        FROM view_events e
        WHERE e.viewer_user_id IS NOT NULL
          {raw_filter}
        GROUP BY e.viewer_user_id
    """
    # A member whose increment never landed has raw events but no row yet.
    db.execute(
        text(f"""
            INSERT INTO user_given_stats (user_id)
            SELECT r.user_id FROM ({raw}) r
            ON CONFLICT (user_id) DO NOTHING
            """),
        params,
    )
    result = db.execute(
        text(f"""
            UPDATE user_given_stats g SET
              views_given = n.views, impressions_given = n.impressions
            FROM (
              SELECT s.user_id,
                     GREATEST(0, s.views_settled + COALESCE(r.views, 0))
                       AS views,
                     GREATEST(0, s.impressions_settled
                                 + COALESCE(r.impressions, 0)) AS impressions
              FROM user_given_stats s
              LEFT JOIN ({raw}) r ON r.user_id = s.user_id
            ) n
            WHERE n.user_id = g.user_id
              AND (g.views_given, g.impressions_given)
                  IS DISTINCT FROM (n.views, n.impressions)
            """),
        params,
    )
    return result.rowcount or 0


def get_given(db: Session, user_id: int) -> tuple[int, int]:
    """(views given, impressions given) for one member; zeros when no row."""
    row = db.execute(
        text(
            "SELECT views_given, impressions_given FROM user_given_stats "
            "WHERE user_id = :user_id"
        ),
        {"user_id": user_id},
    ).first()
    return (int(row[0]), int(row[1])) if row else (0, 0)
