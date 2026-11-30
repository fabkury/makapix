"""Profile banners (docs/profile-banner/).

A member's banner is a live reference to an artwork post (`users.banner_post_id`),
their own or another member's. Nothing is copied: every read asks
`banner_post_eligible` again, so the banner goes away by itself when the
artwork is deleted or hidden, when it loses public approval, or when a block
appears between the member and the artist, and it comes back if that is undone.
"""

from __future__ import annotations

from sqlalchemy.orm import Session

from .. import models, schemas
from ..constants import NotificationType
from ..utils.blocks import block_exists_between, blocked_ids_for


def banner_post_eligible(db: Session, post: models.Post | None, member_id: int) -> bool:
    """Whether `post` may be shown as the banner of member `member_id`.

    The one rule set, used both when the member chooses and on every read.
    Any showable artwork of the member's own qualifies (pending approval
    included, exactly as on their profile's gallery); another member's
    artwork must also be approved for public release and not be separated
    from the member by a block in either direction.
    """
    if post is None or post.kind != "artwork" or post.storage_key is None:
        return False
    if not post.art_url:
        return False
    if post.deleted_by_user or not post.visible:
        return False
    if post.hidden_by_user or post.hidden_by_mod:
        return False
    if post.owner_id == member_id:
        return True
    if not post.public_visibility:
        return False
    return not block_exists_between(db, member_id, post.owner_id)


def resolve_banner(
    db: Session, user: models.User, viewer: models.User | None
) -> schemas.ProfileBanner | None:
    """The banner to show on `user`'s profile to `viewer`, or None."""
    if user.banner_post_id is None:
        return None
    # ORM query: a reserved account's artwork stays invisible (app/reserved.py).
    post = db.query(models.Post).filter(models.Post.id == user.banner_post_id).first()
    if not banner_post_eligible(db, post, user.id):
        return None
    if viewer is not None and viewer.id != user.id:
        # A viewer never sees content of members they blocked (ugc-safety D10):
        # neither a blocked profile's banner nor a blocked artist's artwork.
        blocked = blocked_ids_for(db, viewer.id)
        if user.id in blocked or post.owner_id in blocked:
            return None
    owner = post.owner
    if owner is None:
        return None
    return schemas.ProfileBanner(
        post_sqid=post.public_sqid,
        art_url=post.art_url,
        width=post.width,
        height=post.height,
        frame_count=post.frame_count or 1,
        title=post.title or "",
        position=user.banner_position,
        owner_handle=owner.handle,
        owner_public_sqid=owner.public_sqid,
    )


def notify_artist(db: Session, member: models.User, post: models.Post) -> None:
    """Tell the artist that `member` now shows their artwork as a banner.

    Once per (member, artwork): choosing the same artwork again later does
    not repeat it. Never for the member's own artwork.
    """
    if post.owner_id == member.id:
        return
    already = (
        db.query(models.SocialNotification.id)
        .filter(
            models.SocialNotification.user_id == post.owner_id,
            models.SocialNotification.notification_type
            == NotificationType.PROFILE_BANNER,
            models.SocialNotification.actor_id == member.id,
            models.SocialNotification.post_id == post.id,
        )
        .first()
    )
    if already:
        return
    from .social_notifications import SocialNotificationService

    SocialNotificationService.create_notification(
        db=db,
        user_id=post.owner_id,
        notification_type=NotificationType.PROFILE_BANNER,
        post=post,
        actor=member,
    )
