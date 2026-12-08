"""Application-wide constants."""

from enum import StrEnum

MONITORED_HASHTAGS: frozenset[str] = frozenset(
    {
        "politics",
        "nsfw",
        "explicit",
        "13plus",
        "violence",
    }
)

# Moderator-owned hashtags per post (independent of the artist's 64-tag cap).
MAX_MOD_HASHTAGS_PER_POST = 16

# Per-tag length bound enforced on the mod-hashtags endpoint (matches the
# player verify-hashtag bound).
MAX_HASHTAG_LENGTH = 64

# Terms of Service version (its effective date). Stamped into
# users.terms_version_accepted at self-signup (docs/ugc-safety/ D26).
# Bump when /terms changes materially.
TERMS_VERSION = "2026-08-14"


class NotificationType(StrEnum):
    """All social_notifications.notification_type values.

    The DB column stays free text (String(50)); this enum is the single
    source of truth for call sites, push titles, and docs
    (docs/http-api/notifications.md).
    """

    REACTION = "reaction"
    COMMENT = "comment"
    COMMENT_REPLY = "comment_reply"
    COMMENT_LIKE = "comment_like"
    FOLLOW = "follow"
    POST_PROMOTED = "post_promoted"
    MOD_HASHTAGS_UPDATED = "mod_hashtags_updated"
    REPUTATION_CHANGE = "reputation_change"
    MODERATOR_GRANTED = "moderator_granted"
    MODERATOR_REVOKED = "moderator_revoked"
    NEW_REPORT = "new_report"
    REPORT_RESOLVED = "report_resolved"
    # A Remix of the recipient's artwork was published; content fields point
    # at the child (the new Remix), actor is the remixer (PLAN.md §6, L12).
    REMIX = "remix"
    # A pending post was approved for public release; content fields point at
    # the approved post, actor is the approving moderator.
    POST_APPROVED = "post_approved"
    # The user was granted Trust (auto_public_approval): future uploads are
    # auto-approved. System notification, actor is the granting moderator.
    TRUST_GRANTED = "trust_granted"
    # The recipient was @mentioned in a comment (comment_id set) or in a post
    # description (comment_id null); actor is the writer (docs/mentions/).
    MENTION = "mention"
    # Another member chose the recipient's artwork as their profile banner;
    # content fields point at the artwork, actor is that member
    # (docs/profile-banner/).
    PROFILE_BANNER = "profile_banner"
    # An artist the recipient follows published; actor is the artist, content
    # fields point at the newest artwork of the batch, content_count is the
    # batch size (docs/live-updates-push/ §2.5).
    FOLLOWED_POST = "followed_post"
    # A post entered the approval queue (docs/mod-queue/). To every
    # moderator; actor is the author, content fields point at the author's
    # newest queued post, content_count is how many of theirs are queued.
    POST_PENDING = "post_pending"
    # A moderator declined a pending post. To the author; system actor.
    POST_DECLINED = "post_declined"
