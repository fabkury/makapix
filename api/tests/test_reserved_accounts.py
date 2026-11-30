"""
Tests for reserved accounts (docs/reserved-accounts/, app/reserved.py): a
working login whose activity nobody else sees or counts.

Covers the read filter (reactions, comments, follows, posts, profile, Pulse,
browse), the reserved member's own unfiltered view, suppressed side effects
(notifications, views), the identity/standing lock, cleanup that must still
reach hidden rows, the moderator feed, and the operator-facing uniqueness
checks.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.auth import create_access_token
from app.errors import AppError
from app.models import (
    Comment,
    CommentLike,
    Follow,
    Post,
    PostFile,
    Reaction,
    Report,
    SocialNotification,
    User,
)
from app.reserved import see_reserved
from app.sqids_config import encode_id, encode_user_id
from app.utils.handles import is_handle_taken
from app.vault import compute_storage_shard


def _make_user(
    db: Session,
    *,
    handle_prefix: str,
    roles: list[str] | None = None,
    reserved: bool = False,
) -> User:
    unique_id = str(uuid.uuid4())[:8]
    user = User(
        handle=f"{handle_prefix}_{unique_id}",
        email=f"{handle_prefix}_{unique_id}@example.com",
        roles=roles or ["user"],
        email_verified=True,
        reserved=reserved,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    user.public_sqid = encode_user_id(user.id)
    db.commit()
    db.refresh(user)
    return user


def _make_post(db: Session, *, owner: User, title: str) -> Post:
    storage_key = uuid.uuid4()
    now = datetime.now(timezone.utc)
    post = Post(
        storage_key=storage_key,
        storage_shard=compute_storage_shard(storage_key),
        owner_id=owner.id,
        kind="artwork",
        title=title,
        description=title,
        hashtags=[],
        mod_hashtags=[],
        art_url=f"https://example.com/{title}.png",
        width=64,
        height=64,
        frame_count=1,
        transparency_meta=False,
        alpha_meta=False,
        metadata_modified_at=now,
        artwork_modified_at=now,
        hash=str(storage_key).replace("-", "") + "d" * 32,
        visible=True,
        public_visibility=True,
    )
    db.add(post)
    db.flush()
    post.public_sqid = encode_id(post.id)
    db.add(PostFile(post_id=post.id, format="png", file_bytes=32000, is_native=True))
    db.commit()
    db.refresh(post)
    return post


def _auth(user: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user)}"}


@pytest.fixture
def artist(db: Session) -> User:
    return _make_user(db, handle_prefix="artist")


@pytest.fixture
def member(db: Session) -> User:
    return _make_user(db, handle_prefix="member")


@pytest.fixture
def moderator(db: Session) -> User:
    return _make_user(db, handle_prefix="mod", roles=["user", "moderator"])


@pytest.fixture
def ghost(db: Session) -> User:
    """The reserved account. The fixture session is flagged so the tests can
    hold and inspect its row like the account's own request would."""
    user = _make_user(db, handle_prefix="ghost", reserved=True)
    return user


@pytest.fixture
def artwork(db: Session, artist: User) -> Post:
    return _make_post(db, owner=artist, title="artwork")


class TestReactions:
    def test_counted_for_self_only(self, client, db, ghost, member, artwork):
        r = client.put(f"/v1/post/{artwork.id}/reactions/🔥", headers=_auth(ghost))
        assert r.status_code in (200, 201, 204), r.text
        client.put(f"/v1/post/{artwork.id}/reactions/🔥", headers=_auth(member))

        # The row exists...
        with see_reserved(db):
            assert db.query(Reaction).filter(Reaction.user_id == ghost.id).count() == 1

        # ...the reserved member sees it as theirs...
        own = client.get(f"/v1/post/{artwork.id}/reactions", headers=_auth(ghost))
        assert own.json()["mine"] == ["🔥"]
        assert own.json()["totals"] == {"🔥": 2}

        # ...and nobody else sees or counts it.
        for headers in (_auth(member), {}):
            seen = client.get(f"/v1/post/{artwork.id}/reactions", headers=headers)
            assert seen.json()["totals"] == {"🔥": 1}

        users = client.get(f"/v1/post/{artwork.id}/reaction-users")
        handles = [i["user_handle"] for i in users.json()["items"]]
        assert handles == [member.handle]

    def test_can_remove_own_reaction(self, client, db, ghost, artwork):
        client.put(f"/v1/post/{artwork.id}/reactions/🔥", headers=_auth(ghost))
        r = client.delete(f"/v1/post/{artwork.id}/reactions/🔥", headers=_auth(ghost))
        assert r.status_code in (200, 204)
        with see_reserved(db):
            assert db.query(Reaction).filter(Reaction.user_id == ghost.id).count() == 0

    def test_no_notification(self, client, db, ghost, artist, artwork):
        client.put(f"/v1/post/{artwork.id}/reactions/🔥", headers=_auth(ghost))
        client.post(
            f"/v1/post/{artwork.id}/comments",
            json={"body": "testing"},
            headers=_auth(ghost),
        )
        client.post(f"/v1/user/u/{artist.public_sqid}/follow", headers=_auth(ghost))
        assert (
            db.query(SocialNotification)
            .filter(SocialNotification.user_id == artist.id)
            .count()
            == 0
        )


class TestComments:
    def test_visible_to_self_only(self, client, db, ghost, member, artwork):
        r = client.post(
            f"/v1/post/{artwork.id}/comments",
            json={"body": "review comment"},
            headers=_auth(ghost),
        )
        assert r.status_code == 201, r.text

        own = client.get(f"/v1/post/{artwork.id}/comments", headers=_auth(ghost))
        assert [c["body"] for c in own.json()["items"]] == ["review comment"]

        for headers in (_auth(member), {}):
            seen = client.get(f"/v1/post/{artwork.id}/comments", headers=headers)
            assert seen.json()["items"] == []

    def test_comment_like_not_counted(self, client, db, ghost, member, artwork):
        comment = Comment(post_id=artwork.id, author_id=member.id, body="hi", depth=0)
        db.add(comment)
        db.commit()
        r = client.put(f"/v1/post/comments/{comment.id}/like", headers=_auth(ghost))
        assert r.status_code in (200, 201, 204), r.text
        with see_reserved(db):
            assert db.query(CommentLike).count() == 1

        seen = client.get(f"/v1/post/{artwork.id}/comments", headers=_auth(member))
        assert seen.json()["items"][0]["like_count"] == 0
        own = client.get(f"/v1/post/{artwork.id}/comments", headers=_auth(ghost))
        assert own.json()["items"][0]["like_count"] == 1


class TestProfileAndFollows:
    def test_profile_hidden_from_others(self, client, ghost, member, moderator):
        for headers in (_auth(member), _auth(moderator), {}):
            r = client.get(f"/v1/user/u/{ghost.public_sqid}", headers=headers)
            assert r.status_code == 404
        own = client.get(f"/v1/user/u/{ghost.public_sqid}", headers=_auth(ghost))
        assert own.status_code == 200
        assert own.json()["handle"] == ghost.handle

    def test_not_in_browse(self, client, ghost, member):
        r = client.get("/v1/user/browse", headers=_auth(member))
        handles = [u["handle"] for u in r.json()["items"]]
        assert member.handle in handles
        assert ghost.handle not in handles

    def test_follow_not_counted(self, client, db, ghost, artist, member):
        r = client.post(f"/v1/user/u/{artist.public_sqid}/follow", headers=_auth(ghost))
        assert r.status_code == 200, r.text
        with see_reserved(db):
            assert db.query(Follow).filter(Follow.follower_id == ghost.id).count() == 1

        followers = client.get(
            f"/v1/user/u/{artist.public_sqid}/followers", headers=_auth(member)
        )
        assert followers.status_code == 200
        assert ghost.handle not in followers.text
        assert db.query(Follow).filter(Follow.following_id == artist.id).count() == 0

    def test_cannot_be_followed(self, client, ghost, member):
        r = client.post(f"/v1/user/u/{ghost.public_sqid}/follow", headers=_auth(member))
        assert r.status_code == 404

    def test_own_posts_stay_private(self, client, db, ghost, member):
        post = _make_post(db, owner=ghost, title="ghostart")
        feed = client.get("/v1/post", headers=_auth(member))
        assert post.id not in [p["id"] for p in feed.json()["items"]]
        url = f"/v1/p/{post.public_sqid}"
        assert client.get(url, headers=_auth(member)).status_code == 404
        assert client.get(url, headers=_auth(ghost)).status_code == 200


class TestPulseAndViews:
    def test_public_pulse_excludes(self, client, db, ghost, member, artwork):
        client.put(f"/v1/post/{artwork.id}/reactions/🔥", headers=_auth(ghost))
        client.post(
            f"/v1/post/{artwork.id}/comments",
            json={"body": "review comment"},
            headers=_auth(ghost),
        )
        r = client.get("/v1/pulse", headers=_auth(member))
        assert r.status_code == 200
        assert ghost.handle not in r.text
        assert "review comment" not in r.text

    def test_views_not_recorded(self, client, monkeypatch, ghost, member, artwork):
        from app import tasks

        recorded = []
        monkeypatch.setattr(
            tasks.write_view_event, "delay", lambda data: recorded.append(data)
        )
        r = client.post(f"/v1/post/{artwork.id}/view", headers=_auth(ghost))
        assert r.status_code == 204
        assert recorded == []
        r = client.post(f"/v1/post/{artwork.id}/view", headers=_auth(member))
        assert r.status_code == 201
        assert len(recorded) == 1


class TestSharedCache:
    """A reserved member's view holds rows nobody else may see, so it must
    neither fill nor read the cache other readers share."""

    @pytest.fixture
    def store(self, monkeypatch) -> dict:
        from app import cache

        data: dict = {}

        class _Redis:
            def get(self, key):
                return data.get(key)

            def setex(self, key, ttl, value):
                data[key] = value

        monkeypatch.setattr(cache, "get_redis_client", lambda: _Redis())
        return data

    def test_reserved_request_skips_cache(self, client, store, ghost, member, artwork):
        assert client.get("/v1/post/recent", headers=_auth(ghost)).status_code == 200
        assert store == {}
        assert client.get("/v1/post/recent", headers=_auth(member)).status_code == 200
        assert len(store) == 1

        # A poisoned entry is not served to the reserved member either way,
        # and an ordinary member's entry is not replaced by theirs.
        before = dict(store)
        client.put(f"/v1/post/{artwork.id}/reactions/🔥", headers=_auth(ghost))
        assert client.get("/v1/post/recent", headers=_auth(ghost)).status_code == 200
        assert store == before


class TestLock:
    def test_cannot_change_handle(self, client, ghost):
        r = client.patch(
            f"/user/{ghost.user_key}",
            headers=_auth(ghost),
            json={"handle": "somethingelse"},
        )
        assert r.status_code == 403, r.text

    def test_can_edit_bio(self, client, ghost):
        r = client.patch(
            f"/user/{ghost.user_key}", headers=_auth(ghost), json={"bio": "hello"}
        )
        assert r.status_code == 200, r.text

    def test_cannot_delete_account(self, client, db, ghost):
        r = client.post("/v1/user/delete-account", headers=_auth(ghost))
        assert r.status_code == 403, r.text
        with see_reserved(db):
            db.expire_all()
            assert db.get(User, ghost.id).deactivated is False

    def test_moderator_cannot_reach_it(self, client, ghost, moderator):
        r = client.post(
            f"/admin/user/{ghost.public_sqid}/ban",
            headers=_auth(moderator),
            json={"reason": "x"},
        )
        assert r.status_code == 404, r.text

    def test_orm_refuses_standing_and_delete(self, db, ghost):
        with see_reserved(db):
            user = db.get(User, ghost.id)
            user.reputation = 50
            with pytest.raises(AppError):
                db.commit()
            db.rollback()
            db.delete(user)
            with pytest.raises(AppError):
                db.commit()
            db.rollback()

    def test_handle_and_email_stay_taken(self, client, db, ghost):
        assert is_handle_taken(db, ghost.handle) is True
        r = client.post(
            "/v1/auth/register",
            json={"email": ghost.email, "password": "Str0ng-Passw0rd!x"},
        )
        assert r.status_code in (400, 409), r.text


class TestCleanupReachesHiddenRows:
    def test_post_delete_cascades_over_reserved_rows(self, db, ghost, artwork):
        db.add(Reaction(post_id=artwork.id, user_id=ghost.id, emoji="🔥"))
        db.add(Comment(post_id=artwork.id, author_id=ghost.id, body="x", depth=0))
        db.commit()
        post_id = artwork.id

        post = db.query(Post).filter(Post.id == post_id).one()
        assert post.reactions == [] and post.comments == []  # loaded filtered
        db.delete(post)
        db.commit()  # would fail on the reactions/comments foreign keys

        with see_reserved(db):
            assert db.query(Reaction).filter(Reaction.post_id == post_id).count() == 0
            assert db.query(Comment).filter(Comment.post_id == post_id).count() == 0


class TestModeratorSurfaces:
    def test_reserved_feed(self, client, db, ghost, member, moderator, artist, artwork):
        client.put(f"/v1/post/{artwork.id}/reactions/🔥", headers=_auth(ghost))
        client.put(f"/v1/post/{artwork.id}/reactions/🔥", headers=_auth(member))
        client.post(
            f"/v1/post/{artwork.id}/comments",
            json={"body": "review comment"},
            headers=_auth(ghost),
        )
        client.post(f"/v1/user/u/{artist.public_sqid}/follow", headers=_auth(ghost))

        normal = client.get("/admin/pulse", headers=_auth(moderator))
        assert normal.status_code == 200
        assert ghost.handle not in normal.text

        r = client.get(
            "/admin/pulse", params={"reserved": True}, headers=_auth(moderator)
        )
        assert r.status_code == 200, r.text
        items = r.json()["items"]
        assert {i["actor_handle"] for i in items} == {ghost.handle}
        assert {i["type"] for i in items} == {
            "post_reaction",
            "comment",
            "follow",
            "profile",
        }
        follow = next(i for i in items if i["type"] == "follow")
        assert follow["target_handle"] == artist.handle

        # The opt-in does not leak into the moderator's later requests.
        again = client.get("/admin/pulse", headers=_auth(moderator))
        assert ghost.handle not in again.text

    def test_reserved_feed_is_moderator_only(self, client, member):
        r = client.get("/admin/pulse", params={"reserved": True}, headers=_auth(member))
        assert r.status_code == 403

    def test_report_reaches_moderators_labelled(
        self, client, db, ghost, moderator, artwork
    ):
        r = client.post(
            "/v1/report",
            json={
                "target_type": "post",
                "target_id": str(artwork.id),
                "reason_code": "harassment",
            },
            headers=_auth(ghost),
        )
        assert r.status_code == 201, r.text
        assert db.query(Report).count() == 1

        listing = client.get("/v1/report?status=open", headers=_auth(moderator))
        assert listing.status_code == 200
        (item,) = listing.json()["items"]
        assert item["reporter_handle"] == f"{ghost.handle} (reserved account)"


class TestQueryShapes:
    """The filter rides on every SELECT, whatever its shape."""

    def test_aliased_join_target(self, db, ghost, member, artwork):
        # Regression: a criteria that is not re-pointed at the alias names
        # the base table inside the JOIN and the statement fails outright.
        from sqlalchemy.orm import aliased

        db.add(Reaction(post_id=artwork.id, user_id=ghost.id, emoji="🔥"))
        db.add(Reaction(post_id=artwork.id, user_id=member.id, emoji="🔥"))
        db.commit()

        liked = aliased(Post)
        reactor = aliased(User)
        rows = (
            db.query(Reaction.id, reactor.handle)
            .join(liked, liked.id == Reaction.post_id)
            .join(reactor, reactor.id == Reaction.user_id)
            .filter(liked.owner_id == artwork.owner_id)
            .all()
        )
        assert [handle for _, handle in rows] == [member.handle]

    def test_subquery_exists_and_count(self, db, ghost, member, artwork):
        from sqlalchemy import exists, func

        db.add(Reaction(post_id=artwork.id, user_id=ghost.id, emoji="🔥"))
        db.commit()

        counts = (
            db.query(Reaction.post_id, func.count().label("n"))
            .group_by(Reaction.post_id)
            .subquery()
        )
        assert db.query(counts.c.n).all() == []
        has_reaction = exists().where(Reaction.post_id == Post.id)
        assert db.query(Post.id).filter(has_reaction).all() == []
        assert db.query(func.count(Reaction.id)).scalar() == 0
        ghost_id = ghost.id
        db.expunge(ghost)  # or the identity map answers without a SELECT
        assert db.get(User, ghost_id) is None

        with see_reserved(db):
            assert db.query(func.count(Reaction.id)).scalar() == 1


class TestOrdinaryMembersUnaffected:
    def test_anonymous_reactions_still_counted(self, client, db, artwork):
        db.add(
            Reaction(post_id=artwork.id, user_id=None, user_ip="1.2.3.4", emoji="🔥")
        )
        db.commit()
        r = client.get(f"/v1/post/{artwork.id}/reactions")
        assert r.json()["totals"] == {"🔥": 1}
