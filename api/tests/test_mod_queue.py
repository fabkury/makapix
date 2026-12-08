"""
Tests for the moderation queues (docs/mod-queue/): post_pending alerts to
moderators (caps, one row per author, removal), the declined state, the
moderation summary, and report-resolution guards.
"""

from __future__ import annotations

from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models import Post, Report, SocialNotification, User
from app.services import mod_alerts, push

from tests.test_reports import _auth, _make_post, _make_user


@pytest.fixture
def moderator(db: Session) -> User:
    return _make_user(db, handle_prefix="mod", roles=["user", "moderator"])


@pytest.fixture
def owner(db: Session) -> User:
    return _make_user(db, handle_prefix="own", roles=["user", "owner"])


@pytest.fixture
def artist(db: Session) -> User:
    return _make_user(db, handle_prefix="artist", roles=["user"])


@pytest.fixture(autouse=True)
def _mute_alert_email(monkeypatch):
    monkeypatch.setattr(
        "app.routers.reports.email_service.send_report_alert_email",
        lambda **kwargs: None,
    )


def _pending_post(db: Session, owner: User, title: str = "pending") -> Post:
    post = _make_post(db, owner=owner, title=title)
    post.public_visibility = False
    post.pending_listing = "first"
    db.commit()
    db.refresh(post)
    return post


def _alerts(db: Session, kind: str, user: User | None = None):
    q = db.query(SocialNotification).filter(
        SocialNotification.notification_type == kind
    )
    if user is not None:
        q = q.filter(SocialNotification.user_id == user.id)
    return q.all()


class TestPostPendingAlert:
    def test_every_moderator_is_told(self, db, moderator, owner, artist):
        post = _pending_post(db, artist)
        everyone = {m.id for m in mod_alerts.moderators(db)}
        assert {moderator.id, owner.id} <= everyone
        assert mod_alerts.notify_post_pending(db, post, artist) == len(everyone)

        rows = _alerts(db, "post_pending")
        assert {r.user_id for r in rows} == everyone
        row = rows[0]
        assert row.actor_id == artist.id
        assert row.actor_handle == artist.handle
        assert row.post_id == post.id
        assert row.content_sqid == post.public_sqid
        assert row.content_count == 1

    def test_public_post_is_not_announced(self, db, moderator, artist):
        post = _make_post(db, owner=artist, title="public")
        assert mod_alerts.notify_post_pending(db, post, artist) == 0
        assert _alerts(db, "post_pending") == []

    def test_one_alert_per_author_per_window(self, db, moderator, artist):
        first = _pending_post(db, artist, "one")
        second = _pending_post(db, artist, "two")
        assert mod_alerts.notify_post_pending(db, first, artist) >= 1
        assert mod_alerts.notify_post_pending(db, second, artist) == 0
        assert len(_alerts(db, "post_pending", moderator)) == 1

    def test_sitewide_cap(self, db, moderator):
        sent = 0
        for i in range(mod_alerts.PENDING_ALERTS_SITEWIDE_PER_HOUR + 2):
            author = _make_user(db, handle_prefix=f"spam{i}", roles=["user"])
            sent += bool(
                mod_alerts.notify_post_pending(db, _pending_post(db, author), author)
            )
        assert sent == mod_alerts.PENDING_ALERTS_SITEWIDE_PER_HOUR

    def test_new_alert_replaces_the_authors_old_one(
        self, db, moderator, artist, monkeypatch
    ):
        first = _pending_post(db, artist, "one")
        mod_alerts.notify_post_pending(db, first, artist)
        # A later window: the cap no longer holds.
        monkeypatch.setattr(mod_alerts, "check_rate_limit", lambda *a, **k: (True, 1))
        second = _pending_post(db, artist, "two")
        mod_alerts.notify_post_pending(db, second, artist)

        rows = _alerts(db, "post_pending", moderator)
        assert len(rows) == 1
        assert rows[0].post_id == second.id
        assert rows[0].content_count == 2

    def test_push_copy_and_category(self):
        assert push.category_for("post_pending") == "moderation"
        assert push.category_for("post_declined") == "account"
        item = {
            "notification_type": "post_pending",
            "actor_handle": "ann",
            "actor_public_sqid": "x",
            "content_sqid": "p",
            "content_title": "Sunset",
            "content_count": 1,
        }
        assert push.render(item, "en")[0] == "ann has an artwork awaiting approval"
        item["content_count"] = 3
        assert push.render(item, "en")[0] == "ann has 3 artworks awaiting approval"
        declined = {
            "notification_type": "post_declined",
            "actor_handle": "system",
            "content_sqid": "p",
            "content_title": "Sunset",
        }
        assert push.render(declined, "en") == (
            "Your artwork was not approved for the public feeds",
            "Sunset",
        )


class TestDecline:
    def test_decline_leaves_queue_and_tells_author_once(
        self, client: TestClient, db, moderator, owner, artist
    ):
        post = _pending_post(db, artist)
        mod_alerts.notify_post_pending(db, post, artist)

        r = client.post(f"/post/{post.id}/decline-public", headers=_auth(moderator))
        assert r.status_code == 200, r.text
        assert r.json() == {
            "post_id": post.id,
            "public_visibility": False,
            "public_declined": True,
        }
        db.refresh(post)
        assert post.public_declined_at is not None
        assert post.public_visibility is False

        # Out of the queue, and every moderator's alert is gone.
        r = client.get("/admin/pending-approval", headers=_auth(moderator))
        assert post.id not in [p["id"] for p in r.json()["items"]]
        assert _alerts(db, "post_pending") == []

        # The author is told, by the system account, once.
        told = _alerts(db, "post_declined", artist)
        assert len(told) == 1
        assert told[0].actor_handle == "system"
        assert told[0].post_id == post.id
        r = client.post(f"/post/{post.id}/decline-public", headers=_auth(owner))
        assert r.status_code == 200
        assert len(_alerts(db, "post_declined", artist)) == 1

    def test_alert_stays_while_author_has_more_queued(
        self, client: TestClient, db, moderator, artist
    ):
        first = _pending_post(db, artist, "one")
        _pending_post(db, artist, "two")
        mod_alerts.notify_post_pending(db, first, artist)
        client.post(f"/post/{first.id}/decline-public", headers=_auth(moderator))
        assert len(_alerts(db, "post_pending", moderator)) == 1

    def test_decline_public_post_409(self, client: TestClient, db, moderator, artist):
        post = _make_post(db, owner=artist, title="public")
        r = client.post(f"/post/{post.id}/decline-public", headers=_auth(moderator))
        assert r.status_code == 409
        assert r.json()["code"] == "post_already_public"

    def test_decline_requires_moderator(self, client: TestClient, db, artist):
        post = _pending_post(db, artist)
        r = client.post(f"/post/{post.id}/decline-public", headers=_auth(artist))
        assert r.status_code == 403

    def test_approve_clears_decline_and_alerts(
        self, client: TestClient, db, moderator, owner, artist
    ):
        post = _pending_post(db, artist)
        mod_alerts.notify_post_pending(db, post, artist)
        client.post(f"/post/{post.id}/decline-public", headers=_auth(moderator))

        r = client.post(f"/post/{post.id}/approve-public", headers=_auth(owner))
        assert r.status_code == 201, r.text
        db.refresh(post)
        assert post.public_visibility is True
        assert post.public_declined_at is None
        assert _alerts(db, "post_pending") == []

    def test_post_payload_carries_public_declined(
        self, client: TestClient, db, moderator, artist
    ):
        post = _pending_post(db, artist)
        r = client.get(f"/p/{post.public_sqid}", headers=_auth(artist))
        assert r.json()["public_declined"] is False
        post.public_declined_at = datetime.now(timezone.utc)
        db.commit()
        r = client.get(f"/p/{post.public_sqid}", headers=_auth(artist))
        assert r.json()["public_declined"] is True

    def test_mod_hide_removes_alert(self, client: TestClient, db, moderator, artist):
        post = _pending_post(db, artist)
        mod_alerts.notify_post_pending(db, post, artist)
        r = client.post(
            f"/post/{post.id}/hide", json={"by": "mod"}, headers=_auth(moderator)
        )
        assert r.status_code == 201, r.text
        assert _alerts(db, "post_pending") == []


class TestSummary:
    def test_counts(self, client: TestClient, db, moderator, artist):
        before = client.get("/admin/moderation-summary", headers=_auth(moderator))
        assert before.status_code == 200, before.text
        post = _pending_post(db, artist, "one")
        declined = _pending_post(db, artist, "two")
        declined.public_declined_at = datetime.now(timezone.utc)
        db.commit()
        client.post(
            "/report",
            json={
                "target_type": "post",
                "target_id": str(post.id),
                "reason_code": "spam",
            },
            headers=_auth(artist),
        )
        after = client.get("/admin/moderation-summary", headers=_auth(moderator))
        assert after.json() == {
            "pending_posts": before.json()["pending_posts"] + 1,
            "open_reports": before.json()["open_reports"] + 1,
        }

    def test_requires_moderator(self, client: TestClient, artist):
        r = client.get("/admin/moderation-summary", headers=_auth(artist))
        assert r.status_code == 403

    def test_config_gate(self, client: TestClient):
        assert client.get("/config").json()["moderation"]["mod_queue"] is True


class TestReportResolution:
    def _report(self, client, reporter, **target) -> str:
        r = client.post(
            "/report", json={"reason_code": "spam", **target}, headers=_auth(reporter)
        )
        assert r.status_code == 201, r.text
        return r.json()["id"]

    def test_second_resolution_409(
        self, client: TestClient, db, moderator, owner, artist
    ):
        reporter = _make_user(db, handle_prefix="rep", roles=["user"])
        post = _make_post(db, owner=artist, title="reported")
        rid = self._report(client, reporter, target_type="post", target_id=str(post.id))

        body = {"status": "resolved", "action_taken": "none"}
        assert (
            client.patch(
                f"/report/{rid}", json=body, headers=_auth(moderator)
            ).status_code
            == 200
        )
        r = client.patch(
            f"/report/{rid}",
            json={"status": "resolved", "action_taken": "hide"},
            headers=_auth(owner),
        )
        assert r.status_code == 409
        assert r.json()["code"] == "report_already_resolved"
        db.refresh(post)
        assert post.hidden_by_mod is False

    def test_action_must_fit_target_422(
        self, client: TestClient, db, moderator, artist
    ):
        reporter = _make_user(db, handle_prefix="rep", roles=["user"])
        post = _make_post(db, owner=artist, title="reported")
        rid = self._report(client, reporter, target_type="post", target_id=str(post.id))
        r = client.patch(
            f"/report/{rid}",
            json={"status": "resolved", "action_taken": "ban"},
            headers=_auth(moderator),
        )
        assert r.status_code == 422
        assert db.query(Report).filter(Report.status == "open").count() >= 1

        uid = self._report(
            client, reporter, target_type="user", target_id=artist.public_sqid
        )
        r = client.patch(
            f"/report/{uid}",
            json={"status": "resolved", "action_taken": "take_down"},
            headers=_auth(moderator),
        )
        assert r.status_code == 422

    def test_resolving_removes_new_report_alerts(
        self, client: TestClient, db, moderator, owner, artist
    ):
        reporter = _make_user(db, handle_prefix="rep", roles=["user"])
        other = _make_user(db, handle_prefix="rep2", roles=["user"])
        post = _make_post(db, owner=artist, title="reported")
        first = self._report(
            client, reporter, target_type="post", target_id=str(post.id)
        )
        second = self._report(client, other, target_type="post", target_id=str(post.id))
        told = len(_alerts(db, "new_report"))
        assert told >= 2  # one per moderator

        body = {"status": "resolved", "action_taken": "none"}
        client.patch(f"/report/{first}", json=body, headers=_auth(moderator))
        # Another report on the same target is still open: alerts stay.
        assert len(_alerts(db, "new_report")) == told
        client.patch(f"/report/{second}", json=body, headers=_auth(moderator))
        assert _alerts(db, "new_report") == []

    def test_resolving_user_report_removes_alerts(
        self, client: TestClient, db, moderator, artist
    ):
        reporter = _make_user(db, handle_prefix="rep", roles=["user"])
        rid = self._report(
            client, reporter, target_type="user", target_id=artist.public_sqid
        )
        assert len(_alerts(db, "new_report", moderator)) == 1
        client.patch(
            f"/report/{rid}",
            json={"status": "resolved", "action_taken": "none"},
            headers=_auth(moderator),
        )
        assert _alerts(db, "new_report", moderator) == []


class TestReportListing:
    def test_listing_carries_state_counts_and_reporter(
        self, client: TestClient, db, moderator, artist
    ):
        reporter = _make_user(db, handle_prefix="rep", roles=["user"])
        other = _make_user(db, handle_prefix="rep2", roles=["user"])
        post = _make_post(db, owner=artist, title="reported")
        post.hidden_by_mod = True
        artist.banned_until = datetime(9999, 1, 1, tzinfo=timezone.utc)
        db.commit()
        for who in (reporter, other):
            client.post(
                "/report",
                json={
                    "target_type": "post",
                    "target_id": str(post.id),
                    "reason_code": "spam",
                },
                headers=_auth(who),
            )
        client.post(
            "/report",
            json={
                "target_type": "user",
                "target_id": artist.public_sqid,
                "reason_code": "spam",
            },
            headers=_auth(reporter),
        )

        items = client.get("/report?status=open", headers=_auth(moderator)).json()[
            "items"
        ]
        on_post = [i for i in items if i["target_id"] == str(post.id)]
        assert len(on_post) == 2
        assert {i["open_reports_on_target"] for i in on_post} == {2}
        assert {i["reporter_public_sqid"] for i in on_post} == {
            reporter.public_sqid,
            other.public_sqid,
        }
        target = on_post[0]["target"]
        assert (target["post_width"], target["post_height"]) == (64, 64)
        assert target["post_frame_count"] == 1
        assert target["post_hidden_by_mod"] is True
        assert target["post_taken_down"] is False
        assert target["comment_deleted"] is None
        assert target["user_banned_until"] is None

        on_user = next(i for i in items if i["target_id"] == artist.public_sqid)
        assert on_user["open_reports_on_target"] == 1
        assert on_user["target"]["user_hidden_by_mod"] is False
        assert on_user["target"]["user_banned_until"].startswith("9999")
        assert on_user["target"]["post_hidden_by_mod"] is None
