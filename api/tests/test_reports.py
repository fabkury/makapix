"""
Tests for the hardened report pipeline (docs/ugc-safety/):
POST /report (auth optional, target validation, rate limits), moderator
triage (public_sqid user targets, mod_notes), alerting (email throttle +
new_report notifications), report_resolved loop, reporter_ip sweep.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.auth import create_access_token
from app.models import Comment, Post, PostFile, Report, SocialNotification, User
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


def _make_comment(db: Session, *, post: Post, author: User) -> Comment:
    comment = Comment(post_id=post.id, author_id=author.id, depth=0, body="hi there")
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
def reporter(db: Session) -> User:
    return _make_user(db, handle_prefix="rep", roles=["user"])


@pytest.fixture
def artist(db: Session) -> User:
    return _make_user(db, handle_prefix="artist", roles=["user"])


@pytest.fixture(autouse=True)
def _mute_alert_email(monkeypatch):
    """Reports fire a moderation alert email; stub it out and record calls."""
    calls: list[dict] = []

    def _stub(**kwargs):
        calls.append(kwargs)
        return None

    monkeypatch.setattr(
        "app.routers.reports.email_service.send_report_alert_email", _stub
    )
    return calls


def _report_payload(post: Post, reason: str = "harassment", **extra) -> dict:
    return {
        "target_type": "post",
        "target_id": str(post.id),
        "reason_code": reason,
        **extra,
    }


class TestCreateReport:
    def test_logged_in_201(self, client: TestClient, db: Session, reporter, artist):
        post = _make_post(db, owner=artist, title="r1")
        r = client.post(
            "/v1/report", json=_report_payload(post), headers=_auth(reporter)
        )
        assert r.status_code == 201, r.text
        body = r.json()
        assert body["status"] == "open"
        assert body["reason_code"] == "harassment"
        assert body["target_id"] == str(post.id)
        row = db.query(Report).filter(Report.id == body["id"]).first()
        assert row.reporter_id == reporter.id
        assert row.reporter_ip is None  # D24: IP only for anonymous reports

    def test_anonymous_201(self, client: TestClient, db: Session, artist):
        post = _make_post(db, owner=artist, title="r2")
        r = client.post("/v1/report", json=_report_payload(post, notes="rude"))
        assert r.status_code == 201, r.text
        row = db.query(Report).filter(Report.id == r.json()["id"]).first()
        assert row.reporter_id is None
        assert row.reporter_ip  # D24: anon reports keep the IP short-term
        assert row.notes == "rude"

    def test_user_target_by_sqid(self, client: TestClient, db: Session, artist):
        r = client.post(
            "/v1/report",
            json={
                "target_type": "user",
                "target_id": artist.public_sqid,
                "reason_code": "spam",
            },
        )
        assert r.status_code == 201, r.text

    def test_comment_target(self, client: TestClient, db: Session, reporter, artist):
        post = _make_post(db, owner=artist, title="r3")
        comment = _make_comment(db, post=post, author=artist)
        r = client.post(
            "/v1/report",
            json={
                "target_type": "comment",
                "target_id": str(comment.id),
                "reason_code": "hate",
            },
            headers=_auth(reporter),
        )
        assert r.status_code == 201, r.text

    def test_unknown_reason_422(self, client: TestClient, db: Session, artist):
        post = _make_post(db, owner=artist, title="r4")
        r = client.post("/v1/report", json=_report_payload(post, reason="nonsense"))
        assert r.status_code == 422

    def test_legacy_abuse_rejected_on_create(
        self, client: TestClient, db: Session, artist
    ):
        post = _make_post(db, owner=artist, title="r5")
        r = client.post("/v1/report", json=_report_payload(post, reason="abuse"))
        assert r.status_code == 422  # D21: read-only legacy value

    def test_malformed_post_id_422(self, client: TestClient):
        r = client.post(
            "/v1/report",
            json={"target_type": "post", "target_id": "abc", "reason_code": "spam"},
        )
        assert r.status_code == 422
        assert r.json()["error"]["code"] == "validation_error"

    def test_missing_target_404(self, client: TestClient):
        r = client.post(
            "/v1/report",
            json={
                "target_type": "post",
                "target_id": "99999999",
                "reason_code": "spam",
            },
        )
        assert r.status_code == 404
        assert r.json()["error"]["code"] == "not_found"

    def test_anonymous_rate_limit_429(self, client: TestClient, db: Session, artist):
        post = _make_post(db, owner=artist, title="r6")
        for _ in range(5):
            assert (
                client.post("/v1/report", json=_report_payload(post)).status_code == 201
            )
        r = client.post("/v1/report", json=_report_payload(post))
        assert r.status_code == 429
        assert r.json()["error"]["code"] == "rate_limited"

    def test_user_rate_limit_429(
        self, client: TestClient, db: Session, reporter, artist
    ):
        post = _make_post(db, owner=artist, title="r7")
        for _ in range(10):
            assert (
                client.post(
                    "/v1/report", json=_report_payload(post), headers=_auth(reporter)
                ).status_code
                == 201
            )
        r = client.post(
            "/v1/report", json=_report_payload(post), headers=_auth(reporter)
        )
        assert r.status_code == 429


class TestAlerting:
    def test_mod_notification_and_email_throttled_per_target(
        self, client: TestClient, db: Session, moderator, artist, _mute_alert_email
    ):
        post = _make_post(db, owner=artist, title="a1")
        post2 = _make_post(db, owner=artist, title="a2")

        assert client.post("/v1/report", json=_report_payload(post)).status_code == 201
        assert client.post("/v1/report", json=_report_payload(post)).status_code == 201
        assert client.post("/v1/report", json=_report_payload(post2)).status_code == 201

        # One alert per target within the 6h window (D18): 2 targets -> 2 emails
        assert len(_mute_alert_email) == 2

        notifs = (
            db.query(SocialNotification)
            .filter(
                SocialNotification.user_id == moderator.id,
                SocialNotification.notification_type == "new_report",
            )
            .all()
        )
        assert len(notifs) == 2

    def _mod_inbox(self, client: TestClient, moderator: User) -> list[dict]:
        r = client.get("/v1/social-notifications/", headers=_auth(moderator))
        assert r.status_code == 200
        return [i for i in r.json()["items"] if i["notification_type"] == "new_report"]

    def test_post_report_notification_carries_post(
        self, client: TestClient, db: Session, moderator, artist
    ):
        post = _make_post(db, owner=artist, title="np1")
        assert (
            client.post(
                "/v1/report", json=_report_payload(post, "copyright")
            ).status_code
            == 201
        )
        (n,) = self._mod_inbox(client, moderator)
        assert n["post_id"] == post.id
        assert n["content_sqid"] == post.public_sqid
        assert n["content_art_url"] == post.art_url
        assert n["content_title"] == "np1"
        assert n["reason_code"] == "copyright"
        assert n["comment_preview"] is None
        assert n["target_user_handle"] is None
        assert n["target_user_public_sqid"] is None
        assert n["target_user_avatar_url"] is None

    def test_comment_report_notification_carries_parent_post(
        self, client: TestClient, db: Session, moderator, reporter, artist
    ):
        post = _make_post(db, owner=artist, title="np2")
        comment = _make_comment(db, post=post, author=reporter)
        r = client.post(
            "/v1/report",
            json={
                "target_type": "comment",
                "target_id": str(comment.id),
                "reason_code": "spam",
            },
        )
        assert r.status_code == 201
        (n,) = self._mod_inbox(client, moderator)
        assert n["post_id"] == post.id
        assert n["content_sqid"] == post.public_sqid
        assert n["content_art_url"] == post.art_url
        assert n["comment_preview"] == "hi there"
        assert n["reason_code"] == "spam"
        assert n["target_user_handle"] is None

    def test_user_report_notification_carries_target_user(
        self, client: TestClient, db: Session, moderator, artist
    ):
        artist.avatar_url = "https://example.com/avatar.png"
        db.commit()
        r = client.post(
            "/v1/report",
            json={
                "target_type": "user",
                "target_id": artist.public_sqid,
                "reason_code": "harassment",
            },
        )
        assert r.status_code == 201
        (n,) = self._mod_inbox(client, moderator)
        assert n["post_id"] is None
        assert n["content_sqid"] is None
        assert n["content_art_url"] is None
        assert n["reason_code"] == "harassment"
        assert n["target_user_handle"] == artist.handle
        assert n["target_user_public_sqid"] == artist.public_sqid
        assert n["target_user_avatar_url"] == "https://example.com/avatar.png"

    def test_non_report_notifications_have_null_report_fields(
        self, client: TestClient, db: Session, moderator, artist
    ):
        post = _make_post(db, owner=artist, title="np3")
        r = client.put(
            f"/v1/post/{post.id}/reactions/❤️",
            headers=_auth(moderator),
        )
        assert r.status_code == 204, r.text
        r = client.get("/v1/social-notifications/", headers=_auth(artist))
        (n,) = r.json()["items"]
        assert n["notification_type"] == "reaction"
        assert n["reason_code"] is None
        assert n["target_user_handle"] is None


class TestModeratorTriage:
    def test_patch_user_target_by_sqid_ban(
        self, client: TestClient, db: Session, moderator, reporter, artist
    ):
        r = client.post(
            "/v1/report",
            json={
                "target_type": "user",
                "target_id": artist.public_sqid,
                "reason_code": "harassment",
            },
            headers=_auth(reporter),
        )
        report_id = r.json()["id"]

        r2 = client.patch(
            f"/v1/report/{report_id}",
            json={"status": "resolved", "action_taken": "ban"},
            headers=_auth(moderator),
        )
        assert r2.status_code == 200, r2.text
        db.refresh(artist)
        assert artist.banned_until is not None  # D9 regression: sqid resolution

    def test_take_down_post_sets_invisible(
        self, client: TestClient, db: Session, moderator, reporter, artist
    ):
        post = _make_post(db, owner=artist, title="td1")
        r = client.post(
            "/v1/report", json=_report_payload(post), headers=_auth(reporter)
        )
        report_id = r.json()["id"]

        r2 = client.patch(
            f"/v1/report/{report_id}",
            json={"status": "resolved", "action_taken": "take_down"},
            headers=_auth(moderator),
        )
        assert r2.status_code == 200, r2.text
        assert r2.json()["action_taken"] == "take_down"
        db.refresh(post)
        assert post.visible is False
        assert post.hidden_by_mod is False  # take_down only flips visibility

    def test_delete_is_legacy_alias_for_take_down(
        self, client: TestClient, db: Session, moderator, reporter, artist
    ):
        post = _make_post(db, owner=artist, title="td2")
        r = client.post(
            "/v1/report", json=_report_payload(post), headers=_auth(reporter)
        )
        report_id = r.json()["id"]

        r2 = client.patch(
            f"/v1/report/{report_id}",
            json={"status": "resolved", "action_taken": "delete"},
            headers=_auth(moderator),
        )
        assert r2.status_code == 200, r2.text
        # Normalized on write: stored and returned as take_down
        assert r2.json()["action_taken"] == "take_down"
        db.refresh(post)
        assert post.visible is False

    def test_patch_mod_notes_preserves_reporter_notes(
        self, client: TestClient, db: Session, moderator, reporter, artist
    ):
        post = _make_post(db, owner=artist, title="t1")
        r = client.post(
            "/v1/report",
            json=_report_payload(post, notes="original reporter text"),
            headers=_auth(reporter),
        )
        report_id = r.json()["id"]

        r2 = client.patch(
            f"/v1/report/{report_id}",
            json={"status": "triaged", "notes": "mod says: looks bad"},
            headers=_auth(moderator),
        )
        assert r2.status_code == 200
        row = db.query(Report).filter(Report.id == report_id).first()
        db.refresh(row)
        assert row.notes == "original reporter text"  # D25
        assert row.mod_notes == "mod says: looks bad"

    def test_resolve_notifies_reporter(
        self, client: TestClient, db: Session, moderator, reporter, artist
    ):
        post = _make_post(db, owner=artist, title="t2")
        r = client.post(
            "/v1/report", json=_report_payload(post), headers=_auth(reporter)
        )
        report_id = r.json()["id"]

        client.patch(
            f"/v1/report/{report_id}",
            json={"status": "resolved", "action_taken": "none"},
            headers=_auth(moderator),
        )
        notif = (
            db.query(SocialNotification)
            .filter(
                SocialNotification.user_id == reporter.id,
                SocialNotification.notification_type == "report_resolved",
            )
            .first()
        )
        assert notif is not None  # D5
        # Carries the reported post so the reporter sees which report closed
        # (docs/report-artwork/); no action details (D22).
        assert notif.post_id == post.id
        assert notif.content_sqid == post.public_sqid
        assert notif.content_art_url == post.art_url
        assert notif.reason_code == "harassment"

    def test_resolve_user_report_notification_carries_target_user(
        self, client: TestClient, db: Session, moderator, reporter, artist
    ):
        r = client.post(
            "/v1/report",
            json={
                "target_type": "user",
                "target_id": artist.public_sqid,
                "reason_code": "hate",
            },
            headers=_auth(reporter),
        )
        client.patch(
            f"/v1/report/{r.json()['id']}",
            json={"status": "resolved", "action_taken": "none"},
            headers=_auth(moderator),
        )
        r2 = client.get("/v1/social-notifications/", headers=_auth(reporter))
        (n,) = [
            i for i in r2.json()["items"] if i["notification_type"] == "report_resolved"
        ]
        assert n["target_user_public_sqid"] == artist.public_sqid
        assert n["target_user_handle"] == artist.handle
        assert n["content_sqid"] is None

    def test_resolve_anonymous_no_reporter_notification(
        self, client: TestClient, db: Session, moderator, artist
    ):
        post = _make_post(db, owner=artist, title="t3")
        r = client.post("/v1/report", json=_report_payload(post))
        report_id = r.json()["id"]
        r2 = client.patch(
            f"/v1/report/{report_id}",
            json={"status": "resolved", "action_taken": "none"},
            headers=_auth(moderator),
        )
        assert r2.status_code == 200

    def test_list_reports_reporter_handle(
        self, client: TestClient, db: Session, moderator, reporter, artist
    ):
        post = _make_post(db, owner=artist, title="t4")
        client.post("/v1/report", json=_report_payload(post), headers=_auth(reporter))
        client.post("/v1/report", json=_report_payload(post))  # anonymous

        r = client.get("/v1/report?status=open", headers=_auth(moderator))
        assert r.status_code == 200
        items = r.json()["items"]
        by_handle = {i["reporter_handle"] for i in items}
        assert reporter.handle in by_handle
        assert None in by_handle  # anonymous row

        # reporter_id filter is an integer now
        r2 = client.get(
            f"/v1/report?reporter_id={reporter.id}", headers=_auth(moderator)
        )
        assert r2.status_code == 200
        assert all(i["reporter_handle"] == reporter.handle for i in r2.json()["items"])

    def test_list_requires_moderator(self, client: TestClient, reporter):
        r = client.get("/v1/report", headers=_auth(reporter))
        assert r.status_code == 403

    def test_list_reports_resolves_targets(
        self, client: TestClient, db: Session, moderator, reporter, artist
    ):
        post = _make_post(db, owner=artist, title="t5")
        comment = _make_comment(db, post=post, author=reporter)
        artist.avatar_url = "https://example.com/a.png"
        db.commit()
        assert client.post("/v1/report", json=_report_payload(post)).status_code == 201
        assert (
            client.post(
                "/v1/report",
                json={
                    "target_type": "comment",
                    "target_id": str(comment.id),
                    "reason_code": "spam",
                },
            ).status_code
            == 201
        )
        assert (
            client.post(
                "/v1/report",
                json={
                    "target_type": "user",
                    "target_id": artist.public_sqid,
                    "reason_code": "hate",
                },
            ).status_code
            == 201
        )

        r = client.get("/v1/report?status=open", headers=_auth(moderator))
        assert r.status_code == 200
        by_type = {i["target_type"]: i["target"] for i in r.json()["items"]}

        assert by_type["post"] == {
            "post_public_sqid": post.public_sqid,
            "post_title": "t5",
            "post_art_url": post.art_url,
            "post_owner_handle": artist.handle,
            "post_owner_public_sqid": artist.public_sqid,
            "comment_body": None,
            "user_handle": None,
            "user_public_sqid": None,
            "user_avatar_url": None,
            "post_width": 64,
            "post_height": 64,
            "post_frame_count": 1,
            "post_hidden_by_mod": False,
            "post_taken_down": False,
            "comment_hidden_by_mod": None,
            "comment_deleted": None,
            "user_hidden_by_mod": None,
            "user_banned_until": None,
        }
        assert by_type["comment"]["comment_deleted"] is False
        assert by_type["comment"]["post_public_sqid"] == post.public_sqid
        assert by_type["comment"]["comment_body"] == "hi there"
        assert by_type["user"] == {
            "post_public_sqid": None,
            "post_title": None,
            "post_art_url": None,
            "post_owner_handle": None,
            "post_owner_public_sqid": None,
            "comment_body": None,
            "user_handle": artist.handle,
            "user_public_sqid": artist.public_sqid,
            "user_avatar_url": "https://example.com/a.png",
            "post_width": None,
            "post_height": None,
            "post_frame_count": None,
            "post_hidden_by_mod": None,
            "post_taken_down": None,
            "comment_hidden_by_mod": None,
            "comment_deleted": None,
            "user_hidden_by_mod": False,
            "user_banned_until": None,
        }

    def test_list_reports_vanished_target_is_null(
        self, client: TestClient, db: Session, moderator, artist
    ):
        post = _make_post(db, owner=artist, title="t6")
        assert client.post("/v1/report", json=_report_payload(post)).status_code == 201
        db.query(Report).filter(Report.target_id == str(post.id)).update(
            {"target_id": "999999999"}
        )
        db.commit()
        r = client.get("/v1/report?status=open", headers=_auth(moderator))
        assert r.status_code == 200
        (item,) = r.json()["items"]
        assert item["target"] is None


class TestReporterIpSweep:
    def test_sweep_nulls_old_ips(self, client: TestClient, db: Session, artist):
        from app.tasks import cleanup_report_ips

        post = _make_post(db, owner=artist, title="s1")
        r = client.post("/v1/report", json=_report_payload(post))
        report_id = r.json()["id"]

        # Age the report past the 30-day window
        row = db.query(Report).filter(Report.id == report_id).first()
        row.created_at = datetime.now(timezone.utc) - timedelta(days=31)
        db.commit()

        result = cleanup_report_ips.apply().result
        assert result["status"] == "success"
        assert result["cleared"] >= 1

        db.expire_all()
        row = db.query(Report).filter(Report.id == report_id).first()
        assert row.reporter_ip is None
