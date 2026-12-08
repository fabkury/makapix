"""OS push and the followed_post notification — docs/live-updates-push/ §2.

FCM itself is stubbed: these tests cover registration, preferences, what is
rendered and to whom, and the followers' fan-out.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy.orm import Session

from app.models import Follow, PushToken, SocialNotification, UserBlock
from app.services import followed_posts, push
from app.services import social_notifications as sn_module
from app.services.social_notifications import SocialNotificationService

from test_social_notification_actor_sqid import _auth, _make_post, _make_user

TOKEN = "fcm-token-" + "a" * 40


@pytest.fixture
def owner(db: Session):
    return _make_user(db, handle_prefix="push_owner")


@pytest.fixture
def fan(db: Session):
    return _make_user(db, handle_prefix="push_fan")


@pytest.fixture
def sent(monkeypatch) -> list[dict]:
    """Pretend FCM is configured; capture the messages instead of sending."""
    messages: list[dict] = []
    monkeypatch.setattr(push, "is_configured", lambda: True)
    monkeypatch.setattr(
        push, "send", lambda message, **kw: messages.append(message) or push.SENT
    )
    monkeypatch.setattr(push, "rate_limit_check", lambda *a, **k: True)
    monkeypatch.setattr(
        sn_module.notification_bus, "publish_threadsafe", lambda *a, **k: None
    )
    return messages


def _register(client, user, token=TOKEN, platform="android"):
    return client.post(
        "/v1/me/push-tokens",
        json={"token": token, "platform": platform},
        headers=_auth(user),
    )


class TestRegistration:
    def test_requires_auth(self, client):
        r = client.post("/v1/me/push-tokens", json={"token": TOKEN, "platform": "ios"})
        assert r.status_code == 401

    def test_register_is_idempotent_and_moves_between_members(
        self, client, db, owner, fan
    ):
        assert _register(client, owner).status_code == 204
        assert _register(client, owner).status_code == 204
        rows = db.query(PushToken).filter(PushToken.token == TOKEN).all()
        assert [(r.user_id, r.platform) for r in rows] == [(owner.id, "android")]

        assert _register(client, fan, platform="ios").status_code == 204
        db.expire_all()
        rows = db.query(PushToken).filter(PushToken.token == TOKEN).all()
        assert [(r.user_id, r.platform) for r in rows] == [(fan.id, "ios")]

    def test_bad_platform_is_refused(self, client, owner):
        assert _register(client, owner, platform="windows").status_code == 422

    def test_unregister_only_touches_own_token(self, client, db, owner, fan):
        _register(client, owner)
        r = client.post(
            "/v1/me/push-tokens/unregister", json={"token": TOKEN}, headers=_auth(fan)
        )
        assert r.status_code == 204
        assert db.query(PushToken).filter(PushToken.token == TOKEN).count() == 1
        r = client.post(
            "/v1/me/push-tokens/unregister",
            json={"token": TOKEN},
            headers=_auth(owner),
        )
        assert r.status_code == 204
        assert db.query(PushToken).filter(PushToken.token == TOKEN).count() == 0


class TestPreferences:
    def test_defaults_patch_and_merge(self, client, db, owner):
        r = client.get("/v1/me/notification-preferences", headers=_auth(owner))
        assert r.status_code == 200
        assert r.json() == {"push": dict.fromkeys(push.CATEGORIES, True)}

        r = client.patch(
            "/v1/me/notification-preferences",
            json={"push": {"appreciation": False}},
            headers=_auth(owner),
        )
        assert r.json()["push"]["appreciation"] is False
        assert r.json()["push"]["conversation"] is True

        r = client.patch(
            "/v1/me/notification-preferences",
            json={"push": {"following": False, "appreciation": True}},
            headers=_auth(owner),
        )
        assert r.json()["push"] == {
            **dict.fromkeys(push.CATEGORIES, True),
            "following": False,
        }
        db.refresh(owner)
        assert owner.push_prefs == {"following": False}


class TestRender:
    def test_reaction(self):
        item = {
            "notification_type": "reaction",
            "actor_handle": "pixelfan",
            "actor_public_sqid": "Zq1",
            "emoji": "⚡",
            "content_title": "Sunset",
            "content_sqid": "k3Xa",
        }
        assert push.render(item, None) == ("pixelfan reacted ⚡", "Sunset")

    def test_comment_uses_the_preview(self):
        item = {
            "notification_type": "comment",
            "actor_handle": "pixelfan",
            "actor_public_sqid": "Zq1",
            "comment_preview": "so good",
            "content_title": "Sunset",
            "content_sqid": "k3Xa",
        }
        assert push.render(item, "pt-BR") == ("pixelfan comentou", "so good")
        assert push.render(item, "ko") == ("pixelfan commented", "so good")

    def test_followed_post_counts(self):
        item = {
            "notification_type": "followed_post",
            "actor_handle": "artist",
            "actor_public_sqid": "Zq1",
            "content_title": "Newest",
            "content_sqid": "k3Xa",
            "content_count": 3,
        }
        assert push.render(item, None)[0] == "artist published 3 artworks"
        item["content_count"] = 1
        assert push.render(item, None)[0] == "artist published an artwork"

    def test_reports_say_nothing_on_the_lock_screen(self):
        item = {
            "notification_type": "new_report",
            "actor_handle": "someone",
            "actor_public_sqid": "Zq1",
            "content_title": "Reported artwork",
            "content_sqid": "k3Xa",
            "comment_preview": "private text",
        }
        assert push.render(item, None) == ("New report to review", "")

    def test_unknown_type_is_generic(self):
        title, body = push.render({"notification_type": "from_the_future"}, None)
        assert (title, body) == ("Makapix Club", "You have a new notification.")

    def test_every_type_has_a_title(self):
        from app.constants import NotificationType

        copy = push.copy_for(None)
        for kind in NotificationType:
            if kind in (NotificationType.FOLLOWED_POST, NotificationType.POST_PENDING):
                assert f"{kind.value}_title_one" in copy, kind
                assert f"{kind.value}_title_many" in copy, kind
                continue
            assert f"{kind.value}_title" in copy, kind


class TestDelivery:
    def _notify(self, db, owner, fan, kind="reaction", **kw):
        post = _make_post(db, owner=owner, title="push_post")
        return SocialNotificationService.create_notification(
            db=db,
            user_id=owner.id,
            notification_type=kind,
            post=post,
            actor=fan,
            **kw,
        )

    def test_message_shape(self, client, db, owner, fan, sent):
        _register(client, owner)
        n = self._notify(db, owner, fan, emoji="⚡")
        assert push.deliver(db, n.id)["sent"] == 1
        (message,) = sent
        assert message["token"] == TOKEN
        assert message["notification"] == {
            "title": f"{fan.handle} reacted ⚡",
            "body": "push_post",
        }
        assert message["data"] == {
            "notification_id": str(n.id),
            "type": "reaction",
            "category": "appreciation",
            "post_sqid": n.content_sqid,
            "actor_sqid": fan.public_sqid,
        }
        assert message["android"]["notification"] == {
            "channel_id": "appreciation",
            "tag": f"reaction:{n.content_sqid}",
        }
        assert message["apns"]["payload"]["aps"]["badge"] == 1

    def test_switched_off_category_is_not_sent(self, client, db, owner, fan, sent):
        _register(client, owner)
        client.patch(
            "/v1/me/notification-preferences",
            json={"push": {"appreciation": False}},
            headers=_auth(owner),
        )
        n = self._notify(db, owner, fan, emoji="⚡")
        assert push.deliver(db, n.id) == {"status": "switched_off"}
        assert sent == []

    def test_no_device_and_not_configured(self, db, owner, fan, sent, monkeypatch):
        n = self._notify(db, owner, fan, emoji="⚡")
        assert push.deliver(db, n.id) == {"status": "no_device"}
        monkeypatch.setattr(push, "is_configured", lambda: False)
        assert push.deliver(db, n.id) == {"status": "not_configured"}

    def test_appreciation_is_throttled(self, client, db, owner, fan, sent, monkeypatch):
        _register(client, owner)
        seen: set[str] = set()

        def once(key, max_count, window):
            first = key not in seen
            seen.add(key)
            return first

        monkeypatch.setattr(push, "rate_limit_check", once)
        n = self._notify(db, owner, fan, emoji="⚡")
        assert push.deliver(db, n.id)["status"] == "done"
        assert push.deliver(db, n.id) == {"status": "throttled"}
        assert len(sent) == 1

    def test_dead_token_is_deleted(self, client, db, owner, fan, sent, monkeypatch):
        _register(client, owner)
        monkeypatch.setattr(push, "send", lambda message, **kw: push.GONE)
        n = self._notify(db, owner, fan, emoji="⚡")
        assert push.deliver(db, n.id)["gone"] == 1
        assert db.query(PushToken).filter(PushToken.token == TOKEN).count() == 0

    def test_dispatch_enqueues_only_with_a_device(
        self, client, db, owner, fan, sent, monkeypatch
    ):
        from app import tasks

        queued: list[str] = []
        monkeypatch.setattr(
            tasks.send_push, "delay", lambda nid: queued.append(nid), raising=False
        )
        self._notify(db, owner, fan, emoji="⚡")
        assert queued == []
        _register(client, owner)
        n = self._notify(db, owner, fan, emoji="🔥")
        assert queued == [str(n.id)]


class TestFollowedPost:
    def test_fan_out(self, client, db, owner, fan, sent, monkeypatch):
        stranger = _make_user(db, handle_prefix="push_stranger")
        blocked = _make_user(db, handle_prefix="push_blocked")
        db.add_all(
            [
                Follow(follower_id=fan.id, following_id=owner.id),
                Follow(follower_id=blocked.id, following_id=owner.id),
                UserBlock(blocker_id=owner.id, blocked_id=blocked.id),
            ]
        )
        db.commit()
        _register(client, fan)
        delivered: list = []
        monkeypatch.setattr(
            followed_posts.live, "publish_notifications", delivered.extend
        )

        since = datetime.now(timezone.utc)
        _make_post(db, owner=owner, title="batch_1")
        newest = _make_post(db, owner=owner, title="batch_2")
        hidden = _make_post(db, owner=owner, title="batch_hidden")
        hidden.hidden_by_user = True
        db.commit()

        result = followed_posts.fan_out(db, owner.id, since)
        assert result == {"status": "done", "followers": 1, "posts": 2, "pushed": 1}

        rows = (
            db.query(SocialNotification)
            .filter(SocialNotification.notification_type == "followed_post")
            .filter(SocialNotification.actor_id == owner.id)
            .all()
        )
        assert [r.user_id for r in rows] == [fan.id]
        assert rows[0].content_count == 2
        assert rows[0].content_sqid == newest.public_sqid
        assert stranger.id not in [r.user_id for r in rows]

        ((user_id, payload),) = delivered
        assert user_id == fan.id
        assert payload["id"] == str(rows[0].id)
        assert payload["content_count"] == 2
        assert payload["actor_public_sqid"] == owner.public_sqid

        (message,) = sent
        assert message["notification"]["title"] == (
            f"{owner.handle} published 2 artworks"
        )
        assert message["data"]["category"] == "following"

        r = client.get("/v1/social-notifications/", headers=_auth(fan))
        item = r.json()["items"][0]
        assert item["notification_type"] == "followed_post"
        assert item["content_count"] == 2

    def test_nothing_left_means_nothing_sent(self, db, owner, fan, sent):
        db.add(Follow(follower_id=fan.id, following_id=owner.id))
        db.commit()
        since = datetime.now(timezone.utc) + timedelta(minutes=1)
        _make_post(db, owner=owner, title="too_old")
        assert followed_posts.fan_out(db, owner.id, since) == {
            "status": "skipped",
            "reason": "no_posts",
        }

    def test_publish_schedules_once(self, db, owner, monkeypatch):
        scheduled: list[int] = []
        monkeypatch.setattr(followed_posts, "schedule", scheduled.append)
        post = _make_post(db, owner=owner, title="sched")
        assert scheduled == [owner.id]
        post.title = "renamed"
        db.commit()
        assert scheduled == [owner.id]
        post.public_visibility = False
        db.commit()
        post.public_visibility = True
        db.commit()
        assert scheduled == [owner.id, owner.id]  # the 24 h cap lives in schedule()


class TestAppAsks:
    """App 0003: tap targets in ``data``, and the shipped translations."""

    def test_batch_count_and_report_target_travel_in_data(self):
        item = {
            "id": "n1",
            "notification_type": "followed_post",
            "content_sqid": "k3Xa",
            "actor_public_sqid": "Zq1",
            "content_count": 4,
        }
        data = push.build_message("t", item, "x", "", 0)["data"]
        assert data["content_count"] == "4"
        assert "target_user_sqid" not in data

        report = {
            "id": "n2",
            "notification_type": "new_report",
            "target_user_public_sqid": "Ab9",
        }
        data = push.build_message("t", report, "x", "", 0)["data"]
        assert data["target_user_sqid"] == "Ab9"
        assert "content_count" not in data

    @pytest.mark.parametrize(
        "locale, expected",
        [
            ("pt-BR", "pt-br"),
            ("pt-PT", "pt-br"),
            ("pt", "pt-br"),
            ("zh-Hans-CN", "zh-hans"),
            ("zh-Hant", None),
            ("zh-TW", None),
            ("de-AT", "de"),
            ("ko", None),
        ],
    )
    def test_locale_falls_back_to_the_nearest_file(self, locale, expected):
        assert push._best_tag(locale.lower(), push._all_copy()) == expected

    def test_every_translation_keeps_keys_and_placeholders(self):
        import re

        copies = push._all_copy()
        marks = lambda text: sorted(re.findall(r"\{\w+\}", text))
        assert set(copies) >= {"es", "pt-br", "fr", "de", "ru", "ja", "zh-hans"}
        for tag, strings in copies.items():
            assert set(strings) == set(copies["en"]), tag
            for key, text in strings.items():
                assert marks(text) == marks(copies["en"][key]), (tag, key)
