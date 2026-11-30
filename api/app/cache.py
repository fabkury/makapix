"""Redis cache utility functions."""

from __future__ import annotations

import json
import logging
import os
from datetime import date, datetime
from typing import Any
from uuid import UUID

try:
    import redis

    REDIS_AVAILABLE = True
except ImportError:
    REDIS_AVAILABLE = False
    redis = None

logger = logging.getLogger(__name__)

# Redis connection
_redis_client: redis.Redis | None = None


class CacheJSONEncoder(json.JSONEncoder):
    """JSON encoder for cache payloads: UUIDs and datetimes as strings.

    Callers cache pydantic `model_dump()` payloads, which keep `datetime`
    values as objects; without this, such cache writes fail ("Object of type
    datetime is not JSON serializable") and the endpoint silently serves
    uncached on every request. Datetimes serialize to ISO-8601 — the same
    wire format as `model_dump(mode="json")` — so pydantic parses them back
    on cache read.
    """

    def default(self, obj):
        if isinstance(obj, UUID):
            return str(obj)
        if isinstance(obj, (datetime, date)):
            return obj.isoformat()
        return super().default(obj)


def get_redis_client() -> redis.Redis | None:
    """
    Get or create Redis client instance.

    Returns None if Redis is not available or connection fails.
    """
    global _redis_client

    if not REDIS_AVAILABLE:
        return None

    if _redis_client is not None:
        return _redis_client

    try:
        # Try to get Redis URL from environment, fallback to Celery broker URL
        redis_url = os.getenv("REDIS_URL") or os.getenv(
            "CELERY_BROKER_URL", "redis://cache:6379/0"
        )

        # Parse Redis URL to get database number if specified
        # Format: redis://host:port/db or redis://host:port
        if "/" in redis_url.split("://")[1]:
            base_url, db_str = redis_url.rsplit("/", 1)
            try:
                db_num = int(db_str)
                redis_url = base_url
            except ValueError:
                db_num = 0
        else:
            db_num = 0

        _redis_client = redis.from_url(redis_url, db=db_num, decode_responses=True)
        # Test connection
        _redis_client.ping()
        logger.info("Redis cache connected successfully")
        return _redis_client
    except Exception as e:
        logger.warning(f"Redis cache unavailable: {e}. Continuing without cache.")
        return None


def _shared_cache_allowed() -> bool:
    # A reserved member sees rows nobody else does (app/reserved.py), so a
    # request made as one neither reads nor fills the shared cache.
    from .reserved import shared_cache_allowed

    return shared_cache_allowed()


def cache_get(key: str, *, shared: bool = True) -> Any | None:
    """
    Retrieve a cached value by key.

    Args:
        key: Cache key
        shared: True for a cached computation other readers reuse; False for
            a value stored for its own sake (e.g. a one-time ticket)

    Returns:
        Cached value if found, None otherwise
    """
    if shared and not _shared_cache_allowed():
        return None

    client = get_redis_client()
    if not client:
        return None

    try:
        value = client.get(key)
        if value is None:
            return None

        # Try to deserialize JSON
        try:
            return json.loads(value)
        except (json.JSONDecodeError, TypeError):
            # Return as-is if not JSON
            return value
    except Exception as e:
        logger.warning(f"Cache get error for key '{key}': {e}")
        return None


def cache_set(key: str, value: Any, ttl: int = 300, *, shared: bool = True) -> bool:
    """
    Set a cached value with TTL.

    Args:
        key: Cache key
        value: Value to cache (will be JSON-serialized if dict/list)
        ttl: Time to live in seconds (default: 300 = 5 minutes)
        shared: see cache_get

    Returns:
        True if successful, False otherwise
    """
    if shared and not _shared_cache_allowed():
        return False

    client = get_redis_client()
    if not client:
        return False

    try:
        # Serialize value to JSON if it's a dict/list
        if isinstance(value, (dict, list)):
            serialized = json.dumps(value, cls=CacheJSONEncoder)
        else:
            serialized = str(value)

        client.setex(key, ttl, serialized)
        return True
    except Exception as e:
        logger.warning(f"Cache set error for key '{key}': {e}")
        return False


def cache_invalidate(pattern: str) -> int:
    """
    Invalidate cache entries matching a pattern.

    Args:
        pattern: Redis key pattern (e.g., "feed:promoted:*")

    Returns:
        Number of keys deleted
    """
    client = get_redis_client()
    if not client:
        return 0

    try:
        # Find all keys matching pattern
        keys = client.keys(pattern)
        if not keys:
            return 0

        # Delete keys
        deleted = client.delete(*keys)
        logger.info(f"Invalidated {deleted} cache entries matching pattern '{pattern}'")
        return deleted
    except Exception as e:
        logger.warning(f"Cache invalidate error for pattern '{pattern}': {e}")
        return 0


def cache_delete(key: str) -> bool:
    """
    Delete a specific cache key.

    Args:
        key: Cache key to delete

    Returns:
        True if deleted, False otherwise
    """
    client = get_redis_client()
    if not client:
        return False

    try:
        return bool(client.delete(key))
    except Exception as e:
        logger.warning(f"Cache delete error for key '{key}': {e}")
        return False


# ============================================================================
# RATE LIMITING
# ============================================================================


def rate_limit_check(key: str, max_count: int, window_seconds: int = 3600) -> bool:
    """
    Check and increment a rate limit counter.

    Args:
        key: Rate limit key (e.g., "rate:notif:{actor_id}:{recipient_id}")
        max_count: Maximum allowed actions in the window
        window_seconds: Rate limit window in seconds (default: 3600 = 1 hour)

    Returns:
        True if action is allowed, False if rate limit exceeded
    """
    client = get_redis_client()
    if not client:
        # Allow action if Redis unavailable (fail open)
        return True

    try:
        count = client.incr(key)
        if count == 1:
            # First action in window, set expiry
            client.expire(key, window_seconds)
        return count <= max_count
    except Exception as e:
        logger.warning(f"Rate limit check error for key '{key}': {e}")
        return True  # Fail open
