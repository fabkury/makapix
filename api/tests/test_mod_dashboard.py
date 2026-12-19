"""
Tests for what the app's moderator dashboard reads (docs/mod-dashboard/):
`author_context` on the approval queue, the Pulse filters and the metric
windows.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy.orm import Session

from app.models import Comment, Post, Report, User

from tests.test_reports import _auth, _make_post, _make_user


@pytest.fixture
def moderator(db: Session) -> User:
    return _make_user(db, handle_prefix="mod", roles=["user", "moderator"])


@pytest.fixture
def artist(db: Session) -> User:
    return _make_user(db, handle_prefix="artist", roles=["user"])


def _pending_post(db: Session, owner: User, title: str = "pending") -> Post:
    post = _make_post(db, owner=owner, title=title)
    post.public_visibility = False
    post.pending_listing = "first"
    db.commit()
    db.refresh(post)
    return post


def _report(db: Session, target_type: str, target_id: str, status: str = "open"):
    db.add(
        Report(
            target_type=target_type,
            target_id=target_id,
            reason_code="spam",
            status=status,
        )
    )
    db.commit()


def _queue(client, moderator) -> dict[int, dict]:
    r = client.get("/admin/pending-approval", headers=_auth(moderator))
    assert r.status_code == 200, r.text
    return {item["id"]: item for item in r.json()["items"]}


class TestConfig:
    def test_dashboard_words_are_advertised(self, client):
        words = client.get("/config").json()["moderation"]["dashboard"]
        assert "author_context" in words


class TestAuthorContext:
    def test_a_first_upload(self, client, db, moderator, artist):
        post = _pending_post(db, artist)
        assert _queue(client, moderator)[post.id]["author_context"] == {
            "posts_public": 0,
            "posts_pending": 1,
            "posts_declined": 0,
            "posts_hidden_by_mod": 0,
            "open_reports": 0,
            "banned_until": None,
            "requeued": False,
        }

    def test_counts_are_the_authors_own(self, client, db, moderator, artist):
        other = _make_user(db, handle_prefix="other", roles=["user"])
        _make_post(db, owner=other, title="not mine")
        _make_post(db, owner=artist, title="public one")
        _make_post(db, owner=artist, title="public two")
        hidden = _make_post(db, owner=artist, title="hidden")
        hidden.hidden_by_mod = True
        declined = _pending_post(db, artist, "declined")
        declined.public_declined_at = datetime.now(timezone.utc)
        db.commit()
        first = _pending_post(db, artist, "first")
        second = _pending_post(db, artist, "second")

        queue = _queue(client, moderator)
        assert declined.id not in queue
        for post in (first, second):
            context = queue[post.id]["author_context"]
            assert context["posts_public"] == 2
            assert context["posts_pending"] == 2
            assert context["posts_declined"] == 1
            assert context["posts_hidden_by_mod"] == 1

    def test_open_reports_on_member_artworks_and_comments(
        self, client, db, moderator, artist
    ):
        post = _pending_post(db, artist)
        public = _make_post(db, owner=artist, title="public")
        comment = Comment(post_id=public.id, author_id=artist.id, body="hello")
        db.add(comment)
        db.commit()
        _report(db, "user", artist.public_sqid)
        _report(db, "post", str(public.id))
        _report(db, "comment", str(comment.id))
        _report(db, "post", str(public.id), status="resolved")
        # A comment by someone else on the artist's post is not theirs.
        stranger = _make_user(db, handle_prefix="str", roles=["user"])
        theirs = Comment(post_id=public.id, author_id=stranger.id, body="hi")
        db.add(theirs)
        db.commit()
        _report(db, "comment", str(theirs.id))

        context = _queue(client, moderator)[post.id]["author_context"]
        assert context["open_reports"] == 3

    def test_ban_shows_only_while_in_force(self, client, db, moderator, artist):
        post = _pending_post(db, artist)
        artist.banned_until = datetime.now(timezone.utc) - timedelta(days=1)
        db.commit()
        assert (
            _queue(client, moderator)[post.id]["author_context"]["banned_until"] is None
        )
        artist.banned_until = datetime.now(timezone.utc) + timedelta(days=1)
        db.commit()
        assert _queue(client, moderator)[post.id]["author_context"]["banned_until"]

    def test_requeued_when_it_was_public_before(self, client, db, moderator, artist):
        post = _pending_post(db, artist)
        post.pending_listing = None  # as approve-public leaves it
        db.commit()
        assert _queue(client, moderator)[post.id]["author_context"]["requeued"] is True

    def test_other_admin_lists_do_not_carry_it(self, client, db, moderator, artist):
        _pending_post(db, artist)
        r = client.get("/admin/recent-posts", headers=_auth(moderator))
        assert r.status_code == 200
        assert all("author_context" not in item for item in r.json()["items"])


def _pulse(client, moderator, **params) -> list[dict]:
    r = client.get("/admin/pulse", headers=_auth(moderator), params=params)
    assert r.status_code == 200, r.text
    return r.json()["items"]


class TestPulseFilters:
    def test_actor_keeps_only_that_members_items(self, client, db, moderator, artist):
        from tests.test_admin_pulse import _comment, _like_comment, _react

        other = _make_user(db, handle_prefix="other", roles=["user"])
        post = _make_post(db, owner=artist, title="mine")
        theirs = _make_post(db, owner=other, title="theirs")
        _react(db, post=theirs, user=artist)
        _react(db, post=post, user=other)
        _react(db, post=post, user_ip="203.0.113.45")
        comment = _comment(db, post=post, author=other)
        _like_comment(db, comment=comment, user=artist)

        items = _pulse(client, moderator, actor=artist.public_sqid)
        assert {i["actor_public_sqid"] for i in items} == {artist.public_sqid}
        assert sorted(i["type"] for i in items) == [
            "comment_like",
            "post",
            "post_reaction",
            "profile",
        ]

        only = _pulse(client, moderator, actor=artist.public_sqid, types="post")
        assert [i["post_id"] for i in only] == [post.id]

    def test_unknown_actor_is_an_empty_page(self, client, db, moderator, artist):
        _make_post(db, owner=artist, title="mine")
        r = client.get(
            "/admin/pulse", headers=_auth(moderator), params={"actor": "nobody"}
        )
        assert r.status_code == 200
        assert r.json() == {"items": [], "next_cursor": None}

    def test_flagged_keeps_only_items_with_flags(self, client, db, moderator, artist):
        from tests.test_admin_pulse import _comment, _react

        clean = _make_post(db, owner=artist, title="clean")
        hidden = _make_post(db, owner=artist, title="hidden")
        hidden.hidden_by_mod = True
        _react(db, post=clean, user=artist)
        _comment(db, post=clean, author=artist, body="fine")
        deleted = _comment(db, post=clean, author=artist, body="gone")
        deleted.deleted_by_owner = True
        banned = _make_user(db, handle_prefix="banned", roles=["user"])
        banned.banned_until = datetime.now(timezone.utc) + timedelta(days=3)
        db.commit()

        items = _pulse(client, moderator, flagged="true")
        assert all(i["flags"] for i in items)
        assert {(i["type"], i["id"]) for i in items} == {
            ("post", str(hidden.id)),
            ("comment", str(deleted.id)),
            ("profile", str(banned.id)),
        }
        # Every flagged item of the unfiltered feed is in the filtered one.
        unfiltered = [i for i in _pulse(client, moderator) if i["flags"]]
        assert len(unfiltered) == len(items)

        both = _pulse(client, moderator, flagged="true", actor=artist.public_sqid)
        assert {i["type"] for i in both} == {"post", "comment"}

    def test_account_age_is_on_members_items_only(self, client, db, moderator, artist):
        from tests.test_admin_pulse import _react

        post = _make_post(db, owner=artist, title="mine")
        _react(db, post=post, user_ip="203.0.113.45")
        items = _pulse(client, moderator, types="post,post_reaction")
        by_type = {i["type"]: i for i in items}
        assert by_type["post"]["actor_created_at"] is not None
        assert by_type["post_reaction"]["actor_created_at"] is None
        assert by_type["post_reaction"]["anonymous_id"]

    def test_reserved_feed_ignores_the_filters(self, client, db, moderator, artist):
        _make_post(db, owner=artist, title="mine")
        r = client.get(
            "/admin/pulse",
            headers=_auth(moderator),
            params={"reserved": "true", "actor": artist.public_sqid},
        )
        assert r.status_code == 200
        assert r.json()["items"] == []


def _stats(client, moderator, **params) -> dict:
    r = client.get(
        "/admin/sitewide-stats",
        headers=_auth(moderator),
        params={"refresh": "true", **params},
    )
    assert r.status_code == 200, r.text
    return r.json()


def _days_ago(n: int) -> datetime:
    return datetime.now(timezone.utc) - timedelta(days=n)


class TestMetricRanges:
    def test_default_window_is_fourteen_days(self, client, moderator):
        data = _stats(client, moderator)
        assert data["window_days"] == 14
        assert len(data["daily_views"]) == 14
        assert len(data["community"]["daily_comments"]) == 14
        assert data["daily_views"][-1]["date"] == _days_ago(0).date().isoformat()

    @pytest.mark.parametrize("days", [7, 30, 90])
    def test_every_daily_series_follows_the_window(self, client, moderator, days):
        data = _stats(client, moderator, days=days)
        assert data["window_days"] == days
        for key in (
            "daily_views",
            "daily_signups",
            "daily_posts",
            "daily_views_authenticated",
            "daily_unique_visitors",
            "daily_unique_visitors_authenticated",
            "daily_player_views",
        ):
            assert len(data[key]) == days, key
        for key, series in data["community"].items():
            if key.startswith("daily_"):
                assert len(series) == days, key
        assert len(data["hourly_views"]) == 24

    def test_other_windows_are_refused(self, client, moderator):
        r = client.get(
            "/admin/sitewide-stats", headers=_auth(moderator), params={"days": 10}
        )
        assert r.status_code == 422

    def test_community_counts_and_the_period_before(
        self, client, db, moderator, artist
    ):
        from app.models import Follow
        from tests.test_admin_pulse import _comment, _like_comment, _react

        fan = _make_user(db, handle_prefix="fan", roles=["user"])
        post = _make_post(db, owner=artist, title="art")
        post.created_at = _days_ago(40)
        db.commit()
        # In the 7-day window: fan reacts on two days, a guest reacts once,
        # artist comments, fan likes that comment.
        _react(db, post=post, user=fan, emoji="⚡", created_at=_days_ago(1))
        _react(db, post=post, user=fan, emoji="❤️", created_at=_days_ago(2))
        _react(db, post=post, user_ip="203.0.113.45", created_at=_days_ago(2))
        comment = _comment(db, post=post, author=artist, created_at=_days_ago(2))
        _like_comment(db, comment=comment, user=fan, created_at=_days_ago(1))
        # In the 7 days before: one comment by the artist, one follow by fan.
        _comment(db, post=post, author=artist, created_at=_days_ago(9))
        follow = Follow(follower_id=fan.id, following_id=artist.id)
        follow.created_at = _days_ago(10)
        db.add(follow)
        db.commit()

        data = _stats(client, moderator, days=7)
        community = data["community"]
        assert community["post_reactions"] == 3
        assert community["comment_likes"] == 1
        assert community["comments"] == 1
        # fan and artist, each once however many days they were active.
        assert community["active_members"] == 2
        by_day = {d["date"]: d["count"] for d in community["daily_active_members"]}
        assert by_day[_days_ago(2).date().isoformat()] == 2
        assert by_day[_days_ago(1).date().isoformat()] == 1
        for key in ("post_reactions", "comment_likes", "comments", "active_members"):
            assert data["totals"][key] == community[key]

        previous = data["previous"]
        assert previous["post_reactions"] == 0
        assert previous["comments"] == 1
        assert previous["active_members"] == 2
        # No daily records that far back: traffic has no "before".
        assert previous["page_views"] is None
        assert previous["active_players"] is None

    def test_period_before_from_the_daily_records(self, client, db, moderator):
        from app.models import SiteStatsDaily

        today = _days_ago(0).date()
        for back in range(7, 15):
            db.add(
                SiteStatsDaily(
                    date=today - timedelta(days=back),
                    total_page_views=10,
                    unique_visitors=4,
                    new_signups=1,
                    total_player_views=5,
                    views_by_player={"a / one": 3, f"b / {back % 2}": 2},
                )
            )
        db.commit()

        data = _stats(client, moderator, days=7)
        assert data["available_days"] == 7
        previous = data["previous"]
        # Days 7..13 back are the period before; day 14 is outside it.
        assert previous["page_views"] == 70
        assert previous["unique_visitors"] == 28
        assert previous["new_signups"] == 7
        assert previous["player_impressions"] == 35
        assert previous["active_players"] == 3

        # A 30-day window reaches further back than the records do.
        wide = _stats(client, moderator, days=30)
        assert wide["available_days"] == 15
        assert wide["previous"]["page_views"] is None
        assert wide["totals"]["page_views"] == 80

    def test_reserved_accounts_are_left_out(self, client, db, moderator, artist):
        from app.reserved import see_reserved
        from tests.test_admin_pulse import _react

        post = _make_post(db, owner=artist, title="art")
        with see_reserved(db):
            ghost = _make_user(db, handle_prefix="ghost", roles=["user"])
            ghost.reserved = True
            db.commit()
            _react(db, post=post, user=ghost, created_at=_days_ago(1))

        community = _stats(client, moderator, days=7)["community"]
        assert community["post_reactions"] == 0
        # Only the artist, for posting.
        assert community["active_members"] == 1
