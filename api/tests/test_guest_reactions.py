"""
Guest (signed-out) reactions and comments — docs/guest-reactions/.

The "who reacted" list ends with the guests as one count per emoji, and the
artwork's owner is notified by "A guest" for a guest's reaction or comment.
"""

from __future__ import annotations

import pytest
from sqlalchemy.orm import Session

from app.models import Reaction, SocialNotification, User
from app.services import social_notifications as sn_module

from test_social_notification_actor_sqid import _auth, _make_post, _make_user

HEART = "❤️"
THUMB = "👍"


@pytest.fixture
def owner(db: Session) -> User:
    return _make_user(db, handle_prefix="guest_rx_owner")


@pytest.fixture
def member(db: Session) -> User:
    return _make_user(db, handle_prefix="guest_rx_member")


@pytest.fixture
def post(db: Session, owner: User):
    return _make_post(db, owner=owner, title="guest_rx_post")


@pytest.fixture(autouse=True)
def limiter(monkeypatch) -> dict[str, int]:
    """An in-memory stand-in for the Redis rate limiter, fresh per test."""
    counts: dict[str, int] = {}

    def check(key: str, max_count: int, window_seconds: int = 3600) -> bool:
        counts[key] = counts.get(key, 0) + 1
        return counts[key] <= max_count

    monkeypatch.setattr(sn_module, "rate_limit_check", check)
    monkeypatch.setattr(
        sn_module.notification_bus, "publish_threadsafe", lambda *a, **k: None
    )
    return counts


def _notifications(db: Session, user: User) -> list[SocialNotification]:
    db.expire_all()
    return (
        db.query(SocialNotification)
        .filter(SocialNotification.user_id == user.id)
        .order_by(SocialNotification.created_at)
        .all()
    )


class TestReactionUsersGuests:
    def test_guests_are_counted_per_emoji(self, client, db, post, member):
        db.add_all(
            [
                Reaction(post_id=post.id, user_id=member.id, emoji=HEART),
                Reaction(post_id=post.id, user_ip="198.51.100.1", emoji=HEART),
                Reaction(post_id=post.id, user_ip="198.51.100.2", emoji=HEART),
                Reaction(post_id=post.id, user_ip="198.51.100.1", emoji=THUMB),
            ]
        )
        db.commit()

        r = client.get(f"/v1/post/{post.id}/reaction-users")
        assert r.status_code == 200
        body = r.json()
        assert [i["user_handle"] for i in body["items"]] == [member.handle]
        assert body["total"] == 1
        assert body["guests"] == [
            {"emoji": HEART, "count": 2},
            {"emoji": THUMB, "count": 1},
        ]
        assert body["guest_total"] == 3

    def test_no_guests_is_an_empty_list(self, client, db, post, member):
        db.add(Reaction(post_id=post.id, user_id=member.id, emoji=HEART))
        db.commit()

        body = client.get(f"/v1/post/{post.id}/reaction-users").json()
        assert body["guests"] == []
        assert body["guest_total"] == 0


class TestGuestReactionNotification:
    def test_guest_reaction_notifies_the_owner(self, client, db, post, owner):
        r = client.put(f"/v1/post/{post.id}/reactions/{HEART}")
        assert r.status_code == 204

        rows = _notifications(db, owner)
        assert len(rows) == 1
        n = rows[0]
        assert n.notification_type == "reaction"
        assert n.actor_id is None
        assert n.actor_handle == "A guest"
        assert n.actor_avatar_url is None
        assert n.emoji == HEART

        item = client.get("/v1/social-notifications/", headers=_auth(owner)).json()[
            "items"
        ][0]
        assert item["actor_public_sqid"] is None
        assert item["actor_handle"] == "A guest"

    def test_toggling_does_not_notify_again(self, client, db, post, owner):
        for _ in range(3):
            assert (
                client.put(f"/v1/post/{post.id}/reactions/{HEART}").status_code == 204
            )
            assert (
                client.delete(f"/v1/post/{post.id}/reactions/{HEART}").status_code
                == 204
            )

        assert len(_notifications(db, owner)) == 1

    def test_another_emoji_notifies_again(self, client, db, post, owner):
        client.put(f"/v1/post/{post.id}/reactions/{HEART}")
        client.put(f"/v1/post/{post.id}/reactions/{THUMB}")

        assert [n.emoji for n in _notifications(db, owner)] == [HEART, THUMB]

    def test_hourly_cap_per_guest_and_owner(self, client, db, owner, monkeypatch):
        monkeypatch.setattr(sn_module, "MAX_GUEST_NOTIFICATIONS_PER_HOUR_PER_PAIR", 2)
        for i in range(3):
            p = _make_post(db, owner=owner, title=f"guest_rx_cap_{i}")
            assert client.put(f"/v1/post/{p.id}/reactions/{HEART}").status_code == 204

        assert len(_notifications(db, owner)) == 2

    def test_member_reaction_is_unchanged(self, client, db, post, owner, member):
        r = client.put(f"/v1/post/{post.id}/reactions/{HEART}", headers=_auth(member))
        assert r.status_code == 204

        rows = _notifications(db, owner)
        assert len(rows) == 1
        assert rows[0].actor_id == member.id
        assert rows[0].actor_handle == member.handle


class TestGuestCommentNotification:
    def test_guest_comment_notifies_the_owner(self, client, db, post, owner):
        r = client.post(f"/v1/post/{post.id}/comments", json={"body": "Lovely!"})
        assert r.status_code == 201

        rows = _notifications(db, owner)
        assert len(rows) == 1
        n = rows[0]
        assert n.notification_type == "comment"
        assert n.actor_id is None
        assert n.actor_handle == "A guest"
        assert n.comment_preview == "Lovely!"

    def test_guest_reply_to_a_member_says_a_guest(
        self, client, db, post, owner, member
    ):
        parent = client.post(
            f"/v1/post/{post.id}/comments",
            json={"body": "First"},
            headers=_auth(member),
        ).json()
        r = client.post(
            f"/v1/post/{post.id}/comments",
            json={"body": "Reply", "parent_id": parent["id"]},
        )
        assert r.status_code == 201

        replies = [
            n
            for n in _notifications(db, member)
            if n.notification_type == "comment_reply"
        ]
        assert len(replies) == 1
        assert replies[0].actor_handle == "A guest"
