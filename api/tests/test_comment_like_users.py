"""
Tests for GET /post/comments/{id}/like-users (docs/comment-actions/): members
only, 404 for a comment the viewer may not see, likers in a block with the
viewer left out, and `total` counting what the viewer may see.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.auth import create_access_token
from app.models import Comment, CommentLike, Post, PostFile, User, UserBlock
from app.sqids_config import encode_id, encode_user_id
from app.vault import compute_storage_shard


def _make_user(db: Session, *, handle_prefix: str, roles: list[str]) -> User:
    unique_id = str(uuid.uuid4())[:8]
    user = User(
        handle=f"{handle_prefix}_{unique_id}",
        email=f"{handle_prefix}_{unique_id}@example.com",
        roles=roles,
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


def _make_comment(
    db: Session,
    *,
    post: Post,
    author: User,
    body: str = "original text",
    parent: Comment | None = None,
) -> Comment:
    comment = Comment(
        post_id=post.id,
        author_id=author.id,
        depth=parent.depth + 1 if parent else 0,
        parent_id=parent.id if parent else None,
        body=body,
    )
    db.add(comment)
    db.commit()
    db.refresh(comment)
    return comment


def _auth(user: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user)}"}


@pytest.fixture
def moderator(db: Session) -> User:
    return _make_user(db, handle_prefix="mod", roles=["user", "moderator"])


@pytest.fixture
def author(db: Session) -> User:
    return _make_user(db, handle_prefix="author", roles=["user"])


@pytest.fixture
def artist(db: Session) -> User:
    return _make_user(db, handle_prefix="artist", roles=["user"])


@pytest.fixture
def viewer(db: Session) -> User:
    return _make_user(db, handle_prefix="viewer", roles=["user"])


def _like(db: Session, comment: Comment, user: User) -> None:
    db.add(CommentLike(comment_id=comment.id, user_id=user.id))
    db.commit()


def _url(comment: Comment) -> str:
    return f"/post/comments/{comment.id}/like-users"


def _handles(resp) -> list[str]:
    return [item["user_handle"] for item in resp.json()["items"]]


def test_logged_out_gets_401(client: TestClient, db: Session, artist, author):
    comment = _make_comment(
        db, post=_make_post(db, owner=artist, title="a"), author=author
    )
    _like(db, comment, artist)

    resp = client.get(_url(comment))

    assert resp.status_code == 401
    assert "items" not in resp.json()


def test_member_sees_likers(client: TestClient, db: Session, artist, author, viewer):
    comment = _make_comment(
        db, post=_make_post(db, owner=artist, title="b"), author=author
    )
    _like(db, comment, artist)
    _like(db, comment, viewer)

    resp = client.get(_url(comment), headers=_auth(viewer))

    assert resp.status_code == 200
    body = resp.json()
    assert body["total"] == 2
    assert sorted(_handles(resp)) == sorted([artist.handle, viewer.handle])
    item = next(i for i in body["items"] if i["user_handle"] == artist.handle)
    assert item["user_public_sqid"] == artist.public_sqid
    assert "created_at" in item


def test_no_likes_is_empty_list(
    client: TestClient, db: Session, artist, author, viewer
):
    comment = _make_comment(
        db, post=_make_post(db, owner=artist, title="c"), author=author
    )

    resp = client.get(_url(comment), headers=_auth(viewer))

    assert resp.status_code == 200
    assert resp.json() == {"items": [], "total": 0}


def test_unknown_comment_is_404(client: TestClient, viewer):
    resp = client.get(
        f"/post/comments/{uuid.uuid4()}/like-users", headers=_auth(viewer)
    )

    assert resp.status_code == 404
    assert resp.json()["code"] == "comment_not_found"


@pytest.mark.parametrize(
    "flag", ["hidden_by_mod", "deleted_by_owner", "deleted_by_mod"]
)
def test_hidden_or_deleted_comment_is_404_except_for_moderators(
    client: TestClient, db: Session, artist, author, viewer, moderator, flag
):
    comment = _make_comment(
        db, post=_make_post(db, owner=artist, title="d"), author=author
    )
    _like(db, comment, artist)
    setattr(comment, flag, True)
    db.commit()

    assert client.get(_url(comment), headers=_auth(viewer)).status_code == 404
    # Not even the comment's own author: there is nothing to show a member.
    assert client.get(_url(comment), headers=_auth(author)).status_code == 404
    mod = client.get(_url(comment), headers=_auth(moderator))
    assert mod.status_code == 200
    assert _handles(mod) == [artist.handle]


def test_comment_on_hidden_artwork_is_404(
    client: TestClient, db: Session, artist, author, viewer
):
    post = _make_post(db, owner=artist, title="e")
    comment = _make_comment(db, post=post, author=author)
    _like(db, comment, author)
    post.hidden_by_user = True
    db.commit()

    assert client.get(_url(comment), headers=_auth(viewer)).status_code == 404
    # The artwork's owner still sees their own hidden post, so its comments too.
    assert client.get(_url(comment), headers=_auth(artist)).status_code == 200


def test_blocked_likers_are_left_out_in_both_directions(
    client: TestClient, db: Session, artist, author, viewer
):
    comment = _make_comment(
        db, post=_make_post(db, owner=artist, title="f"), author=author
    )
    blocked_by_viewer = _make_user(db, handle_prefix="blockedbyme", roles=["user"])
    blocked_viewer = _make_user(db, handle_prefix="blockedme", roles=["user"])
    for liker in (artist, blocked_by_viewer, blocked_viewer):
        _like(db, comment, liker)
    db.add(UserBlock(blocker_id=viewer.id, blocked_id=blocked_by_viewer.id))
    db.add(UserBlock(blocker_id=blocked_viewer.id, blocked_id=viewer.id))
    db.commit()

    resp = client.get(_url(comment), headers=_auth(viewer))

    assert _handles(resp) == [artist.handle]
    assert resp.json()["total"] == 1
    # Someone outside those blocks still sees all three.
    other = client.get(_url(comment), headers=_auth(author))
    assert other.json()["total"] == 3


def test_reserved_liker_is_hidden_from_other_members(
    client: TestClient, db: Session, artist, author, viewer
):
    comment = _make_comment(
        db, post=_make_post(db, owner=artist, title="g"), author=author
    )
    reserved = _make_user(db, handle_prefix="reserved", roles=["user"])
    reserved.reserved = True
    db.commit()
    _like(db, comment, reserved)
    _like(db, comment, artist)

    resp = client.get(_url(comment), headers=_auth(viewer))

    assert _handles(resp) == [artist.handle]
    assert resp.json()["total"] == 1


def test_like_count_is_still_public(client: TestClient, db: Session, artist, author):
    post = _make_post(db, owner=artist, title="h")
    comment = _make_comment(db, post=post, author=author)
    _like(db, comment, artist)

    resp = client.get(f"/post/{post.id}/comments")

    assert resp.status_code == 200
    assert resp.json()["items"][0]["like_count"] == 1
