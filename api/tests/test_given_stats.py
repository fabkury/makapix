"""Given stats (docs/given-stats/): what a member gave to other artists.

Views and Impressions given are per-member counters bumped at ingestion and
reconciled by the nightly rollup (settled + raw after the watermark);
reactions given and following are counted on read; the "Displayed on" switch
hides the Views/Impressions pair from everyone but the member.
"""

from __future__ import annotations

import uuid
from datetime import datetime, time, timedelta, timezone

import pytest

from app import models
from app.auth import create_access_token
from app.services import given_stats
from app.services.view_metrics import set_view_watermark
from app.sqids_config import encode_id

NOW = datetime.now(timezone.utc)


def _user(db, prefix: str, **kw) -> models.User:
    user = models.User(
        handle=f"{prefix}_{uuid.uuid4().hex[:6]}",
        email=f"{uuid.uuid4().hex[:8]}@e.com",
        email_verified=True,
        **kw,
    )
    db.add(user)
    db.flush()
    user.public_sqid = encode_id(user.id)
    db.commit()
    return user


def _post(db, owner, **kw) -> models.Post:
    p = models.Post(
        owner_id=owner.id, title="t", storage_key=uuid.uuid4(), kind="artwork", **kw
    )
    db.add(p)
    db.flush()
    p.public_sqid = encode_id(p.id)
    db.commit()
    return p


@pytest.fixture
def author(db):
    return _user(db, "author")


@pytest.fixture
def member(db):
    return _user(db, "member")


def _utc_day(days_ago: int, hour: int = 12) -> datetime:
    day = datetime.now(timezone.utc).date() - timedelta(days=days_ago)
    return datetime.combine(day, time(hour=hour), tzinfo=timezone.utc)


def _raw(db, post, when, *, view_type="view", user=None):
    db.add(
        models.ViewEvent(
            post_id=post.id,
            viewer_user_id=user.id if user else None,
            viewer_ip_hash=uuid.uuid4().hex,
            device_type="desktop",
            view_source="web",
            view_type=view_type,
            created_at=when,
        )
    )


def _row(db, user) -> models.UserGivenStats | None:
    db.expire_all()
    return db.get(models.UserGivenStats, user.id)


def _rollup(db):
    from app.tasks import rollup_view_events

    assert rollup_view_events.apply().get()["status"] == "success"
    db.expire_all()


def test_ingestion_bumps_the_member_who_gave(db, author, member, monkeypatch):
    from app import tasks

    monkeypatch.setattr("app.db.SessionLocal", lambda: db)
    monkeypatch.setattr(db, "close", lambda: None)
    post = _post(db, author)

    def event(view_type, user, **extra):
        return {
            "post_id": str(post.id),
            "viewer_user_id": str(user.id) if user else None,
            "viewer_ip_hash": "h",
            "device_type": "desktop",
            "view_source": "web",
            "view_type": view_type,
            "created_at": NOW.isoformat(),
            **extra,
        }

    tasks.write_view_event.run(event("view", member))
    tasks.write_view_event.run(event("impression", member))
    # An explicit Player showing is an Impression and a View (D18).
    tasks.write_view_event.run(event("impression", member, also_view=True))
    # Signed-out visitors give nothing to anyone's profile.
    tasks.write_view_event.run(event("view", None))
    tasks.write_view_event.run(event("impression", None))

    row = _row(db, member)
    assert (row.views_given, row.impressions_given) == (2, 2)
    assert (row.views_settled, row.impressions_settled) == (0, 0)
    assert db.query(models.UserGivenStats).count() == 1
    assert given_stats.get_given(db, member.id) == (2, 2)
    assert given_stats.get_given(db, author.id) == (0, 0)


def test_rollup_settles_and_reconciles(db, author, member):
    """Settled = consumed days, exact; shown = settled + raw after the
    watermark, whatever the increments said."""
    a, b = _post(db, author), _post(db, author)
    set_view_watermark(db, datetime.now(timezone.utc).date() - timedelta(days=3))
    # Day -2: artwork a viewed twice (one View), b once; 3 impressions.
    _raw(db, a, _utc_day(2, 9), user=member)
    _raw(db, a, _utc_day(2, 10), user=member)
    _raw(db, b, _utc_day(2, 11), user=member)
    for hour in (12, 13, 14):
        _raw(db, a, _utc_day(2, hour), view_type="impression", user=member)
    # Day -1: a again (a new day is a new View).
    _raw(db, a, _utc_day(1), user=member)
    # Today, not rolled yet: one view, one impression.
    _raw(db, b, _utc_day(0, 0), user=member)
    _raw(db, b, _utc_day(0, 0), view_type="impression", user=member)
    # Signed-out noise.
    _raw(db, a, _utc_day(2), user=None)
    # The shown counters drifted (lost increments, a doubled one).
    db.add(
        models.UserGivenStats(user_id=member.id, views_given=99, impressions_given=1)
    )
    db.commit()

    _rollup(db)

    row = _row(db, member)
    assert (row.views_settled, row.impressions_settled) == (3, 3)
    assert (row.views_given, row.impressions_given) == (4, 4)
    assert db.query(models.UserGivenStats).count() == 1

    # Next night nothing new is complete: running again changes nothing.
    _rollup(db)
    row = _row(db, member)
    assert (row.views_settled, row.views_given) == (3, 4)
    assert (row.impressions_settled, row.impressions_given) == (3, 4)


def test_reconcile_creates_missing_rows(db, author, member):
    """Raw events whose increment never landed still get counted."""
    post = _post(db, author)
    _raw(db, post, _utc_day(0, 0), user=member)
    _raw(db, post, _utc_day(0, 0), view_type="impression", user=member)
    db.commit()

    assert given_stats.reconcile_given(db) == 1
    db.commit()
    assert given_stats.get_given(db, member.id) == (1, 1)
    assert given_stats.reconcile_given(db) == 0


def test_zero_start_baseline_cancels_events_from_before(db, author, member):
    """The migration's negative baseline (S3): un-rolled events that predate
    the release never show, before or after their day rolls up."""
    post = _post(db, author)
    set_view_watermark(db, datetime.now(timezone.utc).date() - timedelta(days=2))
    _raw(db, post, _utc_day(1, 8), user=member)
    _raw(db, post, _utc_day(1, 9), view_type="impression", user=member)
    _raw(db, post, _utc_day(1, 10), view_type="impression", user=member)
    # What the migration writes for those three rows.
    db.add(
        models.UserGivenStats(
            user_id=member.id, views_settled=-1, impressions_settled=-2
        )
    )
    db.commit()

    given_stats.reconcile_given(db)
    db.commit()
    assert given_stats.get_given(db, member.id) == (0, 0)

    # After the release: one more impression today.
    _raw(db, post, _utc_day(0, 0), view_type="impression", user=member)
    db.commit()
    _rollup(db)

    row = _row(db, member)
    assert (row.views_settled, row.impressions_settled) == (0, 0)
    assert (row.views_given, row.impressions_given) == (0, 1)


def test_settle_skips_deleted_members(db, member):
    given_stats.settle_given(db, {member.id: (1, 2), 987654321: (5, 5)})
    db.commit()
    assert db.query(models.UserGivenStats).count() == 1
    row = _row(db, member)
    assert (row.views_settled, row.impressions_settled) == (1, 2)


def _profile_stats(client, user, viewer=None):
    headers = (
        {"Authorization": f"Bearer {create_access_token(viewer)}"} if viewer else {}
    )
    response = client.get(f"/user/u/{user.public_sqid}/profile", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["stats"]


def test_profile_reports_given_stats(client, db, author, member):
    other = _user(db, "other")
    visible = _post(db, author)
    hidden = _post(db, author, hidden_by_user=True)
    own = _post(db, member)
    for post, emoji in ((visible, "❤️"), (visible, "👍"), (hidden, "❤️"), (own, "❤️")):
        db.add(models.Reaction(post_id=post.id, user_id=member.id, emoji=emoji))
    db.add(models.Follow(follower_id=member.id, following_id=author.id))
    db.add(models.Follow(follower_id=member.id, following_id=other.id))
    db.add(models.Follow(follower_id=other.id, following_id=member.id))
    db.add(
        models.UserGivenStats(user_id=member.id, views_given=7, impressions_given=40)
    )
    db.commit()

    stats = _profile_stats(client, member)
    assert stats["following_count"] == 2
    assert stats["follower_count"] == 1
    # Others' visible artworks only: not the hidden one, not their own.
    assert stats["total_reactions_given"] == 2
    assert stats["total_views_given"] == 7
    assert stats["total_impressions_given"] == 40

    # Someone who gave nothing has zeros, not nulls.
    stats = _profile_stats(client, other)
    assert stats["total_views_given"] == 0
    assert stats["total_impressions_given"] == 0
    assert stats["total_reactions_given"] == 0


def test_displayed_on_switch_hides_views_and_impressions_given(
    client, db, author, member
):
    post = _post(db, author)
    db.add(models.Reaction(post_id=post.id, user_id=member.id, emoji="❤️"))
    db.add(models.Follow(follower_id=member.id, following_id=author.id))
    db.add(
        models.UserGivenStats(user_id=member.id, views_given=7, impressions_given=40)
    )
    member.show_in_impression_lists = False
    db.commit()

    for viewer in (None, author):
        stats = _profile_stats(client, member, viewer)
        assert stats["total_views_given"] is None
        assert stats["total_impressions_given"] is None
        # Reactions given and following stay public.
        assert stats["total_reactions_given"] == 1
        assert stats["following_count"] == 1

    # The member still sees their own numbers.
    stats = _profile_stats(client, member, member)
    assert stats["total_views_given"] == 7
    assert stats["total_impressions_given"] == 40
