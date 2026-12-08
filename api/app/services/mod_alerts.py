"""Moderator alerts for the approval queue and reports (docs/mod-queue/).

- ``notify_post_pending``: a post entered the approval queue; every
  moderator gets one ``post_pending`` inbox row (stream + push), capped per
  author and site-wide so the alert cannot be turned into a spam channel.
- ``sweep_post_pending`` / ``sweep_new_report``: once the work is done, the
  now-moot alerts leave every moderator's inbox.

Alerts are nudges, never the queue itself: a capped post is still listed by
``GET /admin/pending-approval``. Nothing here may fail the write that
triggered it.
"""

from __future__ import annotations

import logging
from uuid import UUID

from sqlalchemy import delete, func, or_, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session

from .. import models
from ..constants import NotificationType
from ..reserved import is_reserved
from .rate_limit import check_rate_limit
from .social_notifications import SocialNotificationService

logger = logging.getLogger(__name__)

# Caps — operational values, not contract.
PENDING_ALERT_AUTHOR_WINDOW_SECONDS = 3600  # one alert per author per window
PENDING_ALERTS_SITEWIDE_PER_HOUR = 6


def queue_conditions() -> tuple:
    """What "awaiting approval" means; shared by the queue listing, the
    summary count and the alert bookkeeping."""
    P = models.Post
    return (
        P.public_visibility.is_(False),
        P.public_declined_at.is_(None),
        P.hidden_by_user.is_(False),
        P.hidden_by_mod.is_(False),
        P.deleted_by_user.is_(False),
    )


def _in_queue(post: models.Post) -> bool:
    return not (
        post.public_visibility
        or post.public_declined_at is not None
        or post.hidden_by_user
        or post.hidden_by_mod
        or post.deleted_by_user
    )


def moderators(db: Session) -> list[models.User]:
    return (
        db.query(models.User)
        .filter(
            or_(
                models.User.roles.cast(JSONB).contains(["moderator"]),
                models.User.roles.cast(JSONB).contains(["owner"]),
            )
        )
        .all()
    )


def notify_post_pending(db: Session, post: models.Post, author: models.User) -> int:
    """Tell every moderator that ``author`` has work in the approval queue.

    Call after the commit that queued the post. Returns the number of
    moderators notified (0 when capped or not applicable).
    """
    try:
        if not _in_queue(post) or is_reserved(author):
            return 0

        allowed, _ = check_rate_limit(
            f"ratelimit:pending_alert:author:{author.id}",
            limit=1,
            window_seconds=PENDING_ALERT_AUTHOR_WINDOW_SECONDS,
        )
        if not allowed:
            return 0
        allowed, _ = check_rate_limit(
            "ratelimit:pending_alert:site",
            limit=PENDING_ALERTS_SITEWIDE_PER_HOUR,
            window_seconds=3600,
        )
        if not allowed:
            logger.warning("post_pending alerts hit the site-wide cap")
            return 0

        N = models.SocialNotification
        queued = (
            db.query(func.count(models.Post.id))
            .filter(models.Post.owner_id == author.id, *queue_conditions())
            .scalar()
        ) or 1

        # One row per author in each inbox: the new one carries the count.
        db.execute(
            delete(N)
            .where(
                N.notification_type == NotificationType.POST_PENDING,
                N.actor_id == author.id,
            )
            .execution_options(synchronize_session=False)
        )
        rows = [
            N(
                user_id=mod.id,
                notification_type=NotificationType.POST_PENDING,
                post_id=post.id,
                actor_id=author.id,
                actor_handle=author.handle,
                actor_avatar_url=author.avatar_url,
                content_title=post.title,
                content_sqid=post.public_sqid,
                content_art_url=post.art_url,
                content_count=queued,
            )
            for mod in moderators(db)
            if mod.id != author.id
        ]
        db.add_all(rows)
        db.commit()
        for row in rows:
            db.refresh(row)
            try:
                SocialNotificationService._dispatch_notification(db, row)
            except Exception:
                logger.warning("post_pending: live delivery failed", exc_info=True)
        return len(rows)
    except Exception:
        logger.exception("Failed to send post_pending notifications")
        db.rollback()
        return 0


def sweep_post_pending(db: Session, owner_id: int | None = None) -> int:
    """Delete ``post_pending`` alerts whose author has nothing queued any
    more (approved, declined, hidden, deleted). Commits."""
    try:
        N, P = models.SocialNotification, models.Post
        still_queued = (
            select(P.id).where(P.owner_id == N.actor_id, *queue_conditions()).exists()
        )
        stmt = delete(N).where(
            N.notification_type == NotificationType.POST_PENDING, ~still_queued
        )
        if owner_id is not None:
            stmt = stmt.where(N.actor_id == owner_id)
        result = db.execute(stmt.execution_options(synchronize_session=False))
        db.commit()
        return result.rowcount or 0
    except Exception:
        logger.exception("Failed to sweep post_pending notifications")
        db.rollback()
        return 0


def sweep_new_report(db: Session, report: models.Report) -> int:
    """Delete the ``new_report`` alerts about ``report``'s target once no
    unresolved report on that target is left. Commits."""
    try:
        R, N = models.Report, models.SocialNotification
        unresolved = (
            db.query(func.count(R.id))
            .filter(
                R.target_type == report.target_type,
                R.target_id == report.target_id,
                R.status != "resolved",
            )
            .scalar()
        )
        if unresolved:
            return 0

        stmt = delete(N).where(N.notification_type == NotificationType.NEW_REPORT)
        if report.target_type == "post":
            stmt = stmt.where(
                N.post_id == int(report.target_id), N.comment_id.is_(None)
            )
        elif report.target_type == "comment":
            stmt = stmt.where(N.comment_id == UUID(report.target_id))
        else:
            user_id = db.execute(
                select(models.User.id).where(
                    models.User.public_sqid == report.target_id
                )
            ).scalar()
            if user_id is None:
                return 0
            stmt = stmt.where(N.target_user_id == user_id)
        result = db.execute(stmt.execution_options(synchronize_session=False))
        db.commit()
        return result.rowcount or 0
    except Exception:
        logger.exception("Failed to sweep new_report notifications")
        db.rollback()
        return 0
