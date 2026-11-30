"""Tests for profile banners (docs/profile-banner/).

Covers: choosing own / another member's artwork, repositioning, removal,
eligibility (approval, hidden, deleted, blocks), the live-reference behavior
on read, viewer-side block hiding, and the once-only artist notification.
"""

import uuid
from datetime import datetime, timezone

import pytest

from app import models
from app.auth import create_access_token
from app.sqids_config import encode_id, encode_user_id


def _make_user(db):
    u = models.User(
        handle=f"bnr_{uuid.uuid4().hex[:8]}",
        email=f"{uuid.uuid4().hex[:8]}@e.com",
        roles=["user"],
        email_verified=True,
    )
    db.add(u)
    db.flush()
    u.public_sqid = encode_user_id(u.id)
    db.commit()
    db.refresh(u)
    return u


def _make_post(db, owner, **flags):
    now = datetime.now(timezone.utc)
    flags.setdefault("public_visibility", True)
    flags.setdefault("frame_count", 1)
    post = models.Post(
        storage_key=uuid.uuid4(),
        owner_id=owner.id,
        kind="artwork",
        title="Banner art",
        art_url=f"https://example.com/{uuid.uuid4().hex}.png",
        width=64,
        height=64,
        transparency_meta=False,
        alpha_meta=False,
        metadata_modified_at=now,
        artwork_modified_at=now,
        hash=uuid.uuid4().hex + uuid.uuid4().hex,
        **flags,
    )
    db.add(post)
    db.flush()
    post.public_sqid = encode_id(post.id)
    db.commit()
    db.refresh(post)
    return post


def _auth(u):
    return {"Authorization": f"Bearer {create_access_token(u)}"}


def _set(client, actor, post_sqid, position=None):
    body = {"post_sqid": post_sqid}
    if position is not None:
        body["position"] = position
    return client.put("/user/me/banner", json=body, headers=_auth(actor))


def _banner(client, member, viewer=None):
    r = client.get(
        f"/user/u/{member.public_sqid}/profile",
        headers=_auth(viewer) if viewer else {},
    )
    assert r.status_code == 200, r.text
    return r.json()["banner"]


def _notifications(db, recipient):
    return (
        db.query(models.SocialNotification)
        .filter(
            models.SocialNotification.user_id == recipient.id,
            models.SocialNotification.notification_type == "profile_banner",
        )
        .all()
    )


@pytest.fixture()
def member(db):
    return _make_user(db)


@pytest.fixture()
def artist(db):
    return _make_user(db)


def test_no_banner_by_default(client, member):
    assert _banner(client, member) is None


def test_own_artwork_even_pending(client, db, member):
    post = _make_post(db, member, public_visibility=False, frame_count=4)
    r = _set(client, member, post.public_sqid)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["post_sqid"] == post.public_sqid
    assert body["art_url"] == post.art_url
    assert body["position"] == 50
    assert body["frame_count"] == 4
    assert body["owner_handle"] == member.handle
    assert body["owner_public_sqid"] == member.public_sqid
    # Anonymous visitors see it too
    assert _banner(client, member)["post_sqid"] == post.public_sqid
    assert _notifications(db, member) == []


def test_other_members_artwork_notifies_once(client, db, member, artist):
    post = _make_post(db, artist)
    other = _make_post(db, artist)
    assert _set(client, member, post.public_sqid, 20).status_code == 200
    banner = _banner(client, member, artist)
    assert banner["owner_handle"] == artist.handle
    assert banner["position"] == 20

    notes = _notifications(db, artist)
    assert len(notes) == 1
    assert notes[0].actor_id == member.id
    assert notes[0].post_id == post.id

    # Repositioning, and switching away and back, do not notify again
    assert _set(client, member, post.public_sqid, 80).status_code == 200
    assert _set(client, member, other.public_sqid).status_code == 200
    assert _set(client, member, post.public_sqid).status_code == 200
    db.expire_all()
    assert len(_notifications(db, artist)) == 2  # one per artwork
    assert _banner(client, member)["position"] == 50


def test_position_bounds(client, db, member):
    post = _make_post(db, member)
    assert _set(client, member, post.public_sqid, 101).status_code == 422
    assert _set(client, member, post.public_sqid, -1).status_code == 422
    assert _set(client, member, post.public_sqid, 0).json()["position"] == 0
    assert _set(client, member, post.public_sqid, 100).json()["position"] == 100


def test_remove(client, db, member):
    post = _make_post(db, member)
    _set(client, member, post.public_sqid, 10)
    r = client.delete("/user/me/banner", headers=_auth(member))
    assert r.status_code == 204
    assert _banner(client, member) is None
    # Idempotent
    assert client.delete("/user/me/banner", headers=_auth(member)).status_code == 204


def test_requires_auth(client, db, member):
    post = _make_post(db, member)
    r = client.put("/user/me/banner", json={"post_sqid": post.public_sqid})
    assert r.status_code == 401


def test_unknown_post_404(client, member):
    assert _set(client, member, "zzzzzzzz").status_code == 404


def test_others_unapproved_artwork_refused(client, db, member, artist):
    post = _make_post(db, artist, public_visibility=False)
    r = _set(client, member, post.public_sqid)
    assert r.status_code == 403
    assert _banner(client, member) is None
    assert _notifications(db, artist) == []


def test_hidden_artwork_refused(client, db, member, artist):
    theirs = _make_post(db, artist, hidden_by_user=True)
    assert _set(client, member, theirs.public_sqid).status_code == 404
    mine = _make_post(db, member, hidden_by_user=True)
    assert _set(client, member, mine.public_sqid).status_code == 403


def test_blocked_either_way_refused(client, db, member, artist):
    post = _make_post(db, artist)
    db.add(models.UserBlock(blocker_id=artist.id, blocked_id=member.id))
    db.commit()
    assert _set(client, member, post.public_sqid).status_code == 403


@pytest.mark.parametrize(
    "change",
    [
        {"deleted_by_user": True},
        {"hidden_by_user": True},
        {"hidden_by_mod": True},
        {"public_visibility": False},
    ],
)
def test_banner_follows_the_artwork(client, db, member, artist, change):
    post = _make_post(db, artist)
    assert _set(client, member, post.public_sqid).status_code == 200
    for k, v in change.items():
        setattr(post, k, v)
    db.commit()
    assert _banner(client, member) is None
    assert _banner(client, member, member) is None
    # ...and comes back when the change is undone
    for k, v in change.items():
        setattr(post, k, not v)
    db.commit()
    assert _banner(client, member)["post_sqid"] == post.public_sqid


def test_artist_block_removes_banner(client, db, member, artist):
    post = _make_post(db, artist)
    _set(client, member, post.public_sqid)
    db.add(models.UserBlock(blocker_id=artist.id, blocked_id=member.id))
    db.commit()
    assert _banner(client, member) is None


def test_viewer_who_blocked_the_artist_sees_none(client, db, member, artist):
    viewer = _make_user(db)
    post = _make_post(db, artist)
    _set(client, member, post.public_sqid)
    db.add(models.UserBlock(blocker_id=viewer.id, blocked_id=artist.id))
    db.commit()
    assert _banner(client, member, viewer) is None
    assert _banner(client, member) is not None


def test_viewer_who_blocked_the_member_sees_none(client, db, member):
    viewer = _make_user(db)
    post = _make_post(db, member)
    _set(client, member, post.public_sqid)
    db.add(models.UserBlock(blocker_id=viewer.id, blocked_id=member.id))
    db.commit()
    assert _banner(client, member, viewer) is None


def test_post_hard_delete_clears_reference(client, db, member):
    post = _make_post(db, member)
    _set(client, member, post.public_sqid)
    db.delete(post)
    db.commit()
    db.refresh(member)
    assert member.banner_post_id is None
    assert _banner(client, member) is None


def test_config_advertises_banner(client):
    r = client.get("/config")
    assert r.status_code == 200
    assert r.json()["profile_banner_position_max"] == 100
