"""Live impressions: what players are showing right now.

Contract: docs/live-impressions/messages/0001-server-live-impressions-kickoff.md.

A window on the newest Impressions in ``view_events`` (no table of its own),
restricted to artworks the viewer could see in the Recent feed. A row names
the device model and never the member behind the device: the time here is
"now", and a time of day reveals when someone's player is running
(docs/live-impressions/ D1).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session, joinedload

from .. import live, models, schemas
from .impression_list import _WEB_DEVICE_TYPES
from .post_stats import annotate_posts_with_counts
from .pulse import _discoverable_posts

WINDOW = timedelta(minutes=60)


def list_live_impressions(
    db: Session, viewer: models.User, *, limit: int
) -> schemas.LiveImpressionList:
    cutoff = datetime.now(timezone.utc) - WINDOW
    rows = (
        _discoverable_posts(
            db.query(
                models.ViewEvent.id,
                models.ViewEvent.created_at,
                models.ViewEvent.post_id,
                models.ViewEvent.device_type,
                models.ViewEvent.player_id,
                models.Player.device_model,
            )
            .join(models.Post, models.Post.id == models.ViewEvent.post_id)
            .outerjoin(models.Player, models.Player.id == models.ViewEvent.player_id),
            viewer,
        )
        .filter(
            models.ViewEvent.view_type == "impression",
            models.ViewEvent.created_at >= cutoff,
        )
        .order_by(models.ViewEvent.created_at.desc(), models.ViewEvent.id.desc())
        .limit(limit)
        .all()
    )
    if not rows:
        return schemas.LiveImpressionList(items=[])

    posts = (
        db.query(models.Post)
        .options(joinedload(models.Post.owner), joinedload(models.Post.license))
        .filter(models.Post.id.in_({r.post_id for r in rows}))
        .all()
    )
    annotate_posts_with_counts(db, posts, viewer.id)
    by_id = {p.id: schemas.Post.model_validate(p) for p in posts}

    return schemas.LiveImpressionList(
        items=[
            schemas.LiveImpression(
                id=str(r.id),
                shown_at=r.created_at,
                device_model=r.device_model or None,
                web_player=r.player_id is None and r.device_type in _WEB_DEVICE_TYPES,
                post=by_id[r.post_id],
            )
            for r in rows
            if r.post_id in by_id
        ]
    )


def hint_new_showing(db: Session, viewer_user_id: int | None) -> None:
    """Tell open clients a new showing exists (worker, after its commit).

    Best effort, and silent for a reserved account's showings.
    """
    try:
        if viewer_user_id is not None:
            reserved = (
                db.query(models.User.reserved)
                .filter(models.User.id == viewer_user_id)
                .execution_options(include_reserved=True)
                .scalar()
            )
            if reserved:
                return
        live.publish([{"topic": live.LIVE_IMPRESSIONS}])
    except Exception:  # a hint must never fail the write
        db.rollback()
