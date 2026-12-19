"""What the moderator dashboard adds for the app (docs/mod-dashboard/)."""

from __future__ import annotations

from datetime import datetime, timezone

import sqlalchemy as sa
from sqlalchemy.orm import Session

from .. import models, schemas
from . import mod_alerts

# Advertised in GET /config as `moderation.dashboard`: the app offers a
# control only when its word is listed (unknown query parameters are
# silently ignored, so it cannot find out by trying).
DASHBOARD_FEATURES: list[str] = ["author_context", "pulse_filters", "metric_ranges"]


def author_contexts(
    db: Session, posts: list[models.Post]
) -> dict[int, schemas.AuthorContext]:
    """`author_context` for each queued post, keyed by post id. A fixed
    number of queries per page, whatever the number of authors."""
    P = models.Post
    owners = {p.owner_id: p.owner for p in posts if p.owner is not None}
    if not owners:
        return {}
    owner_ids = list(owners)

    def count_if(*conditions):
        return sa.func.count().filter(sa.and_(*conditions))

    gone = sa.or_(P.hidden_by_user, P.hidden_by_mod, P.deleted_by_user)
    post_counts = {
        row.owner_id: row
        for row in db.query(
            P.owner_id,
            count_if(P.public_visibility, sa.not_(gone)).label("public"),
            count_if(*mod_alerts.queue_conditions()).label("pending"),
            count_if(P.public_declined_at.isnot(None)).label("declined"),
            count_if(P.hidden_by_mod).label("hidden_by_mod"),
        )
        .filter(P.owner_id.in_(owner_ids))
        .group_by(P.owner_id)
    }

    # reports.target_id is text: a member's public_sqid, a post's integer
    # id or a comment's UUID, depending on target_type.
    R = models.Report
    is_open = R.status == "open"
    open_reports: dict[int, int] = dict.fromkeys(owner_ids, 0)
    by_sqid = {u.public_sqid: uid for uid, u in owners.items() if u.public_sqid}
    for sqid, n in (
        db.query(R.target_id, sa.func.count())
        .filter(is_open, R.target_type == "user", R.target_id.in_(list(by_sqid)))
        .group_by(R.target_id)
    ):
        open_reports[by_sqid[sqid]] += n
    for owner_id, n in (
        db.query(P.owner_id, sa.func.count())
        .join(R, R.target_id == sa.cast(P.id, sa.String))
        .filter(is_open, R.target_type == "post", P.owner_id.in_(owner_ids))
        .group_by(P.owner_id)
    ):
        open_reports[owner_id] += n
    C = models.Comment
    for author_id, n in (
        db.query(C.author_id, sa.func.count())
        .join(R, R.target_id == sa.cast(C.id, sa.String))
        .filter(is_open, R.target_type == "comment", C.author_id.in_(owner_ids))
        .group_by(C.author_id)
    ):
        open_reports[author_id] += n

    now = datetime.now(timezone.utc)
    out: dict[int, schemas.AuthorContext] = {}
    for p in posts:
        owner = owners.get(p.owner_id)
        if owner is None:
            continue
        counts = post_counts.get(p.owner_id)
        banned = owner.banned_until
        out[p.id] = schemas.AuthorContext(
            posts_public=counts.public if counts else 0,
            posts_pending=counts.pending if counts else 0,
            posts_declined=counts.declined if counts else 0,
            posts_hidden_by_mod=counts.hidden_by_mod if counts else 0,
            open_reports=open_reports[p.owner_id],
            banned_until=banned if banned is not None and banned > now else None,
            # 'first' stays on a post until its first approval, through any
            # number of replacements; without it the post was public once.
            requeued=p.pending_listing != "first",
        )
    return out
