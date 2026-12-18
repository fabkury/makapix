"""Live impressions: what players are showing right now.

Contract: docs/live-impressions/messages/0001-server-live-impressions-kickoff.md.

A window on the newest Impressions in ``view_events`` (no table of its own),
restricted to artworks the viewer could see in the Recent feed. A row names
the device model and never the member behind the device: the time here is
"now", and a time of day reveals when someone's player is running
(docs/live-impressions/ D1).
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import NamedTuple

from sqlalchemy import String, and_, case, cast, exists, func, literal_column
from sqlalchemy.orm import Session, joinedload

from .. import live, models, schemas
from ..utils.view_tracking import hash_ip
from .impression_list import _WEB_DEVICE_TYPES
from .post_stats import annotate_posts_with_counts
from .pulse import _discoverable_posts

WINDOW = timedelta(minutes=60)

# A device that keeps showing artworks gets at most this many rows: its most
# recent ones. One device must never fill the list (docs/live-impressions/ D6).
ROWS_PER_DEVICE = 3

_VE = models.ViewEvent

# One "device": a Player; else a member's Web Player / app session on one
# kind of device; else a signed-out visitor (by salted IP hash). Never leaves
# the server: rows carry a keyed hash of it (`_row_id`). Constants are inlined
# (literal_column) so the GROUP BY repeats the SELECT expression verbatim.
_P, _U, _H, _SEP = (literal_column(f"'{c}'", String) for c in ("p:", "u:", "h:", ":"))
_DEVICE_KEY = case(
    (_VE.player_id.isnot(None), _P + cast(_VE.player_id, String)),
    (
        _VE.viewer_user_id.isnot(None),
        _U + cast(_VE.viewer_user_id, String) + _SEP + _VE.device_type,
    ),
    else_=_H + _VE.viewer_ip_hash + _SEP + _VE.device_type,
)


class Showing(NamedTuple):
    """What the hint needs to know about a just-written Impression (plain
    values, taken before the worker's commit expires the ORM object)."""

    id: object
    post_id: int
    created_at: datetime
    player_id: object | None
    viewer_user_id: int | None
    viewer_ip_hash: str
    device_type: str

    @classmethod
    def of(cls, event: models.ViewEvent) -> "Showing":
        return cls(
            event.id,
            event.post_id,
            event.created_at,
            event.player_id,
            event.viewer_user_id,
            event.viewer_ip_hash,
            event.device_type,
        )


def _row_id(device_key: str, post_id: int) -> str:
    """Opaque, stable id of one (device, artwork) row.

    Salted, so it cannot be traced back to a Player or a member."""
    return str(uuid.UUID(hash_ip(f"live-row:{device_key}:{post_id}")[:32]))


def list_live_impressions(
    db: Session, viewer: models.User, *, limit: int
) -> schemas.LiveImpressionList:
    """One row per (device, artwork) in the window, at most
    ``ROWS_PER_DEVICE`` per device, newest showing first."""
    cutoff = datetime.now(timezone.utc) - WINDOW
    device_key = _DEVICE_KEY.label("device_key")
    showings = (
        _discoverable_posts(
            db.query(
                device_key,
                _VE.post_id.label("post_id"),
                func.max(_VE.created_at).label("shown_at"),
                _VE.device_type.label("device_type"),
                _VE.player_id.label("player_id"),
                models.Player.device_model.label("device_model"),
            )
            .join(models.Post, models.Post.id == _VE.post_id)
            .outerjoin(models.Player, models.Player.id == _VE.player_id),
            viewer,
        )
        .filter(_VE.view_type == "impression", _VE.created_at >= cutoff)
        .group_by(
            _DEVICE_KEY,
            _VE.post_id,
            _VE.device_type,
            _VE.player_id,
            models.Player.device_model,
        )
        .subquery()
    )
    ranked = db.query(
        showings,
        func.row_number()
        .over(
            partition_by=showings.c.device_key,
            order_by=(showings.c.shown_at.desc(), showings.c.post_id.desc()),
        )
        .label("rank"),
    ).subquery()
    rows = (
        db.query(ranked)
        .filter(ranked.c.rank <= ROWS_PER_DEVICE)
        .order_by(
            ranked.c.shown_at.desc(), ranked.c.device_key, ranked.c.post_id.desc()
        )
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
                id=_row_id(r.device_key, r.post_id),
                shown_at=r.shown_at,
                device_model=r.device_model or None,
                web_player=r.player_id is None and r.device_type in _WEB_DEVICE_TYPES,
                post=by_id[r.post_id],
            )
            for r in rows
            if r.post_id in by_id
        ]
    )


def _is_repeat(db: Session, event: Showing) -> bool:
    """Did this device already show this artwork within the window?

    Then the showing only refreshes an existing row and is not worth a hint."""
    if event.player_id is not None:
        same_device = _VE.player_id == event.player_id
    elif event.viewer_user_id is not None:
        same_device = and_(
            _VE.player_id.is_(None),
            _VE.viewer_user_id == event.viewer_user_id,
            _VE.device_type == event.device_type,
        )
    else:
        same_device = and_(
            _VE.player_id.is_(None),
            _VE.viewer_user_id.is_(None),
            _VE.viewer_ip_hash == event.viewer_ip_hash,
            _VE.device_type == event.device_type,
        )
    return bool(
        db.query(
            exists().where(
                _VE.post_id == event.post_id,
                _VE.view_type == "impression",
                _VE.created_at >= event.created_at - WINDOW,
                _VE.created_at <= event.created_at,
                _VE.id != event.id,
                same_device,
            )
        ).scalar()
    )


def hint_new_showing(db: Session, event: Showing) -> None:
    """Tell open clients a new row exists (worker, after its commit).

    Best effort. Silent for a reserved account's showings, and for a repeat
    (the device already showed this artwork within the window).
    """
    viewer_user_id = event.viewer_user_id
    try:
        if _is_repeat(db, event):
            return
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
