"""OS push notifications through Firebase Cloud Messaging (HTTP v1).

Contract: docs/live-updates-push/README.md §2. Every inbox notification is
also offered to the recipient's registered devices, in a category the member
can switch off. Title and body are rendered here, in the member's language,
so the OS can show them without the app running.

No SDK: the service-account JSON signs a short-lived OAuth token (PyJWT) and
messages go out over plain HTTPS. Push is inert — endpoints work, nothing is
sent — until ``FCM_CREDENTIALS_FILE`` names a readable key file (bind-mounted
from ``FCM_CREDENTIALS_HOST_PATH``; see docs/live-updates-push/OWNER-SETUP.md).

Sends run in the worker (``tasks.send_push``); the request path only checks
"has this member any device?" and enqueues.
"""

from __future__ import annotations

import json
import logging
import os
import time
from functools import lru_cache
from pathlib import Path
from typing import Any
from uuid import UUID

import httpx
import jwt
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, schemas
from ..cache import rate_limit_check
from ..constants import NotificationType as T

logger = logging.getLogger(__name__)

PLATFORMS = ("android", "ios")
CATEGORIES = ("conversation", "appreciation", "following", "account", "moderation")
_CATEGORY = {
    T.COMMENT: "conversation",
    T.COMMENT_REPLY: "conversation",
    T.MENTION: "conversation",
    T.REACTION: "appreciation",
    T.COMMENT_LIKE: "appreciation",
    T.FOLLOW: "appreciation",
    T.REMIX: "appreciation",
    T.PROFILE_BANNER: "appreciation",
    T.FOLLOWED_POST: "following",
    T.NEW_REPORT: "moderation",
    T.POST_PENDING: "moderation",
}
_DEFAULT_CATEGORY = "account"

# One appreciation push per recipient, type and subject in this window; the
# inbox still records every event.
APPRECIATION_WINDOW_SECONDS = 600
TOKEN_MAX_AGE_DAYS = 90

# Types whose body is the comment excerpt (when there is one).
_PREVIEW_BODY = {T.COMMENT, T.COMMENT_REPLY, T.MENTION, T.COMMENT_LIKE}
# Types that say nothing beyond their title (lock screens are public).
_NO_BODY = {T.NEW_REPORT, T.REPORT_RESOLVED, T.MODERATOR_GRANTED, T.MODERATOR_REVOKED}

_COPY_DIR = Path(__file__).resolve().parent.parent / "push_copy"
_SCOPE = "https://www.googleapis.com/auth/firebase.messaging"


def category_for(notification_type: str) -> str:
    return _CATEGORY.get(notification_type, _DEFAULT_CATEGORY)


def preferences(push_prefs: dict | None) -> dict[str, bool]:
    """The full category → on/off map; anything not switched off is on."""
    stored = push_prefs or {}
    return {name: stored.get(name) is not False for name in CATEGORIES}


# ---------------------------------------------------------------------------
# Copy
# ---------------------------------------------------------------------------


@lru_cache(maxsize=1)
def _all_copy() -> dict[str, dict[str, str]]:
    return {
        path.stem.lower(): json.loads(path.read_text(encoding="utf-8"))
        for path in _COPY_DIR.glob("*.json")
    }


def copy_for(locale: str | None) -> dict[str, str]:
    """English overlaid with the best match (``_best_tag``)."""
    copies = _all_copy()
    strings = dict(copies["en"])
    if locale:
        match = copies.get(_best_tag(locale.lower(), copies))
        if match:
            strings.update(match)
    return strings


def _best_tag(tag: str, copies: dict[str, dict[str, str]]) -> str | None:
    """The copy file for a locale tag: the tag itself, then the tag with
    trailing subtags dropped (zh-hans-cn → zh-hans → zh), then any file of
    the same language (pt-pt → pt-br) — a sibling beats English."""
    parts = tag.split("-")
    for end in range(len(parts), 0, -1):
        candidate = "-".join(parts[:end])
        if candidate in copies:
            return candidate
    if parts[0] == "zh":
        return None  # Simplified is not a stand-in for Traditional
    siblings = sorted(t for t in copies if t.split("-")[0] == parts[0])
    return siblings[0] if siblings else None


def _fill(template: str, **values: Any) -> str:
    out = template
    for name, value in values.items():
        out = out.replace("{" + name + "}", str(value))
    return " ".join(out.split())  # an empty placeholder leaves no double space


def render(item: dict[str, Any], locale: str | None) -> tuple[str, str]:
    """Title and body for one inbox item (the REST item shape)."""
    copy = copy_for(locale)
    kind = item.get("notification_type") or ""
    actor = item.get("actor_handle") or copy["guest"]
    if item.get("actor_public_sqid") is None and item.get("actor_handle"):
        # A guest's stored handle is the English phrase; say it in the
        # member's language.
        from .social_notifications import GUEST_ACTOR_HANDLE

        if item["actor_handle"] == GUEST_ACTOR_HANDLE:
            actor = copy["guest"]
    count = item.get("content_count") or 1
    values = {"actor": actor, "emoji": item.get("emoji") or "", "count": count}

    key = f"{kind}_title"
    if kind in (T.FOLLOWED_POST, T.POST_PENDING):
        key = f"{kind}_title_many" if count > 1 else f"{kind}_title_one"
    if key not in copy:
        return copy["generic_title"], copy["generic_body"]
    title = _fill(copy[key], **values)

    if f"{kind}_body" in copy:
        body = _fill(copy[f"{kind}_body"], **values)
    elif kind in _NO_BODY:
        body = ""
    elif kind in _PREVIEW_BODY and item.get("comment_preview"):
        body = item["comment_preview"]
    elif item.get("content_sqid"):
        body = item.get("content_title") or copy["untitled_artwork"]
    else:
        body = item.get("content_title") or ""
    return title[:120], body[:240]


def build_message(
    token: str, item: dict[str, Any], title: str, body: str, badge: int
) -> dict[str, Any]:
    """The FCM v1 ``message`` object for one device."""
    kind = item["notification_type"]
    category = category_for(kind)
    data = {
        "notification_id": item.get("id"),
        "type": kind,
        "category": category,
        "post_sqid": item.get("content_sqid"),
        "comment_id": item.get("comment_id"),
        "actor_sqid": item.get("actor_public_sqid"),
        # A batch ("published 4 artworks") opens the artist, not one artwork.
        "content_count": item.get("content_count"),
        # A report about a member opens that member's profile.
        "target_user_sqid": item.get("target_user_public_sqid"),
    }
    subject = item.get("content_sqid") or item.get("actor_public_sqid") or "all"
    tag = f"{kind}:{subject}"[:64]
    notification = {"title": title}
    if body:
        notification["body"] = body
    return {
        "token": token,
        "notification": notification,
        "data": {k: str(v) for k, v in data.items() if v is not None},
        "android": {"notification": {"channel_id": category, "tag": tag}},
        "apns": {
            "headers": {"apns-collapse-id": tag},
            "payload": {
                "aps": {"badge": badge, "sound": "default", "thread-id": category}
            },
        },
    }


# ---------------------------------------------------------------------------
# FCM transport
# ---------------------------------------------------------------------------


def _credentials_file() -> str | None:
    return os.getenv("FCM_CREDENTIALS_FILE")


def is_configured() -> bool:
    """True when a key file is mounted (``/dev/null`` stands in for none)."""
    path = _credentials_file()
    try:
        return bool(path) and os.path.isfile(path) and os.path.getsize(path) > 0
    except OSError:
        return False


@lru_cache(maxsize=1)
def _service_account() -> dict[str, Any]:
    return json.loads(Path(_credentials_file()).read_text(encoding="utf-8"))


_token: tuple[str, float] | None = None  # (access token, expiry)


def _access_token() -> str:
    global _token
    now = time.time()
    if _token and _token[1] - 60 > now:
        return _token[0]
    account = _service_account()
    assertion = jwt.encode(
        {
            "iss": account["client_email"],
            "scope": _SCOPE,
            "aud": account["token_uri"],
            "iat": int(now),
            "exp": int(now) + 3600,
        },
        account["private_key"],
        algorithm="RS256",
        headers={"kid": account.get("private_key_id")},
    )
    response = httpx.post(
        account["token_uri"],
        data={
            "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
            "assertion": assertion,
        },
        timeout=10,
    )
    response.raise_for_status()
    payload = response.json()
    _token = (payload["access_token"], now + int(payload.get("expires_in", 3600)))
    return _token[0]


SENT, GONE, FAILED = "sent", "gone", "failed"


def send(message: dict[str, Any], *, validate_only: bool = False) -> str:
    """Send one message. Returns SENT, GONE (delete the token) or FAILED."""
    project = _service_account()["project_id"]
    response = httpx.post(
        f"https://fcm.googleapis.com/v1/projects/{project}/messages:send",
        headers={"Authorization": f"Bearer {_access_token()}"},
        json={"message": message, "validate_only": validate_only},
        timeout=10,
    )
    if response.status_code == 200:
        return SENT
    code = ""
    try:
        error = response.json().get("error", {})
        for detail in error.get("details", []):
            code = detail.get("errorCode") or code
        text = error.get("message", "")
    except ValueError:
        text = response.text[:200]
    if (
        response.status_code == 404
        or code == "UNREGISTERED"
        or (code == "INVALID_ARGUMENT" and "registration token" in text)
    ):
        return GONE
    logger.warning("FCM send failed: HTTP %s %s %s", response.status_code, code, text)
    return FAILED


# ---------------------------------------------------------------------------
# Delivery
# ---------------------------------------------------------------------------


def enqueue(db: Session, notification: models.SocialNotification) -> None:
    """Hand a committed notification to the worker if the member has a device."""
    try:
        if not is_configured():
            return
        has_device = db.execute(
            select(models.PushToken.id)
            .where(models.PushToken.user_id == notification.user_id)
            .limit(1)
        ).first()
        if has_device:
            from ..tasks import send_push

            send_push.delay(str(notification.id))
    except Exception:
        logger.warning("push: enqueue failed", exc_info=True)


def deliver(db: Session, notification_id: str | UUID) -> dict[str, Any]:
    """Send one inbox notification to its recipient's devices (worker)."""
    if not is_configured():
        return {"status": "not_configured"}
    notification = db.get(models.SocialNotification, UUID(str(notification_id)))
    if notification is None:
        return {"status": "gone"}
    user_id = notification.user_id
    kind = notification.notification_type
    category = category_for(kind)

    # Core selects: the recipient may be a reserved account, which the ORM
    # filter hides but which still gets its own notifications.
    row = db.execute(
        select(models.User.locale, models.User.push_prefs).where(
            models.User.id == user_id
        )
    ).first()
    if row is None:
        return {"status": "gone"}
    if not preferences(row.push_prefs)[category]:
        return {"status": "switched_off"}

    tokens = db.execute(
        select(models.PushToken.id, models.PushToken.token).where(
            models.PushToken.user_id == user_id
        )
    ).all()
    if not tokens:
        return {"status": "no_device"}

    item = schemas.SocialNotification.model_validate(notification).model_dump(
        mode="json"
    )
    if category == "appreciation":
        subject = item.get("content_sqid") or notification.actor_id or "all"
        if not rate_limit_check(
            f"push:quiet:{user_id}:{kind}:{subject}", 1, APPRECIATION_WINDOW_SECONDS
        ):
            return {"status": "throttled"}

    from .social_notifications import SocialNotificationService

    badge = SocialNotificationService.get_unread_count(db, user_id)
    title, body = render(item, row.locale)

    counts = {SENT: 0, GONE: 0, FAILED: 0}
    gone_ids = []
    for token_id, token in tokens:
        try:
            result = send(build_message(token, item, title, body, badge))
        except Exception as e:
            logger.warning("push: send error (%s): %s", type(e).__name__, e)
            result = FAILED
        counts[result] += 1
        if result == GONE:
            gone_ids.append(token_id)
    if gone_ids:
        db.query(models.PushToken).filter(models.PushToken.id.in_(gone_ids)).delete(
            synchronize_session=False
        )
        db.commit()
    return {"status": "done", **counts}
