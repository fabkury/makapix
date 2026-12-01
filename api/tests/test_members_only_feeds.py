"""The Recent feed and the hashtag feeds are members-only at the API level.

The website has always sent logged-out visitors away from these pages, but the
endpoints behind them answered anyone. A logged-out caller may still list one
member's posts (public profiles), one member's reactions channel, and the
Recommended set.
"""

import uuid

import pytest

from app import models
from app.auth import create_access_token


@pytest.fixture()
def member(db):
    user = models.User(
        handle=f"mo_{uuid.uuid4().hex[:6]}", email=f"{uuid.uuid4().hex[:6]}@e.com"
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture()
def headers(member):
    return {"Authorization": f"Bearer {create_access_token(member)}"}


MEMBERS_ONLY = [
    "/post",
    "/post?sort=created_at&order=desc&limit=5",
    "/post?sort=random&limit=1",
    "/post?promoted=false",
    "/post?hashtag=pixelart",
    "/post?promoted=true&hashtag=pixelart",
    "/post?width_min=64",
    "/post/recent",
    "/hashtags/pixelart/posts",
    "/v1/post",
    "/v1/post/recent",
    "/v1/hashtags/pixelart/posts",
]


@pytest.mark.parametrize("path", MEMBERS_ONLY)
def test_logged_out_caller_gets_401(client, path):
    resp = client.get(path)
    assert resp.status_code == 401, resp.text
    body = resp.json()
    # /v1 wraps errors in an envelope; the unversioned surface is flat
    error = body["error"] if path.startswith("/v1/") else body
    assert error["code"] == "unauthorized"


@pytest.mark.parametrize("path", MEMBERS_ONLY)
def test_member_gets_200(client, headers, path):
    resp = client.get(path, headers=headers)
    assert resp.status_code == 200, resp.text


def test_invalid_token_gets_401(client):
    resp = client.get("/post/recent", headers={"Authorization": "Bearer nope"})
    assert resp.status_code == 401, resp.text


def test_scoped_listings_stay_public(client, member):
    """Public profiles and the Recommended web player work logged-out."""
    for path in (
        f"/post?owner_id={member.user_key}",
        f"/post?owner_id={member.user_key}&hashtag=pixelart",
        f"/post?reacted_by={member.user_key}",
        "/post?promoted=true",
        "/post?promoted=true&sort=random&limit=1",
        "/feed/promoted",
    ):
        resp = client.get(path)
        assert resp.status_code == 200, (path, resp.text)
