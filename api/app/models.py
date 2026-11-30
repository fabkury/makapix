from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    event,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSON, JSONB, UUID
from sqlalchemy.orm import relationship, backref, validates

from .db import Base
from .utils.handle_normalize import compute_handle_skeleton, normalize_handle

# ============================================================================
# CORE ENTITIES
# ============================================================================


class License(Base):
    """Creative Commons license definition."""

    __tablename__ = "licenses"

    id = Column(Integer, primary_key=True, autoincrement=True, index=True)
    identifier = Column(String(50), unique=True, nullable=False, index=True)
    title = Column(String(200), nullable=False)
    canonical_url = Column(String(500), nullable=False)
    badge_path = Column(String(200), nullable=False)
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    posts = relationship("Post", back_populates="license")


# Sentinel stored in users.banned_until for indefinite ("permanent") bans.
# Using a far-future timestamp (rather than NULL) keeps permanent bans
# distinguishable from "not banned" while remaining a plain future datetime, so
# every existing `banned_until > now` / `banned_until IS NOT NULL` check treats
# it as banned with no change.
PERMANENT_BAN_UNTIL = datetime(9999, 12, 31, 23, 59, 59, tzinfo=timezone.utc)


class User(Base):
    """User account with authentication and profile information."""

    __tablename__ = "users"

    id = Column(Integer, primary_key=True, autoincrement=True, index=True)
    user_key = Column(
        UUID(as_uuid=True), unique=True, nullable=False, default=uuid.uuid4, index=True
    )  # UUID used for legacy URLs
    public_sqid = Column(
        String(16), unique=True, nullable=True, index=True
    )  # Sqids-encoded public ID (set after insert)
    # WebAuthn user handle (zero-tap sign-in): 32 random bytes minted lazily on
    # first restore-credential registration. Deliberately NOT public_sqid (public)
    # and NOT user_key (semi-public via legacy URLs) — assertions carry it inside
    # device backups, so it must identify the account to us and nobody else.
    webauthn_user_handle = Column(
        LargeBinary(32), unique=True, nullable=True, index=True
    )
    handle = Column(String(50), unique=True, nullable=False, index=True)
    # Confusable skeleton of `handle` (casefold(NFKC) + non-ASCII confusable fold);
    # the uniqueness key that blocks visually-identical handles across scripts.
    # Kept in sync automatically by the `handle` validator below.
    handle_normalized = Column(String(128), unique=True, nullable=False, index=True)
    bio = Column(Text, nullable=True)
    tagline = Column(String(48), nullable=True)  # Short one-liner under username
    website = Column(String(500), nullable=True)
    avatar_url = Column(String(500), nullable=True)
    # Attribution for "use as profile photo": the post the current avatar was
    # copied from. Internal-only (never exposed in API payloads); the avatar is
    # a byte snapshot in the avatar vault, so this is not a serving dependency.
    avatar_source_post_id = Column(
        Integer,
        # use_alter breaks the users<->posts FK cycle (posts.owner_id points back
        # at users) so SQLAlchemy can still sort/create the tables.
        ForeignKey(
            "posts.id",
            ondelete="SET NULL",
            use_alter=True,
            name="fk_users_avatar_source_post_id_posts",
        ),
        nullable=True,
        index=True,
    )
    # Profile banner (docs/profile-banner/): a LIVE reference to any artwork
    # post, the member's own or another member's. Unlike the avatar this is
    # not a snapshot: whether the banner shows is decided at read time by
    # services/profile_banner.py, so deleting or hiding the post removes it.
    banner_post_id = Column(
        Integer,
        ForeignKey(
            "posts.id",
            ondelete="SET NULL",
            use_alter=True,
            name="fk_users_banner_post_id_posts",
        ),
        nullable=True,
        index=True,
    )
    # Vertical focus of the cover crop, 0 (top) .. 100 (bottom).
    banner_position = Column(
        SmallInteger, nullable=False, default=50, server_default="50"
    )
    email = Column(
        String(255), unique=True, nullable=False, index=True
    )  # Email must be unique
    email_normalized = Column(
        String(255), unique=True, nullable=True, index=True
    )  # Normalized email to prevent plus-syntax/dot-syntax abuse
    email_verified = Column(Boolean, nullable=False, default=False, index=True)

    # Onboarding
    welcome_completed = Column(Boolean, nullable=False, default=False, index=True)

    # Reputation & roles
    reputation = Column(Integer, nullable=False, default=0, index=True)
    roles = Column(JSON, nullable=False, default=list)  # ["user", "moderator", "owner"]

    # Visibility & moderation flags
    hidden_by_user = Column(Boolean, nullable=False, default=False)
    hidden_by_mod = Column(Boolean, nullable=False, default=False, index=True)
    non_conformant = Column(Boolean, nullable=False, default=False, index=True)
    deactivated = Column(Boolean, nullable=False, default=False, index=True)
    # banned_until: NULL = not banned; a future datetime = banned until that
    # time; PERMANENT_BAN_UNTIL (a far-future sentinel) = permanent ban.
    # Ban expiration is checked at authentication time. Permanent bans MUST NOT
    # use NULL — NULL is indistinguishable from "not banned", which is why
    # permanent bans were previously a silent no-op. Banned users are NOT
    # automatically deleted; profiles remain in the database indefinitely.
    banned_until = Column(DateTime(timezone=True), nullable=True, index=True)

    # Publishing privileges
    auto_public_approval = Column(
        Boolean, nullable=False, default=False, index=True
    )  # Auto-approve public visibility for uploads

    # ToS version (effective-date string, constants.TERMS_VERSION) accepted at
    # self-signup (docs/ugc-safety/ D26). NULL = pre-ToS account or an account
    # not created through self-signup (continued use = acceptance).
    terms_version_accepted = Column(String(20), nullable=True)

    # Content preferences
    approved_hashtags = Column(
        ARRAY(String(50)), nullable=False, default=list
    )  # Monitored hashtags the user has opted into viewing
    # Who may @mention this user (docs/mentions/): everyone | following
    # (only members this user follows) | nobody. See utils/mentions.py.
    mention_policy = Column(
        String(16), nullable=False, default="everyone", server_default="everyone"
    )
    # Language the app shows this user, as a BCP 47 tag (docs/localized-text/
    # D6); NULL = English. Picks the language of the emails we send them.
    locale = Column(String(35), nullable=True)
    # Whether this user appears in artworks' "Displayed on" lists
    # (docs/impression-list/ L5). Read at list time only: showings are
    # recorded either way, so opting back in restores the rows.
    show_in_impression_lists = Column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )

    # Reserved account (docs/reserved-accounts/): a working login kept out of
    # the community. Its rows are hidden from everyone else by app/reserved.py.
    reserved = Column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    __table_args__ = (
        Index("ix_users_reserved", "id", postgresql_where=text("reserved")),
    )

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    updated_at = Column(DateTime(timezone=True), nullable=True, onupdate=func.now())

    @validates("handle")
    def _sync_handle_normalized(self, key, value):
        """Store the NFC form of the handle and keep `handle_normalized` in sync.

        Runs on every Python-side assignment (constructor + `user.handle = ...`),
        so the uniqueness skeleton is maintained without touching each call site.
        Does not run on load from the DB.
        """
        if value is None:
            return value
        normalized = normalize_handle(value)
        self.handle_normalized = compute_handle_skeleton(normalized)
        return normalized

    # Relationships
    posts = relationship("Post", back_populates="owner", foreign_keys="Post.owner_id")
    comments = relationship(
        "Comment", back_populates="author", foreign_keys="Comment.author_id"
    )
    blog_posts = relationship(
        "BlogPost", back_populates="owner", foreign_keys="BlogPost.owner_id"
    )
    blog_post_comments = relationship(
        "BlogPostComment",
        back_populates="author",
        foreign_keys="BlogPostComment.author_id",
    )
    playlists = relationship("Playlist", back_populates="owner")
    players = relationship(
        "Player", back_populates="owner", cascade="all, delete-orphan"
    )
    badges = relationship(
        "BadgeGrant", back_populates="user", cascade="all, delete-orphan"
    )
    reputation_history = relationship(
        "ReputationHistory", back_populates="user", cascade="all, delete-orphan"
    )
    refresh_tokens = relationship(
        "RefreshToken", back_populates="user", cascade="all, delete-orphan"
    )
    auth_identities = relationship(
        "AuthIdentity", back_populates="user", cascade="all, delete-orphan"
    )
    email_verification_tokens = relationship(
        "EmailVerificationToken", back_populates="user", cascade="all, delete-orphan"
    )
    password_reset_tokens = relationship(
        "PasswordResetToken", back_populates="user", cascade="all, delete-orphan"
    )
    social_notifications = relationship(
        "SocialNotification",
        foreign_keys="SocialNotification.user_id",
        back_populates="user",
        cascade="all, delete-orphan",
    )
    highlights = relationship(
        "UserHighlight",
        back_populates="user",
        cascade="all, delete-orphan",
        order_by="UserHighlight.position",
    )


class RefreshToken(Base):
    """Refresh token for JWT authentication."""

    __tablename__ = "refresh_tokens"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    token_hash = Column(String(255), nullable=False, unique=True, index=True)
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
    revoked = Column(Boolean, nullable=False, default=False, index=True)

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationships
    user = relationship("User", back_populates="refresh_tokens")


class AuthIdentity(Base):
    """Authentication identity for a user (password, OAuth provider, etc.)."""

    __tablename__ = "auth_identities"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)

    # Provider identification
    provider = Column(
        String(50), nullable=False, index=True
    )  # "password", "github", "reddit", etc.
    provider_user_id = Column(
        String(255), nullable=False, index=True
    )  # Username for password, OAuth ID for OAuth

    # Authentication secret (hashed password for password provider, null for OAuth)
    secret_hash = Column(String(255), nullable=True)

    # Optional metadata
    email = Column(String(255), nullable=True, index=True)
    provider_metadata = Column(
        JSON, nullable=True
    )  # Provider-specific data (e.g., GitHub username, avatar URL)

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    updated_at = Column(DateTime(timezone=True), nullable=True, onupdate=func.now())

    # Relationships
    user = relationship("User", back_populates="auth_identities")

    __table_args__ = (
        UniqueConstraint(
            "provider", "provider_user_id", name="uq_auth_identity_provider_user"
        ),
        Index("ix_auth_identities_user_provider", user_id, provider),
    )


class WebAuthnCredential(Base):
    """WebAuthn credential (docs/zero-tap-signin/PLAN.md).

    General passkey storage; the first consumer is Android Restore Credentials
    (silent re-sign-in after device migration). Discoverable-credential flow:
    the assertion's userHandle (users.webauthn_user_handle) identifies the
    account, so credential_id only needs to be globally unique, not scoped.

    sign_count is stored and logged on regression but never enforced — restore
    credentials legitimately assert from cloned backups (PLAN.md decision).
    """

    __tablename__ = "webauthn_credentials"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )

    # Raw credential ID bytes as minted by the authenticator (globally unique).
    credential_id = Column(LargeBinary, nullable=False, unique=True, index=True)
    # COSE public key bytes, verbatim from registration.
    public_key = Column(LargeBinary, nullable=False)
    sign_count = Column(BigInteger, nullable=False, default=0)
    # Authenticator transports from registration (e.g. ["internal", "hybrid"]).
    transports = Column(ARRAY(String), nullable=True)

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    last_used_at = Column(DateTime(timezone=True), nullable=True)

    # passive_deletes: let the DB's ON DELETE CASCADE do the work instead of
    # the ORM nulling user_id first (which violates NOT NULL).
    user = relationship(
        "User",
        backref=backref(
            "webauthn_credentials",
            cascade="all, delete-orphan",
            passive_deletes=True,
        ),
    )


class EmailVerificationToken(Base):
    """Email verification token for verifying user email addresses."""

    __tablename__ = "email_verification_tokens"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    token_hash = Column(String(255), nullable=False, unique=True, index=True)
    # Short numeric OTP for the native verify flow (§3.4); URL-token rows leave it NULL.
    otp_code = Column(String(6), nullable=True, index=True)
    email = Column(String(255), nullable=False)  # Email being verified
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
    used_at = Column(DateTime(timezone=True), nullable=True)

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationships
    user = relationship("User", back_populates="email_verification_tokens")


class PasswordResetToken(Base):
    """Password reset token for resetting user passwords."""

    __tablename__ = "password_reset_tokens"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    token_hash = Column(String(255), nullable=False, unique=True, index=True)
    # Short numeric OTP for the native reset flow (§3.4); URL-token rows leave it NULL.
    otp_code = Column(String(6), nullable=True, index=True)
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
    used_at = Column(DateTime(timezone=True), nullable=True)

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationships
    user = relationship("User", back_populates="password_reset_tokens")


class Post(Base):
    """User-created post with art metadata."""

    __tablename__ = "posts"

    id = Column(Integer, primary_key=True, autoincrement=True, index=True)
    storage_key = Column(
        UUID(as_uuid=True), unique=True, nullable=False, index=True
    )  # UUID used for vault lookup
    storage_shard = Column(
        String(8), nullable=True
    )  # Pre-computed folder path: "8c/4f/2a" derived from SHA-256(storage_key)
    public_sqid = Column(
        String(16), unique=True, nullable=True, index=True
    )  # Sqids-encoded public ID (set after insert)
    # "artwork" posts contain an artwork asset; "playlist" posts contain ordered references
    # to other posts via playlist_items.
    kind = Column(String(20), nullable=False, default="artwork")
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)

    # Content
    title = Column(String(128), nullable=False)
    description = Column(Text, nullable=True)
    hashtags = Column(ARRAY(String), nullable=False, default=list)
    # Moderator-owned subset of `hashtags` (invariant: mod_hashtags ⊆ hashtags).
    # Only moderators may add/remove these; artist edits preserve them.
    mod_hashtags = Column(ARRAY(String), nullable=False, default=list)

    # Art metadata
    # NOTE: These are nullable to allow kind="playlist" rows in this table.
    # DEPRECATED: art_url will be retired in favor of storage_shard. New code should use
    # vault.get_artwork_url(storage_key, extension, storage_shard=storage_shard)
    art_url = Column(String(1000), nullable=True)
    width = Column(Integer, nullable=True, index=True)  # Canvas width in pixels
    height = Column(Integer, nullable=True, index=True)  # Canvas height in pixels
    base = Column(Integer, nullable=True, index=True)  # min(width, height)
    size = Column(Integer, nullable=True, index=True)  # max(width, height)
    frame_count = Column(
        Integer, nullable=False, default=1
    )  # Number of animation frames
    min_frame_duration_ms = Column(
        Integer, nullable=True
    )  # Minimum non-zero frame duration (ms), NULL for static
    max_frame_duration_ms = Column(
        Integer, nullable=True
    )  # Maximum frame duration (ms), NULL for static
    # Clamped loop duration (ms), NULL for static. Per frame, a missing or
    # <=10ms stored delay counts as 100ms; a total <=30ms is stored as 30ms
    # (policy pinned in message 0010 — matches app-side playback clamping,
    # deliberately NOT the raw sum requested in message 0008 §3).
    total_duration_ms = Column(Integer, nullable=True)
    unique_colors = Column(
        Integer, nullable=True
    )  # Max unique colors in any single frame
    transparency_meta = Column(
        Boolean, nullable=False, default=False
    )  # File metadata claims transparency capability
    alpha_meta = Column(
        Boolean, nullable=False, default=False
    )  # File metadata claims alpha channel
    transparency_actual = Column(
        Boolean, nullable=False, default=False
    )  # True if any pixel anywhere has alpha != 255
    alpha_actual = Column(
        Boolean, nullable=False, default=False
    )  # True if any pixel anywhere has alpha not in {0, 255}
    hash = Column(
        String(64), nullable=True
    )  # SHA256 hash of the artwork bytes (dedupe + mismatch detection)
    # Note: Uniqueness is enforced via partial index uq_posts_hash_active
    # (only for non-deleted posts)
    # Visibility & moderation
    visible = Column(Boolean, nullable=False, default=True, index=True)
    hidden_by_user = Column(Boolean, nullable=False, default=False)
    hidden_by_mod = Column(Boolean, nullable=False, default=False, index=True)
    non_conformant = Column(Boolean, nullable=False, default=False, index=True)
    public_visibility = Column(
        Boolean, nullable=False, default=False, index=True
    )  # Controls visibility in Recent Artworks, search, etc.

    # User deletion (soft delete with scheduled hard delete)
    deleted_by_user = Column(Boolean, nullable=False, default=False, index=True)
    deleted_by_user_date = Column(
        DateTime(timezone=True), nullable=True, index=True
    )  # When user deleted (for 7-day cleanup)

    # Promotion
    promoted = Column(Boolean, nullable=False, default=False, index=True)
    promoted_category = Column(
        String(50), nullable=True
    )  # frontpage, editor-pick, weekly-pack
    # When a moderator last promoted the post (docs/promoted-feed-order/).
    # Stamped on every promote, cleared on demote; pre-existing promoted rows
    # were grandfathered to created_at. Always read via promoted_order_key().
    promoted_at = Column(DateTime(timezone=True), nullable=True)

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    updated_at = Column(DateTime(timezone=True), nullable=True, onupdate=func.now())

    # Modified-at timestamps (required by player protocol)
    metadata_modified_at = Column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        index=True,
    )
    artwork_modified_at = Column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        index=True,
    )

    # Feed position (docs/feed-bump/): when the post was last placed at the
    # top of the date-sorted feeds. Equals created_at until a bump (replace
    # with bump=true, or a moderator approval that owes one). Always read via
    # feed_order_key(). created_at stays the "posted on" date.
    listed_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    # Bump owed at the next moderator approval: 'first' (never approved yet)
    # or 'replace' (an untrusted owner's replacement asked for a bump). NULL =
    # approval doesn't bump. Consumed and cleared by approve-public (D11/D12).
    pending_listing = Column(String(8), nullable=True)

    # Display timing (milliseconds)
    dwell_time_ms = Column(Integer, nullable=False, default=30000)

    # Denormalized lifetime Artwork Views (deduped, non-author; docs/artwork-views/
    # D11): incremented by write_view_event on accepted Views, recomputed exactly
    # by the nightly rollup. The single source every display surface reads.
    view_count = Column(Integer, nullable=False, default=0, server_default=text("0"))

    # Denormalized lifetime Impressions (playback exposure, undeduped;
    # docs/artwork-views/ D17): incremented by write_view_event on accepted
    # Impressions, recomputed exactly by the nightly rollup. Never summed
    # with view_count.
    impression_count = Column(
        Integer, nullable=False, default=0, server_default=text("0")
    )

    # Optional attached .mkpx layers file (docs/mkpx-upload/). Stored at
    # {vault}/mkpx/{storage_shard}/{storage_key}.mkpx; both NULL when absent.
    mkpx_file_bytes = Column(Integer, nullable=True)
    mkpx_attached_at = Column(DateTime(timezone=True), nullable=True)

    # License (Creative Commons)
    license_id = Column(
        Integer,
        ForeignKey("licenses.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )

    # Provenance (docs/artwork-provenance/PLAN.md §3): client-declared, NULL =
    # unknown (never coerced to a default). Valid values live in
    # utils/provenance.py, app-level like Post.kind — no DB enum.
    upload_channel = Column(String(16), nullable=True)  # 'web' | 'app' | 'api'
    creation_method = Column(String(32), nullable=True)
    # Whitelisted declared keys + server-reserved "_server" zone; see PLAN §3.4.
    source_details = Column(JSONB, nullable=True)
    # Remix permission (ADR 0003). Evaluated at publish time only; existing
    # Lineage Links are never invalidated by later flips (ADR 0002).
    remixable = Column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )

    # Relationships
    owner = relationship("User", back_populates="posts", foreign_keys=[owner_id])
    license = relationship("License", back_populates="posts", foreign_keys=[license_id])
    comments = relationship(
        "Comment", back_populates="post", cascade="all, delete-orphan"
    )
    reactions = relationship(
        "Reaction", back_populates="post", cascade="all, delete-orphan"
    )
    admin_notes = relationship(
        "AdminNote", back_populates="post", cascade="all, delete-orphan"
    )
    files = relationship(
        "PostFile",
        back_populates="post",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    # Lineage (docs/artwork-provenance/PLAN.md): links where this post is the
    # Child (its Parents, declaration order) / the Parent (its Children).
    # passive_deletes: the DB's ON DELETE CASCADE / SET NULL rules govern.
    parent_links = relationship(
        "PostLineage",
        foreign_keys="PostLineage.child_post_id",
        order_by="PostLineage.position",
        back_populates="child",
        passive_deletes=True,
    )
    child_links = relationship(
        "PostLineage",
        foreign_keys="PostLineage.parent_post_id",
        back_populates="parent",
        passive_deletes=True,
    )

    __table_args__ = (
        Index("ix_posts_hashtags", "hashtags", postgresql_using="gin"),
        Index("ix_posts_owner_created", owner_id, created_at.desc()),
        Index("ix_posts_non_conformant_created", non_conformant, created_at.desc()),
        Index("ix_posts_promoted_promoted_at", promoted, promoted_at.desc()),
        Index("ix_posts_listed_at", listed_at.desc(), text("id DESC")),
    )

    @classmethod
    def feed_order_key(cls):
        """Sort expression for the date-sorted feeds: newest listing first.

        Every non-promoted date sort — /post, /post/recent, hashtags,
        following, children, search, and the players' query_posts — uses this
        one expression so web, app and players agree (docs/feed-bump/ D3).
        """
        return cls.listed_at

    @classmethod
    def promoted_order_key(cls):
        """Sort expression for promoted surfaces: newest promotion first.

        Falls back to created_at so a promoted row that somehow lacks a stamp
        can never break a keyset (NULL comparisons would drop it silently).
        Shared by /feed/promoted, /posts?promoted=true and the players'
        ``promoted`` channel — keep them on this one expression.
        """
        return func.coalesce(cls.promoted_at, cls.created_at)

    @property
    def promoted_sort_at(self):
        """Python twin of promoted_order_key() for payloads: None unless promoted."""
        if not self.promoted:
            return None
        return self.promoted_at or self.created_at

    @property
    def has_mkpx(self) -> bool:
        """Whether an .mkpx layers file is attached (schemas.Post reads this)."""
        return self.mkpx_file_bytes is not None


@event.listens_for(Post, "before_insert")
def _post_listed_at_follows_created_at(mapper, connection, target) -> None:
    """A post inserted with an explicit created_at is listed at that time.

    Without one, both columns take the same server-side now() (one
    transaction timestamp), so listed_at == created_at either way.
    """
    if target.listed_at is None and target.created_at is not None:
        target.listed_at = target.created_at


class PostLineage(Base):
    """Lineage Link: one row = one Child→Parent edge (both directions of the
    same fact — never store the reverse).

    Immutable once created except moderator severing (ADR 0002). parent_sqid
    snapshots the Parent's public sqid so the link survives parent hard-delete
    as a tombstone ("Remix of a deleted artwork"); child hard-delete cascades
    the row away. See docs/artwork-provenance/PLAN.md §3.2.
    """

    __tablename__ = "post_lineage"

    id = Column(Integer, primary_key=True, autoincrement=True)
    child_post_id = Column(
        Integer, ForeignKey("posts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    parent_post_id = Column(
        Integer, ForeignKey("posts.id", ondelete="SET NULL"), nullable=True, index=True
    )
    parent_sqid = Column(String(16), nullable=False)
    position = Column(SmallInteger, nullable=False)  # declaration order, 0-based
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    child = relationship(
        "Post", foreign_keys=[child_post_id], back_populates="parent_links"
    )
    parent = relationship(
        "Post", foreign_keys=[parent_post_id], back_populates="child_links"
    )

    __table_args__ = (
        UniqueConstraint(
            "child_post_id", "parent_sqid", name="uq_post_lineage_child_parent_sqid"
        ),
    )


class PostFile(Base):
    """File variant for a post (one row per format per post)."""

    __tablename__ = "post_files"

    id = Column(Integer, primary_key=True, autoincrement=True)
    post_id = Column(
        Integer, ForeignKey("posts.id", ondelete="CASCADE"), nullable=False
    )
    format = Column(String(10), nullable=False)  # "png", "gif", "webp", "bmp"
    file_bytes = Column(Integer, nullable=False)
    is_native = Column(Boolean, nullable=False, default=False)

    post = relationship("Post", back_populates="files")

    __table_args__ = (
        UniqueConstraint("post_id", "format", name="uq_post_files_post_format"),
        Index("ix_post_files_post_id", post_id),
        Index("ix_post_files_format_bytes", format, file_bytes),
    )


class PlaylistPost(Base):
    """Playlist post marker table (1:1 with posts rows where kind='playlist')."""

    __tablename__ = "playlist_posts"

    post_id = Column(
        Integer, ForeignKey("posts.id", ondelete="CASCADE"), primary_key=True
    )
    legacy_playlist_id = Column(
        UUID(as_uuid=True), unique=True, nullable=True, index=True
    )

    # Relationships
    post = relationship("Post", backref="playlist_post", foreign_keys=[post_id])


class PlaylistItem(Base):
    """Ordered playlist items referencing artwork posts (and optionally dwell overrides)."""

    __tablename__ = "playlist_items"

    id = Column(Integer, primary_key=True, autoincrement=True)
    playlist_post_id = Column(
        Integer, ForeignKey("posts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    artwork_post_id = Column(
        Integer, ForeignKey("posts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    position = Column(Integer, nullable=False)
    dwell_time_ms = Column(Integer, nullable=False, default=30000)
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationships
    playlist_post = relationship("Post", foreign_keys=[playlist_post_id])
    artwork_post = relationship("Post", foreign_keys=[artwork_post_id])

    __table_args__ = (
        UniqueConstraint(
            "playlist_post_id", "position", name="uq_playlist_items_playlist_position"
        ),
        Index("ix_playlist_items_playlist_position", playlist_post_id, position),
    )


class Comment(Base):
    """Comment on a post, supporting two-level nesting."""

    __tablename__ = "comments"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    post_id = Column(Integer, ForeignKey("posts.id"), nullable=False, index=True)
    author_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    author_ip = Column(String(45), nullable=True, index=True)  # For anonymous users
    parent_id = Column(
        UUID(as_uuid=True), ForeignKey("comments.id"), nullable=True, index=True
    )

    depth = Column(Integer, nullable=False, default=0)  # 0 = top-level, max 2
    body = Column(Text, nullable=False)

    # Moderation
    hidden_by_mod = Column(Boolean, nullable=False, default=False, index=True)
    deleted_by_owner = Column(Boolean, nullable=False, default=False)
    deleted_by_mod = Column(Boolean, nullable=False, default=False)
    # Body as it was before deletion tombstoned it; mod-visible only.
    # NULL once purged (PII/illegal content) or for pre-2026-07 deletions.
    original_body = Column(Text, nullable=True)

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    updated_at = Column(DateTime(timezone=True), nullable=True, onupdate=func.now())

    # Relationships
    post = relationship("Post", back_populates="comments")
    author = relationship("User", back_populates="comments", foreign_keys=[author_id])
    parent = relationship("Comment", remote_side=[id], backref="replies")
    likes = relationship(
        "CommentLike",
        back_populates="comment",
        cascade="all, delete-orphan",
        lazy="select",
    )

    __table_args__ = (Index("ix_comments_post_created", post_id, created_at.desc()),)


class Playlist(Base):
    """Curated collection of posts."""

    __tablename__ = "playlists"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)

    title = Column(String(200), nullable=False)
    description = Column(Text, nullable=True)
    post_ids = Column(ARRAY(Integer), nullable=False, default=list)

    # Visibility
    visible = Column(Boolean, nullable=False, default=True, index=True)
    hidden_by_user = Column(Boolean, nullable=False, default=False)
    hidden_by_mod = Column(Boolean, nullable=False, default=False, index=True)

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    updated_at = Column(DateTime(timezone=True), nullable=True, onupdate=func.now())

    # Relationships
    owner = relationship("User", back_populates="playlists")


# ============================================================================
# SOCIAL FEATURES
# ============================================================================


class Reaction(Base):
    """Emoji reaction to a post."""

    __tablename__ = "reactions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    post_id = Column(Integer, ForeignKey("posts.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    user_ip = Column(String(45), nullable=True, index=True)  # For anonymous users
    emoji = Column(String(20), nullable=False)

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationships
    post = relationship("Post", back_populates="reactions")
    user = relationship("User", foreign_keys=[user_id], lazy="select")

    __table_args__ = (
        # Note: Unique constraints handled by partial indexes in migration
        # to support both user_id and user_ip cases
        Index("ix_reactions_post_emoji", post_id, emoji),
    )


class CommentLike(Base):
    """Like on a comment (authenticated users only)."""

    __tablename__ = "comment_likes"

    id = Column(Integer, primary_key=True, autoincrement=True)
    comment_id = Column(
        UUID(as_uuid=True),
        ForeignKey("comments.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    comment = relationship("Comment", back_populates="likes")
    user = relationship("User", foreign_keys=[user_id], lazy="select")

    __table_args__ = (
        UniqueConstraint("comment_id", "user_id", name="uq_comment_likes_comment_user"),
    )


class Follow(Base):
    """User following relationship."""

    __tablename__ = "follows"

    id = Column(Integer, primary_key=True, autoincrement=True)
    follower_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    following_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    __table_args__ = (
        UniqueConstraint(
            "follower_id", "following_id", name="uq_follow_follower_following"
        ),
        Index("ix_follows_following_created", following_id, created_at.desc()),
    )


class UserBlock(Base):
    """User block relationship (docs/ugc-safety/ D1).

    One-way visibility filtering (blocker no longer sees blocked's content on
    list surfaces) + symmetric interaction prevention (either direction blocks
    comment/reaction/like/follow between the pair).
    """

    __tablename__ = "user_blocks"

    id = Column(Integer, primary_key=True, autoincrement=True)
    blocker_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    blocked_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint("blocker_id", "blocked_id", name="uq_user_blocks_pair"),
    )


class CategoryFollow(Base):
    """User following a category (e.g., daily's-best)."""

    __tablename__ = "category_follows"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    category = Column(String(50), nullable=False, index=True)  # e.g., "daily's-best"

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    __table_args__ = (
        UniqueConstraint(
            "user_id", "category", name="uq_category_follow_user_category"
        ),
        Index("ix_category_follows_category_created", category, created_at.desc()),
    )


# ============================================================================
# BADGES & REPUTATION
# ============================================================================


class BadgeDefinition(Base):
    """Definition of available badges with metadata."""

    __tablename__ = "badge_definitions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    badge = Column(String(50), unique=True, nullable=False, index=True)
    label = Column(String(100), nullable=False)
    description = Column(Text, nullable=True)
    icon_url_64 = Column(String(500), nullable=False)  # 64x64 icon URL
    icon_url_16 = Column(String(500), nullable=True)  # 16x16 icon URL (for tag badges)
    is_tag_badge = Column(
        Boolean, nullable=False, default=False
    )  # If true, displayed under username

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class BadgeGrant(Base):
    """Badge awarded to a user."""

    __tablename__ = "badge_grants"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    badge = Column(
        String(50), nullable=False
    )  # e.g., "early-adopter", "top-contributor"

    granted_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationships
    user = relationship("User", back_populates="badges")

    __table_args__ = (
        UniqueConstraint("user_id", "badge", name="uq_badge_grant_user_badge"),
    )


class UserHighlight(Base):
    """User's highlighted/featured posts displayed on profile."""

    __tablename__ = "user_highlights"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    post_id = Column(
        Integer, ForeignKey("posts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    position = Column(Integer, nullable=False)  # Display order (0-based)

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    # Relationships
    user = relationship("User", back_populates="highlights")
    post = relationship("Post")

    __table_args__ = (
        UniqueConstraint("user_id", "post_id", name="uq_user_highlights_user_post"),
        UniqueConstraint(
            "user_id", "position", name="uq_user_highlights_user_position"
        ),
        Index("ix_user_highlights_user_position", user_id, position),
    )


class ReputationHistory(Base):
    """History of reputation changes."""

    __tablename__ = "reputation_history"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    delta = Column(Integer, nullable=False)
    reason = Column(String(200), nullable=True)

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationships
    user = relationship("User", back_populates="reputation_history")


# ============================================================================
# MODERATION
# ============================================================================


class Report(Base):
    """User-submitted report for content moderation."""

    __tablename__ = "reports"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    # Nullable: anonymous (logged-out) reports are allowed (docs/ugc-safety/ D2)
    reporter_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    # Client IP, stored ONLY for anonymous reports (D24); nulled after 30 days
    # by cleanup_report_ips. Never exposed outside moderator tooling.
    reporter_ip = Column(String(45), nullable=True)

    target_type = Column(String(20), nullable=False, index=True)  # user, post, comment
    target_id = Column(
        String(50), nullable=False, index=True
    )  # post -> int id, comment -> UUID, user -> public_sqid (D9)

    reason_code = Column(String(50), nullable=False)  # docs/ugc-safety/ D3 set
    notes = Column(Text, nullable=True)  # reporter's text; immutable after create
    mod_notes = Column(Text, nullable=True)  # moderator notes (D25)

    status = Column(
        String(20), nullable=False, default="open", index=True
    )  # open, triaged, resolved
    action_taken = Column(String(20), nullable=True)  # hide, delete, ban, none

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    updated_at = Column(DateTime(timezone=True), nullable=True, onupdate=func.now())

    __table_args__ = (
        Index("ix_reports_status_created", status, created_at.desc()),
        Index("ix_reports_target", target_type, target_id),
    )


class AdminNote(Base):
    """Internal admin note on a post."""

    __tablename__ = "admin_notes"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    post_id = Column(Integer, ForeignKey("posts.id"), nullable=False, index=True)
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    note = Column(Text, nullable=False)

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationships
    post = relationship("Post", back_populates="admin_notes")


class Violation(Base):
    """User violation record for moderation tracking."""

    __tablename__ = "violations"

    id = Column(Integer, primary_key=True, autoincrement=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    moderator_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    reason = Column(Text, nullable=False)  # Min 8 chars enforced at API level

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationships
    user = relationship("User", foreign_keys=[user_id], backref="violations")
    moderator = relationship("User", foreign_keys=[moderator_id])

    __table_args__ = (Index("ix_violations_user_created", user_id, created_at.desc()),)


# ============================================================================
# PLAYERS & AUTH
# ============================================================================


class Player(Base):
    """Physical or virtual player that displays artworks."""

    __tablename__ = "players"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    player_key = Column(
        UUID(as_uuid=True), unique=True, nullable=False, default=uuid.uuid4, index=True
    )

    # Owner (nullable until registered)
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)

    # Player identification
    name = Column(String(100), nullable=True)
    device_model = Column(String(100), nullable=True)
    firmware_version = Column(String(50), nullable=True)

    # Registration state
    registration_status = Column(
        String(20), nullable=False, default="pending"
    )  # pending, registered
    registration_code = Column(String(6), unique=True, nullable=True, index=True)
    registration_code_expires_at = Column(DateTime(timezone=True), nullable=True)
    registered_at = Column(DateTime(timezone=True), nullable=True)

    # Connection state (updated via MQTT status messages)
    connection_status = Column(
        String(20), nullable=False, default="offline"
    )  # offline, online
    last_seen_at = Column(DateTime(timezone=True), nullable=True)

    # Current state (for UI display - player manages its own queue internally)
    current_post_id = Column(Integer, ForeignKey("posts.id"), nullable=True)

    # Optional capabilities (declared by player on connect, retained MQTT topic)
    capabilities = Column(JSON, nullable=True)
    capabilities_updated_at = Column(DateTime(timezone=True), nullable=True)

    # Reported optional state (player publishes when changed, retained MQTT topic)
    is_paused = Column(Boolean, nullable=True)
    brightness = Column(SmallInteger, nullable=True)
    rotation = Column(SmallInteger, nullable=True)
    mirror = Column(String(16), nullable=True)
    state_updated_at = Column(DateTime(timezone=True), nullable=True)

    # Certificate tracking
    cert_serial_number = Column(String(100), nullable=True, unique=True, index=True)
    cert_issued_at = Column(DateTime(timezone=True), nullable=True)
    cert_expires_at = Column(DateTime(timezone=True), nullable=True)
    cert_pem = Column(Text, nullable=True)  # Client certificate PEM
    key_pem = Column(Text, nullable=True)  # Private key PEM

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    updated_at = Column(DateTime(timezone=True), nullable=True, onupdate=func.now())

    # Relationships
    owner = relationship("User", back_populates="players")
    current_post = relationship("Post", foreign_keys=[current_post_id])
    tokens = relationship(
        "PlayerToken", back_populates="player", cascade="all, delete-orphan"
    )

    @property
    def https_active(self) -> bool:
        """True when the player has no MQTT session but used its HTTPS API
        token recently (see ``HTTPS_ACTIVE_WINDOW``).

        Display-only liveness for HTTPS players, which have no connection to
        observe. Never implies the player can receive commands — that is
        ``connection_status == "online"``.
        """
        from .services.player_tokens import HTTPS_ACTIVE_WINDOW

        if self.connection_status == "online":
            return False
        cutoff = datetime.now(timezone.utc) - HTTPS_ACTIVE_WINDOW
        return any(
            not t.revoked and t.last_used_at is not None and t.last_used_at >= cutoff
            for t in self.tokens
        )


class PlayerCommandLog(Base):
    """Log of commands sent to players.

    Command types:
    - swap_next: Show next artwork
    - swap_back: Show previous artwork
    - show_artwork: Show specific artwork
    - add_device: Device registered to user (logged at registration time)
    - remove_device: Device removed by user (logged at deletion time)
    """

    __tablename__ = "player_command_logs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # Nullable to preserve logs when player is deleted (SET NULL on delete)
    player_id = Column(
        UUID(as_uuid=True),
        ForeignKey("players.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    command_type = Column(String(50), nullable=False)
    payload = Column(JSON, nullable=True)  # Command-specific data

    # Ack tracking (set when player publishes to .../command/ack)
    ack_status = Column(String(20), nullable=True)  # ok, error, unsupported, timeout
    acked_at = Column(DateTime(timezone=True), nullable=True)

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationship (optional since player_id can be null)
    player = relationship("Player", backref="command_logs")


class PlayerToken(Base):
    """Opaque bearer token authenticating a player over the HTTPS player API.

    Distinct from user JWTs: the token resolves directly to a registered
    Player, and reactions/views are attributed to that player's owner. Stored
    only as a SHA-256 hash (the plaintext is shown once at issuance). Revocable
    independently of the player's MQTT client certificate.
    """

    __tablename__ = "player_tokens"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    player_id = Column(
        UUID(as_uuid=True),
        ForeignKey("players.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    token_hash = Column(String(64), nullable=False, unique=True, index=True)
    # First chars of the plaintext (e.g. "mpx_live_7Qf") for display/audit only.
    prefix = Column(String(16), nullable=True)
    last_used_at = Column(DateTime(timezone=True), nullable=True)
    # NULL = long-lived device credential (revocable any time).
    expires_at = Column(DateTime(timezone=True), nullable=True)
    revoked = Column(Boolean, nullable=False, default=False, index=True)
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    player = relationship("Player", back_populates="tokens")


# ============================================================================
# SYSTEM
# ============================================================================


class AuditLog(Base):
    """Audit log for admin actions."""

    __tablename__ = "audit_logs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    actor_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)

    action = Column(String(100), nullable=False, index=True)
    target_type = Column(String(20), nullable=True)
    target_id = Column(
        String(50), nullable=True, index=True
    )  # String to support both UUID and integer IDs

    reason_code = Column(
        String(50), nullable=True
    )  # e.g., "spam", "abuse", "copyright", "other"
    note = Column(Text, nullable=True)  # Additional context/notes

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    __table_args__ = (
        Index("ix_audit_logs_actor_created", actor_id, created_at.desc()),
    )


# ============================================================================
# VIEW TRACKING & STATISTICS
# ============================================================================


class ViewEvent(Base):
    """Raw view event for tracking artwork views."""

    __tablename__ = "view_events"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    post_id = Column(
        Integer, ForeignKey("posts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    viewer_user_id = Column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )

    # Viewer identification (for unique viewer tracking)
    viewer_ip_hash = Column(String(64), nullable=False)  # SHA256 hash of IP address

    # Geographic data
    country_code = Column(
        String(2), nullable=True, index=True
    )  # ISO 3166-1 alpha-2 (e.g., "US", "BR")

    # Device & source information
    device_type = Column(
        String(20), nullable=False, index=True
    )  # desktop, mobile, tablet, player
    view_source = Column(String(20), nullable=False)  # web, api, widget, player
    view_type = Column(
        String(20), nullable=False, index=True
    )  # intentional, listing, search, widget

    # Additional metadata
    user_agent_hash = Column(String(64), nullable=True)  # For device fingerprinting
    referrer_domain = Column(String(255), nullable=True)  # Extracted referrer domain

    # Player-specific context (nullable for web views)
    player_id = Column(
        UUID(as_uuid=True),
        ForeignKey("players.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )  # Player that submitted this view
    local_datetime = Column(
        String(50), nullable=True
    )  # Player's local datetime as ISO string (e.g., "2025-12-22T14:30:00-05:00")
    local_timezone = Column(
        String(50), nullable=True
    )  # Player's IANA timezone (e.g., "America/New_York"). Future: proper timezone support.
    play_order = Column(
        Integer, nullable=True
    )  # Play order mode: 0=server, 1=created_at, 2=random
    channel = Column(
        String(20), nullable=True, index=True
    )  # Channel being played: all, promoted, user, by_user, artwork, hashtag
    channel_context = Column(
        String(100), nullable=True
    )  # Context for channel (user_sqid for by_user, hashtag for hashtag channel)

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationships
    post = relationship(
        "Post",
        backref=backref("view_events", passive_deletes=True),
        passive_deletes=True,
    )
    player = relationship(
        "Player",
        backref=backref("view_events", passive_deletes=True),
        passive_deletes=True,
    )

    __table_args__ = (Index("ix_view_events_post_created", post_id, created_at.desc()),)


class PostImpressionUser(Base):
    """One member whose screens showed one artwork (docs/impression-list/).

    Backs the "Displayed on" list opened from the 📺 number: one row per
    (artwork, member), upserted for every accepted Impression that has a
    member behind it (a Player's owner, or a signed-in Web Player / app
    user). Deliberately coarse: calendar days, never times (L3), and device
    models, never Player names or ids (L2). Forgotten 90 days after the last
    showing (L4, `cleanup_expired_impression_users`).
    """

    __tablename__ = "post_impression_users"

    id = Column(Integer, primary_key=True, autoincrement=True)
    post_id = Column(
        Integer, ForeignKey("posts.id", ondelete="CASCADE"), nullable=False
    )
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # Running total of showings since the row was created.
    shown_count = Column(Integer, nullable=False, default=1, server_default=text("1"))
    # UTC calendar days.
    first_shown_on = Column(Date, nullable=False)
    last_shown_on = Column(Date, nullable=False, index=True)
    # Where it was shown: distinct Player device models (snapshotted when the
    # showing was recorded), plus whether the Web Player / the app showed it.
    device_models = Column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    web_player = Column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    app = Column(Boolean, nullable=False, default=False, server_default=text("false"))

    user = relationship("User", passive_deletes=True)

    __table_args__ = (
        UniqueConstraint("post_id", "user_id", name="uq_post_impression_users"),
        Index(
            "ix_post_impression_users_post_last",
            post_id,
            last_shown_on.desc(),
            id.desc(),
        ),
    )


class PostStatsDaily(Base):
    """Daily aggregated statistics for a post (permanent storage)."""

    __tablename__ = "post_stats_daily"

    id = Column(Integer, primary_key=True, autoincrement=True)
    post_id = Column(
        Integer, ForeignKey("posts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    date = Column(Date, nullable=False, index=True)

    # Aggregated counts. Since the views redesign (docs/artwork-views/), for
    # newly-written rows total_views counts deduped Artwork Views (== that
    # day's unique_viewers by construction) and total_impressions counts
    # playback exposure; rows written before the redesign hold the old mixed
    # semantics (read via services/view_metrics.py breakdown helpers).
    total_views = Column(Integer, nullable=False, default=0)
    unique_viewers = Column(Integer, nullable=False, default=0)
    total_impressions = Column(
        Integer, nullable=False, default=0, server_default=text("0")
    )

    # Breakdown by dimension (stored as JSONB for flexibility)
    views_by_country = Column(
        JSON, nullable=False, default=dict
    )  # {"US": 50, "BR": 30, ...}
    views_by_device = Column(
        JSON, nullable=False, default=dict
    )  # {"desktop": 40, "mobile": 35, ...}
    views_by_type = Column(
        JSON, nullable=False, default=dict
    )  # {"view": 60, "impression": 15}; legacy rows: intentional/listing/search/widget

    # Authenticated-only aggregates (for 30-day stats)
    total_views_authenticated = Column(Integer, nullable=False, default=0)
    unique_viewers_authenticated = Column(Integer, nullable=False, default=0)
    total_impressions_authenticated = Column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    views_by_country_authenticated = Column(JSON, nullable=False, default=dict)
    views_by_device_authenticated = Column(JSON, nullable=False, default=dict)
    views_by_type_authenticated = Column(JSON, nullable=False, default=dict)

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    # Relationships
    post = relationship(
        "Post",
        backref=backref("stats_daily", passive_deletes=True),
        passive_deletes=True,
    )

    __table_args__ = (
        UniqueConstraint("post_id", "date", name="uq_post_stats_daily_post_date"),
        Index("ix_post_stats_daily_post_date", post_id, date),
    )


class RollupWatermark(Base):
    """High-water mark for event rollups (docs/artwork-views/ D10).

    One row per pipeline (name is the pipeline key, e.g. "view_events").
    value_date is the last UTC calendar day fully rolled into the daily
    aggregate tables. Readers stitch: daily rows for dates <= value_date,
    raw events for later days — rolled-but-retained raw rows are therefore
    never double-counted, and there is exactly one boundary, owned by the
    rollup that advances it.
    """

    __tablename__ = "rollup_watermarks"

    name = Column(String(64), primary_key=True)
    value_date = Column(Date, nullable=False)
    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class DownloadStatsDaily(Base):
    """Daily per-artwork download counts, rolled up from the Caddy vault access log.

    Populated by app.tasks.rollup_download_stats (runs daily). One row per
    (post_id, date). `downloads_human` and `downloads_bot` are split via the
    UA classifier in app.utils.bot_detection so the dashboard can show human
    downloads by default with a toggle to include bots.
    """

    __tablename__ = "download_stats_daily"

    id = Column(Integer, primary_key=True, autoincrement=True)
    post_id = Column(
        Integer, ForeignKey("posts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    date = Column(Date, nullable=False, index=True)

    downloads_human = Column(Integer, nullable=False, default=0)
    downloads_bot = Column(Integer, nullable=False, default=0)

    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    post = relationship(
        "Post",
        backref=backref("download_stats_daily", passive_deletes=True),
        passive_deletes=True,
    )

    __table_args__ = (
        UniqueConstraint("post_id", "date", name="uq_download_stats_daily_post_date"),
        Index("ix_download_stats_daily_post_date", post_id, date),
    )


class VaultShardingStatsDaily(Base):
    """Daily vault downloads split by sharding scheme (resharding migration).

    Instrumentation for the vault resharding migration
    (docs/vault-resharding/): the retirement of legacy 3-level paths is gated
    on this table showing zero non-bot level-3 downloads for 14+ consecutive
    liveness-valid days.

    Two kinds of rows, distinguished by post_id:
    - Aggregate rows (post_id IS NULL): one per (date, asset_class,
      shard_level), upserted EVERY day including all-zero days — a missing
      day means "rollup did not run", never "quiet day". Feeds the trend
      chart and the retirement streak.
    - Per-post rows (post_id set): written only for level-3 artwork hits;
      feeds the "legacy stragglers" drill-down.

    Counting semantics differ deliberately from DownloadStatsDaily:
    GET/HEAD with status 200/206/304 all count as downloads (a 304
    revalidation is a live reference to the URL), and 404s are counted in
    `misses` on aggregate rows (a level-3 404 during the dual window signals
    a dual-delete/copy bug; after retirement it confirms residual demand).
    """

    __tablename__ = "vault_sharding_stats_daily"

    id = Column(Integer, primary_key=True, autoincrement=True)
    date = Column(Date, nullable=False, index=True)
    asset_class = Column(String(16), nullable=False)  # artwork | avatar | blog_image
    shard_level = Column(SmallInteger, nullable=False)  # 2 | 3
    post_id = Column(
        Integer, ForeignKey("posts.id", ondelete="CASCADE"), nullable=True, index=True
    )

    downloads_human = Column(Integer, nullable=False, default=0)
    downloads_bot = Column(Integer, nullable=False, default=0)
    misses = Column(Integer, nullable=False, default=0)

    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    post = relationship(
        "Post",
        backref=backref("vault_sharding_stats_daily", passive_deletes=True),
        passive_deletes=True,
    )

    __table_args__ = (
        # NULLS NOT DISTINCT so the aggregate rows (post_id IS NULL) also
        # collapse onto a single upsertable row per (date, class, level).
        UniqueConstraint(
            "date",
            "asset_class",
            "shard_level",
            "post_id",
            name="uq_vault_sharding_stats_daily",
            postgresql_nulls_not_distinct=True,
        ),
    )


class PostStatsCache(Base):
    """Cached computed statistics for a post."""

    __tablename__ = "post_stats_cache"

    id = Column(Integer, primary_key=True, autoincrement=True)
    post_id = Column(
        Integer,
        ForeignKey("posts.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )

    # Full computed statistics as JSON
    stats_json = Column(JSON, nullable=False)

    # Timestamps
    computed_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    expires_at = Column(DateTime(timezone=True), nullable=False)

    # Relationships
    post = relationship(
        "Post",
        backref=backref("stats_cache", passive_deletes=True),
        passive_deletes=True,
    )


# ============================================================================
# SITEWIDE METRICS & STATISTICS
# ============================================================================


class SiteEvent(Base):
    """Raw sitewide event for tracking site metrics (7-day retention)."""

    __tablename__ = "site_events"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    event_type = Column(
        String(50), nullable=False, index=True
    )  # page_view, signup, upload, api_call, error
    page_path = Column(String(500), nullable=True)  # /recent, /posts/[id], etc.

    # Visitor identification
    visitor_ip_hash = Column(String(64), nullable=False)  # SHA256 hash of IP address
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )

    # Device & geographic information
    device_type = Column(
        String(20), nullable=False, index=True
    )  # desktop, mobile, tablet
    country_code = Column(String(2), nullable=True, index=True)  # ISO 3166-1 alpha-2
    referrer_domain = Column(String(255), nullable=True)  # Extracted referrer domain

    # Event-specific data (JSON for flexibility)
    event_data = Column(
        JSON, nullable=True
    )  # {endpoint, status_code, error_message, etc.}

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationships
    user = relationship(
        "User",
        backref=backref("site_events", passive_deletes=True),
        passive_deletes=True,
    )

    __table_args__ = (
        Index("ix_site_events_type_created", event_type, created_at.desc()),
        Index("ix_site_events_created", created_at.desc()),
    )


class SiteStatsDaily(Base):
    """Daily aggregated sitewide statistics (permanent storage)."""

    __tablename__ = "site_stats_daily"

    id = Column(Integer, primary_key=True, autoincrement=True)
    date = Column(Date, nullable=False, unique=True)

    # Core metrics
    total_page_views = Column(Integer, nullable=False, default=0)
    unique_visitors = Column(Integer, nullable=False, default=0)
    new_signups = Column(Integer, nullable=False, default=0)
    new_posts = Column(Integer, nullable=False, default=0)
    total_api_calls = Column(Integer, nullable=False, default=0)
    total_errors = Column(Integer, nullable=False, default=0)

    # Breakdown by dimension (stored as JSON for flexibility)
    views_by_page = Column(
        JSON, nullable=False, default=dict
    )  # {"/recent": 500, "/posts": 300, ...}
    views_by_country = Column(
        JSON, nullable=False, default=dict
    )  # {"US": 200, "BR": 150, ...}
    views_by_device = Column(
        JSON, nullable=False, default=dict
    )  # {"desktop": 400, "mobile": 350, ...}
    errors_by_type = Column(
        JSON, nullable=False, default=dict
    )  # {"404": 50, "500": 5, ...}
    top_referrers = Column(
        JSON, nullable=False, default=dict
    )  # {"google.com": 100, "twitter.com": 50, ...}

    # Player view aggregates (from ViewEvent table)
    total_player_views = Column(Integer, nullable=False, default=0)
    active_players = Column(Integer, nullable=False, default=0)
    views_by_player = Column(
        JSON, nullable=False, default=dict
    )  # {"owner_handle / player_name": 500, ...}

    # Authenticated user breakdown
    authenticated_page_views = Column(Integer, nullable=False, default=0)
    authenticated_unique_visitors = Column(Integer, nullable=False, default=0)
    authenticated_views_by_page = Column(
        JSON, nullable=False, default=dict
    )  # {"/recent": 200, ...}
    authenticated_views_by_country = Column(
        JSON, nullable=False, default=dict
    )  # {"US": 100, ...}
    authenticated_views_by_device = Column(
        JSON, nullable=False, default=dict
    )  # {"desktop": 150, ...}
    authenticated_top_referrers = Column(
        JSON, nullable=False, default=dict
    )  # {"google.com": 50, ...}

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (Index("ix_site_stats_daily_date", date),)


# ============================================================================
# BLOG POSTS
# ============================================================================


class BlogPost(Base):
    """Markdown-based blog post."""

    __tablename__ = "blog_posts"

    id = Column(Integer, primary_key=True, autoincrement=True, index=True)
    blog_post_key = Column(
        UUID(as_uuid=True), unique=True, nullable=False, default=uuid.uuid4, index=True
    )  # UUID used for legacy URLs
    public_sqid = Column(
        String(16), unique=True, nullable=True, index=True
    )  # Sqids-encoded public ID (set after insert)
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)

    # Content
    title = Column(String(200), nullable=False)
    body = Column(Text, nullable=False)  # Markdown content, up to 10,000 chars
    image_urls = Column(
        ARRAY(String), nullable=False, default=list
    )  # Up to 10 image URLs

    # Visibility & moderation
    visible = Column(Boolean, nullable=False, default=True, index=True)
    hidden_by_user = Column(Boolean, nullable=False, default=False)
    hidden_by_mod = Column(Boolean, nullable=False, default=False, index=True)
    public_visibility = Column(
        Boolean, nullable=False, default=False, index=True
    )  # Controls visibility in blog feed

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    updated_at = Column(
        DateTime(timezone=True), nullable=True, onupdate=func.now(), index=True
    )
    published_at = Column(DateTime(timezone=True), nullable=True, index=True)

    # Relationships
    owner = relationship("User", back_populates="blog_posts", foreign_keys=[owner_id])
    comments = relationship(
        "BlogPostComment", back_populates="blog_post", cascade="all, delete-orphan"
    )
    reactions = relationship(
        "BlogPostReaction", back_populates="blog_post", cascade="all, delete-orphan"
    )

    __table_args__ = (
        Index("ix_blog_posts_owner_created", owner_id, created_at.desc()),
        Index("ix_blog_posts_public_updated", public_visibility, updated_at.desc()),
        Index("ix_blog_posts_public_created", public_visibility, created_at.desc()),
    )


class BlogPostComment(Base):
    """Comment on a blog post, supporting three-level nesting."""

    __tablename__ = "blog_post_comments"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    blog_post_id = Column(
        Integer, ForeignKey("blog_posts.id"), nullable=False, index=True
    )
    author_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    author_ip = Column(String(45), nullable=True, index=True)  # For anonymous users
    parent_id = Column(
        UUID(as_uuid=True),
        ForeignKey("blog_post_comments.id"),
        nullable=True,
        index=True,
    )

    depth = Column(Integer, nullable=False, default=0)  # 0 = top-level, max 2
    body = Column(Text, nullable=False)

    # Moderation
    hidden_by_mod = Column(Boolean, nullable=False, default=False, index=True)
    deleted_by_owner = Column(Boolean, nullable=False, default=False)
    deleted_by_mod = Column(Boolean, nullable=False, default=False)
    # Body as it was before deletion tombstoned it; mod-visible only.
    original_body = Column(Text, nullable=True)

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    updated_at = Column(DateTime(timezone=True), nullable=True, onupdate=func.now())

    # Relationships
    blog_post = relationship("BlogPost", back_populates="comments")
    author = relationship(
        "User", back_populates="blog_post_comments", foreign_keys=[author_id]
    )
    parent = relationship("BlogPostComment", remote_side=[id], backref="replies")

    __table_args__ = (
        Index(
            "ix_blog_post_comments_blog_post_created", blog_post_id, created_at.desc()
        ),
    )


class BlogPostReaction(Base):
    """Emoji reaction to a blog post."""

    __tablename__ = "blog_post_reactions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    blog_post_id = Column(
        Integer, ForeignKey("blog_posts.id"), nullable=False, index=True
    )
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    user_ip = Column(String(45), nullable=True, index=True)  # For anonymous users
    emoji = Column(String(20), nullable=False)

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationships
    blog_post = relationship("BlogPost", back_populates="reactions")

    __table_args__ = (
        Index("ix_blog_post_reactions_blog_post_emoji", blog_post_id, emoji),
    )


class BlogPostViewEvent(Base):
    """Raw view event for tracking blog post views."""

    __tablename__ = "blog_post_view_events"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    blog_post_id = Column(
        Integer,
        ForeignKey("blog_posts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    viewer_user_id = Column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )

    # Viewer identification (for unique viewer tracking)
    viewer_ip_hash = Column(String(64), nullable=False)  # SHA256 hash of IP address

    # Geographic data
    country_code = Column(
        String(2), nullable=True, index=True
    )  # ISO 3166-1 alpha-2 (e.g., "US", "BR")

    # Device & source information
    device_type = Column(
        String(20), nullable=False, index=True
    )  # desktop, mobile, tablet, player
    view_source = Column(String(20), nullable=False)  # web, api, widget, player
    view_type = Column(
        String(20), nullable=False, index=True
    )  # intentional, listing, search, widget

    # Additional metadata
    user_agent_hash = Column(String(64), nullable=True)  # For device fingerprinting
    referrer_domain = Column(String(255), nullable=True)  # Extracted referrer domain

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationships
    blog_post = relationship(
        "BlogPost",
        backref=backref("view_events", passive_deletes=True),
        passive_deletes=True,
    )

    __table_args__ = (
        Index("ix_blog_post_view_events_post_created", blog_post_id, created_at.desc()),
    )


class BlogPostStatsDaily(Base):
    """Daily aggregated statistics for a blog post (permanent storage)."""

    __tablename__ = "blog_post_stats_daily"

    id = Column(Integer, primary_key=True, autoincrement=True)
    blog_post_id = Column(
        Integer,
        ForeignKey("blog_posts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    date = Column(Date, nullable=False, index=True)

    # Aggregated counts
    total_views = Column(Integer, nullable=False, default=0)
    unique_viewers = Column(Integer, nullable=False, default=0)

    # Breakdown by dimension (stored as JSONB for flexibility)
    views_by_country = Column(
        JSON, nullable=False, default=dict
    )  # {"US": 50, "BR": 30, ...}
    views_by_device = Column(
        JSON, nullable=False, default=dict
    )  # {"desktop": 40, "mobile": 35, ...}
    views_by_type = Column(
        JSON, nullable=False, default=dict
    )  # {"intentional": 60, "listing": 15, ...}

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    # Relationships
    blog_post = relationship(
        "BlogPost",
        backref=backref("stats_daily", passive_deletes=True),
        passive_deletes=True,
    )

    __table_args__ = (
        UniqueConstraint(
            "blog_post_id", "date", name="uq_blog_post_stats_daily_post_date"
        ),
        Index("ix_blog_post_stats_daily_post_date", blog_post_id, date),
    )


# ============================================================================
# SOCIAL NOTIFICATIONS
# ============================================================================


class SocialNotification(Base):
    """
    Social notification for reactions, comments, and system events.

    Notifies users when their content receives engagement from other users,
    or when system events occur (e.g., moderator status changes).
    Blog post notifications are excluded (feature postponed).
    """

    __tablename__ = "social_notifications"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )

    # Type: 'reaction', 'comment', 'moderator_granted', 'moderator_revoked', etc.
    notification_type = Column(String(50), nullable=False)

    # Target content (nullable for system notifications)
    post_id = Column(
        Integer, ForeignKey("posts.id", ondelete="CASCADE"), nullable=True, index=True
    )

    # Actor (who triggered the notification)
    actor_id = Column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    actor_handle = Column(String(50), nullable=True)  # Denormalized for display
    actor_avatar_url = Column(String(1000), nullable=True)  # For system notifications

    # Notification details
    emoji = Column(String(20), nullable=True)  # For reaction notifications
    comment_id = Column(UUID(as_uuid=True), nullable=True)  # For comment notifications
    comment_preview = Column(Text, nullable=True)  # First 100 chars of comment

    # Content metadata (denormalized for display)
    content_title = Column(String(200), nullable=True)
    content_sqid = Column(String(50), nullable=True)  # For URL generation
    content_art_url = Column(String(1000), nullable=True)  # For artwork thumbnail

    # Report notifications only (docs/report-artwork/): the reported user for
    # user-target reports (resolved to handle/sqid/avatar at read time so a
    # renamed or deleted account never leaves stale copy), and the reporter's
    # reason code so clients can compose "reported for {reason}".
    target_user_id = Column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    reason_code = Column(String(50), nullable=True)

    # Status
    is_read = Column(Boolean, nullable=False, default=False, index=True)
    read_at = Column(DateTime(timezone=True), nullable=True)

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )

    # Relationships
    user = relationship(
        "User", foreign_keys=[user_id], back_populates="social_notifications"
    )
    actor = relationship("User", foreign_keys=[actor_id])
    target_user = relationship("User", foreign_keys=[target_user_id])
    post = relationship("Post")

    @property
    def actor_public_sqid(self) -> str | None:
        """Public sqid of the actor, for profile links; None when actor is gone."""
        return self.actor.public_sqid if self.actor is not None else None

    @property
    def target_user_handle(self) -> str | None:
        return self.target_user.handle if self.target_user is not None else None

    @property
    def target_user_public_sqid(self) -> str | None:
        return self.target_user.public_sqid if self.target_user is not None else None

    @property
    def target_user_avatar_url(self) -> str | None:
        return self.target_user.avatar_url if self.target_user is not None else None


# ============================================================================
# POST MANAGEMENT DASHBOARD (PMD)
# ============================================================================


class BatchDownloadRequest(Base):
    """
    Batch Download Request (BDR) for PMD.

    Tracks user requests to download multiple artworks as a ZIP file.
    ZIP files are stored in /vault/bdr/{user_sqid}/{id}.zip

    NOTE: Playlist posts are excluded from PMD at this time. This feature
    is deferred to a future release. The server-side query filters out
    posts with kind='playlist'.
    """

    __tablename__ = "batch_download_requests"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )

    # Request parameters
    post_ids = Column(ARRAY(Integer), nullable=False)  # List of post IDs to include
    include_comments = Column(Boolean, nullable=False, default=False)
    include_reactions = Column(Boolean, nullable=False, default=False)
    send_email = Column(Boolean, nullable=False, default=False)

    # Status tracking
    # Possible statuses: pending, processing, ready, failed, expired
    status = Column(String(20), nullable=False, default="pending", index=True)
    error_message = Column(Text, nullable=True)  # Error details if status='failed'

    # File information (populated when ready)
    file_path = Column(
        String(500), nullable=True
    )  # Relative path: bdr/{user_sqid}/{id}.zip
    file_size_bytes = Column(BigInteger, nullable=True)
    artwork_count = Column(Integer, nullable=False)  # Number of artworks requested

    # Timestamps
    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    started_at = Column(
        DateTime(timezone=True), nullable=True
    )  # When processing started
    completed_at = Column(DateTime(timezone=True), nullable=True)  # When ready/failed
    expires_at = Column(
        DateTime(timezone=True), nullable=True, index=True
    )  # When download link expires

    # Relationships
    user = relationship(
        "User", backref=backref("batch_download_requests", passive_deletes=True)
    )

    __table_args__ = (
        Index("ix_bdr_user_created", user_id, created_at.desc()),
        Index("ix_bdr_status_expires", status, expires_at),
    )


class RetiredArtwork(Base):
    """
    Old vault files retired by replace-artwork, swept after a 7-day grace.

    replace-artwork rotates the post's storage_key (new UUID, new shard, new
    URL) so the vault's `immutable` cache header stays honest. The old key's
    files (all format variants, the upscaled preview, and any attached .mkpx)
    stay servable at their old URL for 7 days — catering to laggard player
    devices and cached URLs — then cleanup_retired_artwork deletes them.

    The sweep works purely off the fields stored here; post_id is kept for
    audit/debugging only and is nulled if the post is hard-deleted first.
    """

    __tablename__ = "retired_artworks"

    id = Column(Integer, primary_key=True, autoincrement=True)
    post_id = Column(
        Integer, ForeignKey("posts.id", ondelete="SET NULL"), nullable=True, index=True
    )

    # The retired identity (pre-rotation storage_key + its stored shard)
    storage_key = Column(UUID(as_uuid=True), nullable=False, index=True)
    storage_shard = Column(String(8), nullable=False)

    # Snapshot of PostFile formats at replace time (e.g. ['png', 'webp'])
    formats = Column(ARRAY(String), nullable=False, default=list)
    # Whether a .mkpx layers file existed at the old key
    had_mkpx = Column(Boolean, nullable=False, default=False)

    created_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    delete_after = Column(DateTime(timezone=True), nullable=False, index=True)


# Registers the reserved-account read filter and write lock on every Session,
# in every process that touches the models (API, worker, scripts, tests).
from . import reserved as _reserved  # noqa: E402,F401
