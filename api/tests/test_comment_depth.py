"""
Comment nesting limit: depth 0 (on the artwork), 1 and 2 are stored; a reply to
a depth-2 comment is refused with 400 `comment_too_deep`. The website answers a
depth-2 comment with a sibling instead (web/src/lib/comments.ts).
"""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.models import Comment

from tests.test_comment_author_sqid import _auth, _make_post, _make_user


def _thread(db: Session, post, author) -> list[Comment]:
    """A → B → C: one comment at each of the depths 0, 1, 2."""
    chain: list[Comment] = []
    for depth in range(3):
        c = Comment(
            post_id=post.id,
            author_id=author.id,
            parent_id=chain[-1].id if chain else None,
            depth=depth,
            body=f"depth {depth}",
        )
        db.add(c)
        db.commit()
        db.refresh(c)
        chain.append(c)
    return chain


class TestCommentDepth:
    def test_reply_to_deepest_comment_is_refused(self, client, db):
        author = _make_user(db, handle_prefix="depth_author")
        post = _make_post(db, owner=author, title="depth_post")
        _, _, c = _thread(db, post, author)

        r = client.post(
            f"/v1/post/{post.id}/comments",
            json={"body": "too deep", "parent_id": str(c.id)},
            headers=_auth(author),
        )
        assert r.status_code == 400
        assert r.json()["error"]["code"] == "comment_too_deep"

    def test_sibling_of_deepest_comment_is_accepted(self, client, db):
        author = _make_user(db, handle_prefix="depth_author")
        post = _make_post(db, owner=author, title="depth_post")
        _, b, _ = _thread(db, post, author)

        r = client.post(
            f"/v1/post/{post.id}/comments",
            json={"body": "next to C", "parent_id": str(b.id)},
            headers=_auth(author),
        )
        assert r.status_code == 201
        assert r.json()["depth"] == 2
        assert r.json()["parent_id"] == str(b.id)
