"""Rate limiting service using Redis with in-memory fallback."""

from __future__ import annotations

import logging
import threading
import time
from typing import Dict, Tuple

from ..cache import get_redis_client

logger = logging.getLogger(__name__)

# In-memory fallback rate limiter for when Redis is unavailable.
# This provides basic rate limiting protection during Redis outages.
# Structure: {key: (count, window_start_time)}
_fallback_cache: Dict[str, Tuple[int, float]] = {}
_fallback_cache_lock = threading.Lock()

# Maximum number of keys to track in fallback cache (prevents memory growth)
_FALLBACK_MAX_KEYS = 10000


def _cleanup_fallback_cache(window_seconds: int) -> None:
    """Remove expired entries from fallback cache."""
    now = time.time()
    expired_keys = [
        key
        for key, (_, start_time) in _fallback_cache.items()
        if now - start_time > window_seconds
    ]
    for key in expired_keys:
        del _fallback_cache[key]


def _check_fallback_rate_limit(
    key: str, limit: int, window_seconds: int
) -> Tuple[bool, int]:
    """
    In-memory fallback rate limiter for when Redis is unavailable.

    Fixed window from the first request, tracked in a dictionary.
    Thread-safe via lock.
    """
    now = time.time()

    with _fallback_cache_lock:
        # Periodic cleanup to prevent memory growth
        if len(_fallback_cache) > _FALLBACK_MAX_KEYS:
            _cleanup_fallback_cache(window_seconds)

        if key in _fallback_cache:
            count, window_start = _fallback_cache[key]

            # Check if window has expired
            if now - window_start > window_seconds:
                # Start new window
                _fallback_cache[key] = (1, now)
                return True, limit - 1
            else:
                # Within window, check limit
                if count >= limit:
                    return False, 0

                # Increment count
                _fallback_cache[key] = (count + 1, window_start)
                return True, limit - count - 1
        else:
            # New key, start tracking
            _fallback_cache[key] = (1, now)
            return True, limit - 1


def check_rate_limit(
    key: str, limit: int, window_seconds: int = 60
) -> tuple[bool, int]:
    """
    Check and increment rate limit counter.

    Fixed window: the counter is created with a TTL of `window_seconds` on
    the first request and that TTL is never extended, so the window always
    ends `window_seconds` after its first request. (Refreshing the TTL on
    every allowed request, as this once did, kept the count growing for as
    long as a caller stayed active and blocked steady callers who never
    exceeded the rate.)

    Args:
        key: Redis key for the rate limit counter (e.g., "ratelimit:player:{id}:cmd")
        limit: Maximum number of requests allowed in the window
        window_seconds: Time window in seconds (default: 60)

    Returns:
        Tuple of (allowed: bool, remaining: int)
        - allowed: True if request is allowed, False if rate limit exceeded
        - remaining: Number of requests remaining in the current window
    """
    client = get_redis_client()

    # If Redis is unavailable, use in-memory fallback instead of allowing all requests
    if not client:
        logger.warning(f"Redis unavailable, using in-memory fallback for key '{key}'")
        return _check_fallback_rate_limit(key, limit, window_seconds)

    try:
        # Get current count
        current = client.get(key)
        count = int(current) if current else 0

        # Check if limit exceeded
        if count >= limit:
            # A counter must never outlive its window: if one is ever found
            # without a TTL, give it one rather than block the caller forever.
            if client.ttl(key) == -1:
                client.expire(key, window_seconds)
            return False, 0

        # Create the counter with its TTL only if it does not exist yet, then
        # increment. One MULTI/EXEC transaction, so a counter can never be
        # left without an expiry; INCR leaves the existing TTL untouched.
        pipe = client.pipeline()
        pipe.set(key, 0, ex=window_seconds, nx=True)
        pipe.incr(key)
        results = pipe.execute()

        new_count = results[1]
        remaining = max(0, limit - new_count)

        return True, remaining

    except Exception as e:
        logger.error(f"Rate limit check error for key '{key}': {e}")
        # Fall back to in-memory limiter instead of allowing all requests
        return _check_fallback_rate_limit(key, limit, window_seconds)


def get_rate_limit_reset_seconds(key: str) -> int | None:
    """Seconds until the rate-limit window for `key` resets, or None if unknown.

    Returns None when Redis is unavailable or the key has no expiry / does not
    exist (e.g. the user hasn't consumed any of the window yet).
    """
    client = get_redis_client()
    if not client:
        return None
    try:
        ttl = client.ttl(key)
        # redis TTL semantics: -2 = no key, -1 = key without expiry.
        if ttl is None or ttl < 0:
            return None
        return int(ttl)
    except Exception as e:  # pragma: no cover - defensive
        logger.error(f"Rate limit ttl error for key '{key}': {e}")
        return None


def get_rate_limit_remaining(key: str, limit: int) -> int:
    """
    Get remaining requests without incrementing counter.

    Args:
        key: Redis key for the rate limit counter
        limit: Maximum number of requests allowed

    Returns:
        Number of requests remaining
    """
    client = get_redis_client()

    if not client:
        return limit

    try:
        current = client.get(key)
        count = int(current) if current else 0
        return max(0, limit - count)
    except Exception as e:
        logger.error(f"Rate limit get error for key '{key}': {e}")
        return limit


def check_player_view_rate_limit(player_key: str) -> tuple[bool, float | None]:
    """
    Check if player can submit a view (1 per 5 seconds).

    Uses Redis SETEX for strict rate limiting with TTL tracking.
    Players are limited to 1 view submission per 5 seconds globally
    (not per artwork).

    Args:
        player_key: Player's unique key (UUID as string)

    Returns:
        Tuple of (allowed: bool, retry_after: float | None)
        - allowed: True if view submission is allowed, False if rate limited
        - retry_after: Seconds until next submission allowed (only set when blocked)
    """
    client = get_redis_client()

    # If Redis is unavailable, allow the request (fail open)
    if not client:
        logger.warning(f"Redis unavailable, allowing view for player '{player_key}'")
        return True, None

    try:
        key = f"ratelimit:player_view:{player_key}"

        # Check if key exists (player is rate limited)
        if client.exists(key):
            # Get TTL (time remaining until key expires)
            ttl = client.ttl(key)
            retry_after = float(ttl) if ttl > 0 else 0.0
            logger.debug(
                f"Player {player_key} rate limited, retry after {retry_after}s"
            )
            return False, retry_after

        # Set key with 5-second expiry (rate limit window)
        client.setex(key, 5, "1")
        return True, None

    except Exception as e:
        logger.error(f"Player view rate limit check error for key '{player_key}': {e}")
        # Fail open - allow request if Redis error
        return True, None


def check_web_view_rate_limit(
    user_id: int | None, ip_hash: str
) -> tuple[bool, float | None]:
    """
    Check if web user can submit a view (1 per 3 seconds).

    For authenticated users, rate limit by user_id.
    For anonymous users, rate limit by IP hash.

    Args:
        user_id: User ID if authenticated, None otherwise
        ip_hash: Hashed IP address for anonymous users

    Returns:
        Tuple of (allowed: bool, retry_after: float | None)
        - allowed: True if view submission is allowed, False if rate limited
        - retry_after: Seconds until next submission allowed (only set when blocked)
    """
    client = get_redis_client()

    if not client:
        return True, None

    try:
        # Use user_id if authenticated, otherwise IP hash
        identifier = f"user:{user_id}" if user_id else f"ip:{ip_hash}"
        key = f"ratelimit:web_view:{identifier}"

        if client.exists(key):
            ttl = client.ttl(key)
            return False, float(ttl) if ttl > 0 else 0.0

        client.setex(key, 3, "1")
        return True, None

    except Exception as e:
        logger.error(f"Web view rate limit error: {e}")
        return True, None


def check_and_set_daily_view_dedup(visitor: tuple[str, str], post_id: int) -> bool:
    """
    Per-day Artwork View dedup (docs/artwork-views/ D2): a Visitor counts at
    most one View per artwork per UTC calendar day.

    Marks the (visitor, post, UTC-day) slot atomically (SET NX) with an expiry
    at the next UTC midnight. Fail-open: Redis down -> not a duplicate (the
    nightly rollup enforces exact per-day dedup when aggregating, and
    reconciles posts.view_count, so outages self-heal).

    Args:
        visitor: (scope, ident) from view_tracking.visitor_key
        post_id: Post being viewed

    Returns:
        True if this View was already counted today (suppress), False if fresh
        (and the slot is now marked).
    """
    from datetime import datetime, timedelta, timezone

    client = get_redis_client()
    if not client:
        return False

    try:
        scope, ident = visitor
        now = datetime.now(timezone.utc)
        key = f"viewdedup:{scope}:{ident}:{post_id}:{now.strftime('%Y%m%d')}"
        next_midnight = (now + timedelta(days=1)).replace(
            hour=0, minute=0, second=0, microsecond=0
        )
        ttl = max(60, int((next_midnight - now).total_seconds()) + 60)
        was_set = client.set(key, "1", nx=True, ex=ttl)
        return not bool(was_set)
    except Exception as e:
        logger.error(f"Daily view dedup check error: {e}")
        return False


def check_view_duplicate(player_key: str, post_id: int, timestamp: str) -> bool:
    """
    Check if a view event is a duplicate.

    Uses Redis to track recent view events and prevent MQTT QoS 1 retransmissions
    from creating duplicate view records. Deduplication key expires after 60 seconds.

    Args:
        player_key: Player's unique key (UUID as string)
        post_id: Post ID being viewed
        timestamp: ISO 8601 timestamp from the view event

    Returns:
        True if this is a duplicate (should be discarded), False if it's unique
    """
    client = get_redis_client()

    # If Redis is unavailable, allow the view (fail open - prefer duplicates over lost data)
    if not client:
        logger.warning(
            f"Redis unavailable, allowing potentially duplicate view for player '{player_key}'"
        )
        return False

    try:
        # Create deduplication key from player + post + timestamp
        dedup_key = f"view_dedup:{player_key}:{post_id}:{timestamp}"

        # Check if key exists (this is a duplicate)
        if client.exists(dedup_key):
            logger.debug(f"Duplicate view detected: {dedup_key}")
            return True

        # Set key with 60-second expiry (enough time for MQTT retransmissions)
        client.setex(dedup_key, 60, "1")
        return False

    except Exception as e:
        logger.error(f"View deduplication check error: {e}")
        # Fail open - allow potentially duplicate view
        return False
