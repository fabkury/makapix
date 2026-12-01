"""check_rate_limit: fixed window that starts at the first request."""

import uuid

import pytest

from app.services.rate_limit import check_rate_limit, get_redis_client


@pytest.fixture
def redis_key():
    client = get_redis_client()
    if not client:
        pytest.skip("Redis unavailable")
    key = f"ratelimit:test:{uuid.uuid4()}"
    yield client, key
    client.delete(key)


def test_counts_down_and_blocks_at_the_limit(redis_key):
    _, key = redis_key
    assert check_rate_limit(key, limit=3, window_seconds=60) == (True, 2)
    assert check_rate_limit(key, limit=3, window_seconds=60) == (True, 1)
    assert check_rate_limit(key, limit=3, window_seconds=60) == (True, 0)
    assert check_rate_limit(key, limit=3, window_seconds=60) == (False, 0)


def test_first_request_starts_the_window(redis_key):
    client, key = redis_key
    check_rate_limit(key, limit=5, window_seconds=3600)
    assert 3590 < client.ttl(key) <= 3600


def test_later_requests_do_not_extend_the_window(redis_key):
    client, key = redis_key
    check_rate_limit(key, limit=5, window_seconds=3600)
    # Pretend most of the window has already passed.
    client.expire(key, 30)
    assert check_rate_limit(key, limit=5, window_seconds=3600) == (True, 3)
    assert client.ttl(key) <= 30


def test_window_restarts_after_expiry(redis_key):
    client, key = redis_key
    for _ in range(2):
        check_rate_limit(key, limit=2, window_seconds=3600)
    assert check_rate_limit(key, limit=2, window_seconds=3600)[0] is False
    client.delete(key)  # the window ran out
    assert check_rate_limit(key, limit=2, window_seconds=3600) == (True, 1)
    assert 3590 < client.ttl(key) <= 3600


def test_blocked_counter_without_expiry_is_given_one(redis_key):
    client, key = redis_key
    client.set(key, 2)  # at the limit, no TTL
    assert client.ttl(key) == -1
    assert check_rate_limit(key, limit=2, window_seconds=60) == (False, 0)
    assert 0 < client.ttl(key) <= 60
