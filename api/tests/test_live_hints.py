"""Live hints (app/live.py) — docs/live-updates-push/README.md §1.

The ORM hook turns committed changes into hints; the bus throttles and
broadcasts them. The stream itself is exercised out-of-band (a long-lived
SSE response hangs the synchronous TestClient).
"""

from __future__ import annotations

import asyncio

import pytest
from sqlalchemy.orm import Session

from app import live
from app.models import Comment, CommentLike, Reaction
from app.services import reactions as reactions_service

from test_social_notification_actor_sqid import _make_post, _make_user


@pytest.fixture
def hints(monkeypatch) -> list[dict]:
    captured: list[dict] = []
    monkeypatch.setattr(live, "publish", lambda items: captured.extend(items))
    return captured


@pytest.fixture
def owner(db: Session):
    return _make_user(db, handle_prefix="live_owner")


@pytest.fixture
def member(db: Session):
    return _make_user(db, handle_prefix="live_member")


def _topics(hints: list[dict]) -> set[str]:
    return {h["topic"] for h in hints}


def test_new_public_post_hints_recent_feed_and_pulse(db, owner, hints):
    post = _make_post(db, owner=owner, title="live_new")
    recent = [h for h in hints if h["topic"] == live.FEED_RECENT]
    assert recent == [
        {
            "topic": live.FEED_RECENT,
            "author": owner.public_sqid,
            "post": post.public_sqid,
        }
    ]
    assert live.PULSE in _topics(hints)


def test_reaction_hints_the_post(db, owner, member, hints):
    post = _make_post(db, owner=owner, title="live_rx")
    hints.clear()
    db.add(Reaction(post_id=post.id, user_id=member.id, emoji="❤️"))
    db.commit()
    assert {"topic": live.POST_REACTIONS, "post": post.public_sqid} in hints
    assert live.PULSE in _topics(hints)

    hints.clear()
    reactions_service.remove_reaction(db, post_id=post.id, emoji="❤️", user=member)
    assert [h["topic"] for h in hints] == [live.POST_REACTIONS]
    assert "_user" not in hints[0]


def test_comment_and_comment_like_hint_comments(db, owner, member, hints):
    post = _make_post(db, owner=owner, title="live_cm")
    hints.clear()
    comment = Comment(post_id=post.id, author_id=member.id, body="hello")
    db.add(comment)
    db.commit()
    assert {"topic": live.POST_COMMENTS, "post": post.public_sqid} in hints

    hints.clear()
    db.add(CommentLike(comment_id=comment.id, user_id=owner.id))
    db.commit()
    assert hints == [{"topic": live.POST_COMMENTS, "post": post.public_sqid}]

    hints.clear()
    comment.body = "edited"
    db.commit()
    assert hints == [{"topic": live.POST_COMMENTS, "post": post.public_sqid}]


def test_non_public_post_hints_only_its_owner(db, owner, member, hints):
    post = _make_post(db, owner=owner, title="live_pending")
    post.public_visibility = False
    db.commit()
    # Leaving public view is broadcast, so open clients drop the artwork.
    assert {"topic": live.POST, "post": post.public_sqid} in hints

    hints.clear()
    db.add(Reaction(post_id=post.id, user_id=member.id, emoji="❤️"))
    db.commit()
    assert hints == [
        {"topic": live.POST_REACTIONS, "post": post.public_sqid, "_user": owner.id}
    ]

    hints.clear()
    post.public_visibility = True
    db.commit()
    assert live.FEED_RECENT in _topics(hints)


def test_edit_hide_and_promote(db, owner, hints):
    post = _make_post(db, owner=owner, title="live_edit")
    hints.clear()
    post.title = "renamed"
    db.commit()
    assert hints == [{"topic": live.POST, "post": post.public_sqid}]

    hints.clear()
    post.promoted = True
    db.commit()
    assert _topics(hints) == {live.POST, live.FEED_PROMOTED, live.PULSE}

    hints.clear()
    post.view_count = (post.view_count or 0) + 1
    db.commit()
    assert hints == []


def test_reserved_actor_is_never_hinted(db, owner, hints):
    from test_reserved_accounts import _make_user as make_any_user

    ghost = make_any_user(db, handle_prefix="live_ghost", reserved=True)
    post = _make_post(db, owner=owner, title="live_reserved")
    hints.clear()
    db.add(Reaction(post_id=post.id, user_id=ghost.id, emoji="❤️"))
    db.commit()
    assert hints == []

    # Its own artwork is hinted to its own streams only.
    own = _make_post(db, owner=ghost, title="live_reserved_own")
    assert hints == [] or all(h.get("_user") == ghost.id for h in hints)
    hints.clear()
    own.title = "renamed"
    db.commit()
    assert hints == [{"topic": live.POST, "post": own.public_sqid, "_user": ghost.id}]


def test_rollback_sends_nothing(db, owner, member, hints):
    post = _make_post(db, owner=owner, title="live_rollback")
    hints.clear()
    db.add(Reaction(post_id=post.id, user_id=member.id, emoji="❤️"))
    db.flush()
    db.rollback()
    db.commit()
    assert hints == []


def test_bus_throttles_and_targets(monkeypatch):
    monkeypatch.setattr(live, "_EMIT_DELAY", 0.0)
    monkeypatch.setitem(live._WINDOWS, live.POST_REACTIONS, 0.05)
    monkeypatch.setitem(live._WINDOWS, live.POST, 0.05)

    async def scenario():
        bus = live.HintBus()
        everyone: asyncio.Queue = asyncio.Queue()
        owner_q: asyncio.Queue = asyncio.Queue()
        bus.attach(everyone, 1)
        bus.attach(owner_q, 2)

        hint = {"topic": live.POST_REACTIONS, "post": "abc"}
        for _ in range(5):
            bus.submit(dict(hint))
        await asyncio.sleep(0.01)
        assert everyone.qsize() == 1  # leading edge only
        await asyncio.sleep(0.1)
        assert everyone.qsize() == 2  # one trailing hint for the other four
        assert everyone.get_nowait() == (live.HINT, hint)

        bus.submit({"topic": live.POST, "post": "xyz", "_user": 2})
        await asyncio.sleep(0.01)
        assert everyone.qsize() == 1  # the trailing one; nothing private
        assert owner_q.get_nowait() == (live.HINT, hint)
        owner_q.get_nowait()
        assert owner_q.get_nowait() == (live.HINT, {"topic": live.POST, "post": "xyz"})

        bus.detach(everyone)
        bus.detach(owner_q)
        await asyncio.sleep(0.1)
        assert bus._cooling == {}

    asyncio.run(scenario())


def test_bridge_message_reaches_both_buses(monkeypatch):
    from app.services import event_bus

    submitted, notified = [], []

    class Loop:
        def is_closed(self):
            return False

        def call_soon_threadsafe(self, fn, *args):
            fn(*args)

    monkeypatch.setattr(event_bus, "_loop", Loop())
    monkeypatch.setattr(live.hint_bus, "submit", submitted.append)
    monkeypatch.setattr(
        event_bus.notification_bus,
        "publish_threadsafe",
        lambda user_id, payload: notified.append((user_id, payload)),
    )
    live.handle_bridge_message(
        '{"hints": [{"topic": "pulse"}], "notifications": [[7, {"id": "n"}]]}'
    )
    assert submitted == [{"topic": "pulse"}]
    assert notified == [(7, {"id": "n"})]
