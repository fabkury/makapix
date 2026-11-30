"""
View tracking utility module.

Provides functions for recording artwork views with rich metadata
including device detection, IP hashing, and GeoIP resolution.
"""

from __future__ import annotations

import hashlib
import ipaddress
import logging
import re
import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import TYPE_CHECKING
from urllib.parse import urlparse

from fastapi import Request
from sqlalchemy.orm import Session

if TYPE_CHECKING:
    from uuid import UUID
    from ..models import User

logger = logging.getLogger(__name__)


class DeviceType(str, Enum):
    """Device type classification."""

    DESKTOP = "desktop"
    MOBILE = "mobile"
    TABLET = "tablet"
    PLAYER = "player"  # Physical pixel art player device
    # Makapix Club mobile app (docs/app-device-type/). APP = platform unknown:
    # the Dart default User-Agent every pre-contract app build sends.
    APP = "app"
    APP_ANDROID = "app_android"
    APP_IOS = "app_ios"


class ViewSource(str, Enum):
    """Source of the view."""

    WEB = "web"
    PLAYER = "player"


class ViewType(str, Enum):
    """LEGACY view-type taxonomy — blog pipeline only (deprecated, D16).

    Artwork views use the canonical string values in
    services/view_metrics.py: "view" (deliberate look) and "impression"
    (playback exposure). See docs/artwork-views/DECISIONS.md D2/D7.
    """

    INTENTIONAL = "intentional"  # User clicked to view (blog posts)
    LISTING = "listing"  # Appeared in a feed/list (blog posts)


# User-Agent patterns for device detection
MOBILE_PATTERNS = [
    r"iPhone",
    r"iPod",
    r"Android.*Mobile",
    r"Mobile.*Safari",
    r"webOS",
    r"BlackBerry",
    r"Opera Mini",
    r"Opera Mobi",
    r"IEMobile",
    r"Windows Phone",
    r"Fennec",
    r"BB10",
]

TABLET_PATTERNS = [
    r"iPad",
    r"Android(?!.*Mobile)",
    r"Tablet",
    r"PlayBook",
    r"Silk",
    r"Kindle",
]

# Custom User-Agent identifiers for Makapix physical players. `p3a/<firmware>`
# is the contract asked of the p3a firmware team (docs/p3a/ message 0001);
# `Makapix-Player` is the older generic token and stays accepted.
PLAYER_PATTERN = r"Makapix-Player|\bp3a/|PixelFrame|Divoom"

# Makapix Club mobile app (docs/app-device-type/ — the UA contract the app
# team adopts): `MakapixClub/<version> (<Android|iOS>[; ...])`. Checked before
# the tablet/mobile heuristics because the parenthetical carries "Android".
APP_PATTERN = r"\bMakapixClub/"
APP_ANDROID_PATTERN = r"\bAndroid\b"
APP_IOS_PATTERN = r"\b(?:iOS|iPadOS|iPhone|iPad)\b"
# Every app build before that contract sends dart:io's default User-Agent,
# `Dart/<major.minor> (dart:io)` — platform unknown, still the app.
DART_DEFAULT_PATTERN = r"\bDart/\d+(?:\.\d+)* \(dart:io\)"

# Compile patterns for performance
_mobile_regex = re.compile("|".join(MOBILE_PATTERNS), re.IGNORECASE)
_tablet_regex = re.compile("|".join(TABLET_PATTERNS), re.IGNORECASE)
_player_regex = re.compile(PLAYER_PATTERN, re.IGNORECASE)
_app_regex = re.compile(APP_PATTERN)
_app_android_regex = re.compile(APP_ANDROID_PATTERN, re.IGNORECASE)
_app_ios_regex = re.compile(APP_IOS_PATTERN, re.IGNORECASE)
_dart_default_regex = re.compile(DART_DEFAULT_PATTERN)


def hash_ip(ip: str) -> str:
    """
    Create a salted SHA256 hash of an IP address for privacy-preserving storage.

    Salted with the MAKAPIX_IP_HASH_SALT deployment secret (docs/artwork-views/
    D14): the IPv4 space is small enough that unsalted hashes are reversible by
    brute force. Also used for synthetic non-IP identities ("player:{key}").

    Args:
        ip: IPv4 or IPv6 address string (or synthetic identity string)

    Returns:
        64-character hex string (SHA256 hash)
    """
    from ..settings import ip_hash_salt

    if not ip:
        ip = "unknown"
    return hashlib.sha256((ip_hash_salt() + ip).encode("utf-8")).hexdigest()


def visitor_key(user_id, ip_hash: str) -> tuple[str, str]:
    """
    Identity key for deduplicating visitors/viewers across a time window.

    Authenticated users collapse across IPs (same person on phone + laptop = 1).
    Anonymous visitors fall back to hashed IP, so a shared NAT still counts as 1,
    but a logged-in user sharing that NAT is counted separately from the anon pool.
    """
    if user_id is not None:
        return ("u", str(user_id))
    return ("ip", ip_hash)


def hash_user_agent(user_agent: str | None) -> str | None:
    """
    Create a SHA256 hash of a User-Agent string for device fingerprinting.

    Args:
        user_agent: User-Agent header string

    Returns:
        64-character hex string (SHA256 hash) or None
    """
    if not user_agent:
        return None
    return hashlib.sha256(user_agent.encode("utf-8")).hexdigest()


def detect_device_type(user_agent: str | None) -> DeviceType:
    """
    Detect device type from User-Agent string.

    Args:
        user_agent: User-Agent header string

    Returns:
        DeviceType enum value
    """
    if not user_agent:
        return DeviceType.DESKTOP

    # Check for physical player first (custom User-Agent)
    if _player_regex.search(user_agent):
        return DeviceType.PLAYER

    # Makapix Club app (docs/app-device-type/): contract UA splits by
    # platform; the pre-contract Dart default UA is the app, platform unknown.
    if _app_regex.search(user_agent):
        if _app_android_regex.search(user_agent):
            return DeviceType.APP_ANDROID
        if _app_ios_regex.search(user_agent):
            return DeviceType.APP_IOS
        return DeviceType.APP
    if _dart_default_regex.search(user_agent):
        return DeviceType.APP

    # Check for tablet (before mobile, as some tablets match mobile patterns too)
    if _tablet_regex.search(user_agent):
        return DeviceType.TABLET

    # Check for mobile
    if _mobile_regex.search(user_agent):
        return DeviceType.MOBILE

    # Default to desktop
    return DeviceType.DESKTOP


def extract_referrer_domain(referrer: str | None) -> str | None:
    """
    Extract the domain from a referrer URL.

    Args:
        referrer: Referer header string

    Returns:
        Domain string (e.g., "google.com") or None
    """
    if not referrer:
        return None

    try:
        parsed = urlparse(referrer)
        domain = parsed.netloc

        # Remove www. prefix for consistency
        if domain.startswith("www."):
            domain = domain[4:]

        # Limit length
        if len(domain) > 255:
            domain = domain[:255]

        return domain if domain else None
    except Exception:
        return None


# Canonical client-IP extraction lives in utils/client_ip.py (D23b);
# re-exported here because site_tracking et al. import it from this module.
from .client_ip import get_client_ip  # noqa: E402,F401


def truncate_ip(ip: str) -> str:
    """
    Truncate an IP address for privacy-preserving display.

    Keeps only the tail of the address so moderators can differentiate
    visitors without seeing the full (routable) IP:
    - IPv4: last 2 octets, e.g. "203.0.113.45" -> "…113.45"
    - IPv6: last 2 groups of the exploded form, e.g. "…0370:7334"

    Args:
        ip: IP address string

    Returns:
        Truncated display string; "…" if the input is not a valid IP
    """
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return "…"

    if addr.version == 4:
        octets = str(addr).split(".")
        return f"…{octets[2]}.{octets[3]}"

    groups = addr.exploded.split(":")
    return f"…{groups[6]}:{groups[7]}"


def record_view(
    db: Session,
    post_id: int,
    request: Request,
    user: User | None = None,
    view_type: str = "view",
    view_source: ViewSource = ViewSource.WEB,
    post_owner_id: UUID | None = None,
    channel: str | None = None,
    channel_context: str | None = None,
    play_order: int | None = None,
) -> None:
    """
    Queue an artwork view/impression event for async writing via Celery.

    Extracts all metadata from the request synchronously, then dispatches
    to Celery for non-blocking database write. Zero database interaction
    in the request path.

    Author views are excluded - if the authenticated user is the post owner,
    the event is not recorded. The caller (POST /post/{id}/view) owns the
    bot gate and the per-day View dedup so it can report counted-vs-accepted
    truthfully (201 vs 204).

    Args:
        db: Database session (used only to query post owner if not provided)
        post_id: Integer ID of the post being viewed
        request: FastAPI Request object
        user: Current user (if authenticated)
        view_type: Canonical type: "view" or "impression" (services/view_metrics)
        view_source: Source of view (web, player)
        post_owner_id: UUID of the post owner (if provided, used to exclude author views)
        channel: Optional channel label (all, promoted, by_user, hashtag, artwork)
        channel_context: Optional channel context (user sqid or hashtag)
        play_order: Optional play order (0=server, 1=created, 2=random)
    """
    try:
        from ..models import Post
        from ..geoip import get_country_code
        from ..tasks import write_view_event

        # Get post owner_id if not provided (minimal DB query)
        if post_owner_id is None:
            post = db.query(Post).filter(Post.id == post_id).first()
            if not post:
                logger.debug(f"Post {post_id} not found, skipping view recording")
                return
            post_owner_id = post.owner_id

        # A reserved account's views are never recorded (app/reserved.py)
        if getattr(user, "reserved", False):
            return

        # Skip recording if user is the post owner
        if user is not None and user.id == post_owner_id:
            logger.debug(
                f"Skipping view recording for post {post_id} - user is the owner"
            )
            return

        # Extract request metadata synchronously
        client_ip = get_client_ip(request)
        user_agent = request.headers.get("User-Agent")
        referrer = request.headers.get("Referer")

        # Detect device type
        device_type = detect_device_type(user_agent)

        # Override view_source if device is a player
        if device_type == DeviceType.PLAYER:
            view_source = ViewSource.PLAYER

        # Resolve country code from IP
        country_code = get_country_code(client_ip)

        # Prepare event data for Celery
        event_data = {
            "post_id": str(post_id),
            "viewer_user_id": str(user.id) if user else None,
            "viewer_ip_hash": hash_ip(client_ip),
            "country_code": country_code,
            "device_type": device_type.value,
            "view_source": view_source.value,
            "view_type": view_type,
            "user_agent_hash": hash_user_agent(user_agent),
            "referrer_domain": extract_referrer_domain(referrer),
            "created_at": datetime.now(timezone.utc).isoformat(),
            "channel": channel,
            "channel_context": channel_context,
            "play_order": play_order,
        }

        # Dispatch to Celery for async write (non-blocking)
        write_view_event.delay(event_data)

        logger.debug(
            f"Queued view event for post {post_id}: "
            f"device={device_type.value}, source={view_source.value}, "
            f"type={view_type}, country={country_code}"
        )

    except Exception as e:
        # Log error but don't fail the request
        logger.warning(
            f"Failed to queue view event for post {post_id}: {e}", exc_info=True
        )


# ---------------------------------------------------------------------------
# DEPRECATED (docs/artwork-views/ D16): the entire Blog subsystem is legacy
# and will eventually be deleted. The blog view functions below deliberately
# stay on the old ViewType taxonomy and were NOT ported to the view/impression
# model — do not extend or modernize them.
# ---------------------------------------------------------------------------


def record_blog_post_view(
    db: Session,
    blog_post_id: int,
    request: Request,
    user: User | None = None,
    view_type: ViewType = ViewType.INTENTIONAL,
    view_source: ViewSource = ViewSource.WEB,
    blog_post_owner_id: int | None = None,
) -> None:
    """
    Queue a blog post view event for async writing via Celery.

    Extracts all metadata from the request synchronously, then dispatches
    to Celery for non-blocking database write. Zero database interaction
    in the request path.

    Author views are excluded - if the authenticated user is the blog post owner, the view is not recorded.

    Args:
        db: Database session (used only to query blog post owner if not provided)
        blog_post_id: Integer ID of the blog post being viewed
        request: FastAPI Request object
        user: Current user (if authenticated)
        view_type: Type of view (intentional, listing, search, widget)
        view_source: Source of view (web, api, widget, player)
        blog_post_owner_id: Integer ID of the blog post owner (if provided, used to exclude author views)
    """
    try:
        from ..models import BlogPost
        from ..geoip import get_country_code
        from ..tasks import write_blog_post_view_event

        # Get blog post owner_id if not provided (minimal DB query)
        if blog_post_owner_id is None:
            blog_post = db.query(BlogPost).filter(BlogPost.id == blog_post_id).first()
            if not blog_post:
                logger.debug(
                    f"Blog post {blog_post_id} not found, skipping view recording"
                )
                return
            blog_post_owner_id = blog_post.owner_id

        # Skip recording if user is the blog post owner
        if user is not None and user.id == blog_post_owner_id:
            logger.debug(
                f"Skipping view recording for blog post {blog_post_id} - user is the owner"
            )
            return

        # Extract request metadata synchronously
        client_ip = get_client_ip(request)
        user_agent = request.headers.get("User-Agent")
        referrer = request.headers.get("Referer")

        # Detect device type
        device_type = detect_device_type(user_agent)

        # Override view_source if device is a player
        if device_type == DeviceType.PLAYER:
            view_source = ViewSource.PLAYER

        # Resolve country code from IP
        country_code = get_country_code(client_ip)

        # Prepare event data for Celery
        event_data = {
            "blog_post_id": str(blog_post_id),
            "viewer_user_id": str(user.id) if user else None,
            "viewer_ip_hash": hash_ip(client_ip),
            "country_code": country_code,
            "device_type": device_type.value,
            "view_source": view_source.value,
            "view_type": view_type.value,
            "user_agent_hash": hash_user_agent(user_agent),
            "referrer_domain": extract_referrer_domain(referrer),
            "created_at": datetime.now(timezone.utc).isoformat(),
        }

        # Dispatch to Celery for async write (non-blocking)
        write_blog_post_view_event.delay(event_data)

        logger.debug(
            f"Queued view event for blog post {blog_post_id}: "
            f"device={device_type.value}, source={view_source.value}, "
            f"type={view_type.value}, country={country_code}"
        )

    except Exception as e:
        # Log error but don't fail the request
        logger.warning(
            f"Failed to queue view event for blog post {blog_post_id}: {e}",
            exc_info=True,
        )


def record_blog_post_views_batch(
    db: Session,
    blog_post_ids: list[int],
    request: Request,
    user: User | None = None,
    view_type: ViewType = ViewType.LISTING,
    view_source: ViewSource = ViewSource.WEB,
    blog_post_owner_ids: dict[int, int] | None = None,
) -> None:
    """
    Queue view events for multiple blog posts for async writing via Celery (batch operation).

    Used when blog posts appear in feeds or search results.
    Extracts metadata once and dispatches multiple events to Celery.

    Author views are excluded - blog posts where the authenticated user is the owner are filtered out.

    Args:
        db: Database session (used only to query blog post owners if not provided)
        blog_post_ids: List of blog post integer IDs being viewed
        request: FastAPI Request object
        user: Current user (if authenticated)
        view_type: Type of view (default: listing)
        view_source: Source of view (default: web)
        blog_post_owner_ids: Dict mapping blog_post_id -> owner_id (if None, will query database)
    """
    if not blog_post_ids:
        return

    try:
        from ..models import BlogPost
        from ..geoip import get_country_code
        from ..tasks import write_blog_post_view_event

        # Get owner_ids if not provided (minimal DB query)
        if blog_post_owner_ids is None:
            blog_posts = (
                db.query(BlogPost.id, BlogPost.owner_id)
                .filter(BlogPost.id.in_(blog_post_ids))
                .all()
            )
            blog_post_owner_ids = {bp.id: bp.owner_id for bp in blog_posts}

        # Filter out blog posts where user is the owner
        if user is not None:
            filtered_blog_post_ids = [
                blog_post_id
                for blog_post_id in blog_post_ids
                if blog_post_id not in blog_post_owner_ids
                or blog_post_owner_ids[blog_post_id] != user.id
            ]
        else:
            filtered_blog_post_ids = blog_post_ids

        if not filtered_blog_post_ids:
            logger.debug(
                f"All {len(blog_post_ids)} blog posts filtered out (user is owner), skipping batch view recording"
            )
            return

        # Extract request metadata once
        client_ip = get_client_ip(request)
        user_agent = request.headers.get("User-Agent")
        referrer = request.headers.get("Referer")

        # Process metadata once
        device_type = detect_device_type(user_agent)
        if device_type == DeviceType.PLAYER:
            view_source = ViewSource.PLAYER

        country_code = get_country_code(client_ip)
        ip_hash = hash_ip(client_ip)
        ua_hash = hash_user_agent(user_agent)
        referrer_domain = extract_referrer_domain(referrer)
        now_iso = datetime.now(timezone.utc).isoformat()
        user_id_str = str(user.id) if user else None

        # Queue events for filtered blog posts (non-blocking Celery dispatch)
        for blog_post_id in filtered_blog_post_ids:
            event_data = {
                "blog_post_id": str(blog_post_id),
                "viewer_user_id": user_id_str,
                "viewer_ip_hash": ip_hash,
                "country_code": country_code,
                "device_type": device_type.value,
                "view_source": view_source.value,
                "view_type": view_type.value,
                "user_agent_hash": ua_hash,
                "referrer_domain": referrer_domain,
                "created_at": now_iso,
            }
            write_blog_post_view_event.delay(event_data)

        logger.debug(
            f"Queued {len(filtered_blog_post_ids)} blog post batch views (filtered {len(blog_post_ids) - len(filtered_blog_post_ids)} owner views): "
            f"device={device_type.value}, type={view_type.value}"
        )

    except Exception as e:
        logger.warning(f"Failed to queue blog post batch views: {e}", exc_info=True)
