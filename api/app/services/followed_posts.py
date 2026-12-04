"""The followed_post notification: "an artist you follow published".

docs/live-updates-push/README.md §2.5. When an artwork becomes public
(app/live.py sees it), the artist's followers are told — at most once per
artist per 24 hours, and a few minutes late, so a batch upload makes one
notification that says how many artworks it holds.

``schedule`` runs in whichever process committed the artwork; ``fan_out``
runs in the worker (``tasks.fanout_followed_post``).
"""

from __future__ import annotations

import logging
import os
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import live, models, schemas
from ..constants import NotificationType

logger = logging.getLogger(__name__)

DELAY_SECONDS = 600  # wait for the rest of a batch
WINDOW_SECONDS = 86400  # one notification per artist per day
_KEY = "followed_post:{owner_id}"

# Tests share the dev stack's Redis and broker; they call fan_out directly.
ENABLED = not os.getenv("TEST_DATABASE_URL")


def schedule(owner_id: int) -> bool:
    """Queue the fan-out unless this artist already had one in the window."""
    if not ENABLED:
        return False
    from ..cache import get_redis_client

    client = get_redis_client()
    if client is None:
        return False
    since = datetime.now(timezone.utc).isoformat()
    if not client.set(
        _KEY.format(owner_id=owner_id), since, nx=True, ex=WINDOW_SECONDS
    ):
        return False
    from ..tasks import fanout_followed_post

    fanout_followed_post.apply_async((owner_id, since), countdown=DELAY_SECONDS)
    return True


def _release(owner_id: int) -> None:
    """Nothing was sent: let the artist's next artwork trigger again."""
    from ..cache import get_redis_client

    client = get_redis_client()
    if client is not None and ENABLED:
        client.delete(_KEY.format(owner_id=owner_id))


def fan_out(db: Session, owner_id: int, since: datetime) -> dict[str, Any]:
    """Create the followers' inbox rows and deliver them (stream + push)."""
    User, Post = models.User, models.Post
    # Core selects throughout: the reserved-account filter must not decide
    # what exists here; reserved artists are excluded by hand.
    artist = db.execute(
        select(
            User.id,
            User.handle,
            User.avatar_url,
            User.public_sqid,
            User.reserved,
            User.hidden_by_mod,
            User.hidden_by_user,
            User.deactivated,
            User.banned_until,
        ).where(User.id == owner_id)
    ).first()
    now = datetime.now(timezone.utc)
    if (
        artist is None
        or artist.reserved
        or artist.hidden_by_mod
        or artist.hidden_by_user
        or artist.deactivated
        or (artist.banned_until is not None and artist.banned_until > now)
    ):
        _release(owner_id)
        return {"status": "skipped", "reason": "artist"}

    posts = db.execute(
        select(Post.id, Post.title, Post.public_sqid, Post.art_url)
        .where(
            Post.owner_id == owner_id,
            Post.listed_at >= since - timedelta(seconds=5),
            Post.visible.is_(True),
            Post.public_visibility.is_(True),
            Post.hidden_by_user.is_(False),
            Post.hidden_by_mod.is_(False),
            Post.non_conformant.is_(False),
            Post.deleted_by_user.is_(False),
        )
        .order_by(Post.listed_at.desc(), Post.id.desc())
    ).all()
    if not posts:
        _release(owner_id)
        return {"status": "skipped", "reason": "no_posts"}
    newest = posts[0]

    Block = models.UserBlock
    blocked = (
        select(Block.id)
        .where(
            (
                (Block.blocker_id == models.Follow.follower_id)
                & (Block.blocked_id == owner_id)
            )
            | (
                (Block.blocker_id == owner_id)
                & (Block.blocked_id == models.Follow.follower_id)
            )
        )
        .exists()
    )
    follower_ids = list(
        db.execute(
            select(models.Follow.follower_id).where(
                models.Follow.following_id == owner_id,
                models.Follow.follower_id != owner_id,
                ~blocked,
            )
        ).scalars()
    )
    if not follower_ids:
        return {"status": "done", "followers": 0, "posts": len(posts)}

    rows = [
        models.SocialNotification(
            user_id=follower_id,
            notification_type=NotificationType.FOLLOWED_POST,
            post_id=newest.id,
            actor_id=owner_id,
            actor_handle=artist.handle,
            actor_avatar_url=artist.avatar_url,
            content_title=newest.title,
            content_sqid=newest.public_sqid,
            content_art_url=newest.art_url,
            content_count=len(posts),
        )
        for follower_id in follower_ids
    ]
    db.add_all(rows)
    db.commit()

    # One payload shape for all; only the row identity differs.
    for row in rows:
        db.refresh(row)
    base = schemas.SocialNotification.model_validate(rows[0]).model_dump(mode="json")
    base["actor_public_sqid"] = artist.public_sqid
    live.publish_notifications(
        [
            (
                row.user_id,
                {
                    **base,
                    "id": str(row.id),
                    "user_id": row.user_id,
                    "created_at": row.created_at.isoformat(),
                },
            )
            for row in rows
        ]
    )

    from . import push

    pushed = 0
    if push.is_configured():
        with_device = set(
            db.execute(
                select(models.PushToken.user_id)
                .where(models.PushToken.user_id.in_(follower_ids))
                .distinct()
            ).scalars()
        )
        for row in rows:
            if row.user_id in with_device:
                try:
                    push.deliver(db, row.id)
                    pushed += 1
                except Exception:
                    logger.warning("followed_post: push failed", exc_info=True)
    return {
        "status": "done",
        "followers": len(rows),
        "posts": len(posts),
        "pushed": pushed,
    }
