"""Live hints: tell open clients *what* changed so they refetch it.

Contract: docs/live-updates-push/README.md §1. A hint names a topic and at
most an artwork or author sqid; it never carries data. Clients holding the
SSE stream with ``?hints=1`` (routers/realtime.py) refetch what is on screen
through the normal REST endpoints, so every visibility rule stays where it
already lives.

Three parts:

- **Derivation.** One ORM hook reads the rows a flush changed (reactions,
  comments, comment likes, posts) and turns them into hints, published after
  the commit. Write paths need no calls of their own; the exception is a
  bulk ``query.delete()``/``update()``, which the ORM does not report — use
  ``hint_post()`` there.
- **Broadcast with throttle.** ``hint_bus`` lives in the API process. The
  first hint for a key goes out after a short delay; further ones inside the
  window collapse into one trailing hint.
- **Redis bridge.** The worker is another process: it publishes to a Redis
  channel and the API process forwards (``start_bridge``). Inbox
  notifications created in the worker travel the same way.

Hints are best effort. Nothing here may fail a write: every hook swallows
its own errors.
"""

from __future__ import annotations

import asyncio
import json
import logging
import threading
import time
from typing import Any, Iterable

from sqlalchemy import event, inspect, select
from sqlalchemy.orm import Session

from . import models
from .services import event_bus

logger = logging.getLogger(__name__)

POST = "post"
POST_REACTIONS = "post.reactions"
POST_COMMENTS = "post.comments"
FEED_RECENT = "feed.recent"
FEED_PROMOTED = "feed.promoted"
PULSE = "pulse"
LIVE_IMPRESSIONS = "live.impressions"  # docs/live-impressions/

# Seconds between two hints for the same key.
_WINDOWS = {
    POST: 2.0,
    POST_REACTIONS: 2.0,
    POST_COMMENTS: 2.0,
    FEED_RECENT: 10.0,
    FEED_PROMOTED: 10.0,
    PULSE: 10.0,
    LIVE_IMPRESSIONS: 5.0,
}
# Handlers invalidate response caches right after their commit; a hint that
# beat them to it would make clients refetch the stale page.
_EMIT_DELAY = 0.3

REDIS_CHANNEL = "makapix:live"
_MAX_HINTS_PER_COMMIT = 50  # a bulk job is not worth a hint storm
_INFO_KEY = "live_hints"
_PENDING_KEY = "live_pending"
_PUBLISHED_KEY = "live_published"  # owner ids whose artwork just went public

# Marker for hint entries on a stream queue (notifications are plain dicts).
HINT = "hint"


# ---------------------------------------------------------------------------
# Broadcast bus (API process)
# ---------------------------------------------------------------------------


class HintBus:
    """Every hinted stream gets every public hint; throttled per key."""

    def __init__(self) -> None:
        self._queues: dict[asyncio.Queue, int] = {}  # queue -> user id
        self._cooling: dict[tuple, bool] = {}  # key -> another hint is owed

    def attach(self, queue: asyncio.Queue, user_id: int) -> None:
        self._queues[queue] = user_id

    def detach(self, queue: asyncio.Queue) -> None:
        self._queues.pop(queue, None)

    def submit(self, hint: dict[str, Any]) -> None:
        """Take one hint. Must run on the event loop."""
        only_user = hint.get("_user")
        key = (hint["topic"], hint.get("post") or hint.get("author"), only_user)
        if key in self._cooling:
            self._cooling[key] = True
            return
        self._cooling[key] = False
        loop = asyncio.get_running_loop()
        loop.call_later(_EMIT_DELAY, self._emit, hint)
        loop.call_later(_WINDOWS.get(hint["topic"], 2.0), self._cooled, key, hint)

    def _cooled(self, key: tuple, hint: dict[str, Any]) -> None:
        if self._cooling.pop(key, False):
            self.submit(hint)

    def _emit(self, hint: dict[str, Any]) -> None:
        only_user = hint.get("_user")
        data = {k: v for k, v in hint.items() if not k.startswith("_")}
        for queue, user_id in list(self._queues.items()):
            if only_user is not None and user_id != only_user:
                continue
            try:
                queue.put_nowait((HINT, data))
            except asyncio.QueueFull:
                pass  # best effort; the client reconciles on reconnect


hint_bus = HintBus()


# ---------------------------------------------------------------------------
# Publishing (any process)
# ---------------------------------------------------------------------------


def publish(hints: Iterable[dict[str, Any]]) -> None:
    """Send hints to the streams: directly in the API process, else via Redis."""
    hints = list(hints)
    if not hints:
        return
    if len(hints) > _MAX_HINTS_PER_COMMIT:
        logger.info("live: %d hints in one commit, dropped", len(hints))
        return
    loop = event_bus._loop
    try:
        if loop is not None and not loop.is_closed():
            for hint in hints:
                loop.call_soon_threadsafe(hint_bus.submit, hint)
        else:
            _redis_publish({"hints": hints})
    except Exception:
        logger.warning("live: publish failed", exc_info=True)


def publish_notifications(items: list[tuple[int, dict[str, Any]]]) -> None:
    """Deliver inbox notifications ``(user_id, payload)`` to open streams.

    For code that may run outside the API process (the worker). Request
    handlers keep using ``notification_bus`` directly.
    """
    if not items:
        return
    loop = event_bus._loop
    try:
        if loop is not None and not loop.is_closed():
            for user_id, payload in items:
                event_bus.notification_bus.publish_threadsafe(user_id, payload)
        else:
            for start in range(0, len(items), 200):
                _redis_publish({"notifications": items[start : start + 200]})
    except Exception:
        logger.warning("live: notification publish failed", exc_info=True)


def _redis_publish(message: dict[str, Any]) -> None:
    import os

    from .cache import get_redis_client

    if os.getenv("TEST_DATABASE_URL"):
        return  # tests share the dev stack's Redis; keep them off its streams
    client = get_redis_client()
    if client is not None:
        client.publish(REDIS_CHANNEL, json.dumps(message, default=str))


def handle_bridge_message(raw: str) -> None:
    """Forward one Redis message into this process's buses (API process)."""
    loop = event_bus._loop
    if loop is None or loop.is_closed():
        return
    message = json.loads(raw)
    for hint in message.get("hints") or ():
        loop.call_soon_threadsafe(hint_bus.submit, hint)
    for user_id, payload in message.get("notifications") or ():
        event_bus.notification_bus.publish_threadsafe(int(user_id), payload)


_bridge_stop = threading.Event()


def start_bridge() -> None:
    """Listen for other processes' hints in a daemon thread (API process)."""
    _bridge_stop.clear()
    threading.Thread(target=_bridge_loop, name="live-bridge", daemon=True).start()


def stop_bridge() -> None:
    _bridge_stop.set()


def _bridge_loop() -> None:
    from .cache import get_redis_client

    while not _bridge_stop.is_set():
        try:
            client = get_redis_client()
            if client is None:
                raise RuntimeError("Redis unavailable")
            pubsub = client.pubsub(ignore_subscribe_messages=True)
            pubsub.subscribe(REDIS_CHANNEL)
            try:
                while not _bridge_stop.is_set():
                    message = pubsub.get_message(timeout=5.0)
                    if message and message.get("type") == "message":
                        try:
                            handle_bridge_message(message["data"])
                        except Exception:
                            logger.warning("live: bad bridge message", exc_info=True)
            finally:
                pubsub.close()
        except Exception as e:
            logger.warning("live: bridge down (%s), retrying", e)
            time.sleep(5)


# ---------------------------------------------------------------------------
# Derivation (ORM hook)
# ---------------------------------------------------------------------------

_VISIBILITY = (
    "visible",
    "hidden_by_user",
    "hidden_by_mod",
    "non_conformant",
    "public_visibility",
    "deleted_by_user",
)
# Post columns whose change alters what a viewer sees of the artwork.
_POST_DISPLAY = _VISIBILITY + (
    "title",
    "description",
    "hashtags",
    "mod_hashtags",
    "art_url",
    "hash",
    "promoted",
    "promoted_category",
    "mkpx_file_bytes",
    "license_id",
    "remixable",
)


def _is_public(values: dict[str, Any]) -> bool:
    return bool(
        values.get("visible")
        and values.get("public_visibility")
        and not values.get("hidden_by_user")
        and not values.get("hidden_by_mod")
        and not values.get("non_conformant")
        and not values.get("deleted_by_user")
    )


def _changed(state, names: Iterable[str]) -> bool:
    return any(state.attrs[name].history.has_changes() for name in names)


def _before(state, names: Iterable[str]) -> dict[str, Any]:
    """Column values as they were before this flush."""
    out = {}
    for name in names:
        history = state.attrs[name].history
        if history.deleted:
            out[name] = history.deleted[0]
        else:
            out[name] = getattr(state.obj(), name, None)
    return out


class _Pending:
    """What one flush changed, before sqids and visibility are resolved."""

    def __init__(self) -> None:
        # (topic, post_id, actor_id | None)
        self.post_events: list[tuple[str, int, int | None]] = []
        self.comment_like_events: list[tuple[Any, int | None]] = []  # comment id
        self.was_public: set[int] = set()  # posts public before the flush
        self.listed: set[int] = set()  # posts newly listed
        self.published: set[int] = set()  # posts new or just approved
        self.promoted_changed = False
        self.pulse_posts: set[tuple[int, int | None]] = set()  # (post, actor)


def _scan(session: Session, p: _Pending) -> None:
    for obj in session.new:
        if isinstance(obj, models.Reaction):
            p.post_events.append((POST_REACTIONS, obj.post_id, obj.user_id))
            if obj.user_id is not None:
                p.pulse_posts.add((obj.post_id, obj.user_id))
        elif isinstance(obj, models.Comment):
            p.post_events.append((POST_COMMENTS, obj.post_id, obj.author_id))
            if obj.author_id is not None:
                p.pulse_posts.add((obj.post_id, obj.author_id))
        elif isinstance(obj, models.CommentLike):
            p.comment_like_events.append((obj.comment_id, obj.user_id))
        elif isinstance(obj, models.Post):
            p.listed.add(obj.id)
            p.published.add(obj.id)
    for obj in session.deleted:
        if isinstance(obj, models.Reaction):
            p.post_events.append((POST_REACTIONS, obj.post_id, obj.user_id))
        elif isinstance(obj, models.Comment):
            p.post_events.append((POST_COMMENTS, obj.post_id, None))
        elif isinstance(obj, models.CommentLike):
            p.comment_like_events.append((obj.comment_id, obj.user_id))
    for obj in session.dirty:
        if isinstance(obj, models.Comment):
            if session.is_modified(obj):
                p.post_events.append((POST_COMMENTS, obj.post_id, None))
        elif isinstance(obj, models.Post):
            state = inspect(obj)
            if _changed(state, _POST_DISPLAY):
                p.post_events.append((POST, obj.id, None))
                if _is_public(_before(state, _VISIBILITY)):
                    p.was_public.add(obj.id)
                elif _changed(state, _VISIBILITY):
                    p.listed.add(obj.id)  # became public, if it is public now
            if state.attrs.listed_at.history.has_changes():
                p.listed.add(obj.id)
            if (
                state.attrs.public_visibility.history.has_changes()
                and obj.public_visibility
            ):
                p.published.add(obj.id)
            if state.attrs.promoted.history.has_changes():
                p.promoted_changed = True
                if obj.promoted:
                    p.pulse_posts.add((obj.id, None))


def _resolve(session: Session, p: _Pending) -> tuple[list[dict[str, Any]], set[int]]:
    """Turn pending events into hints, on the flush's own connection.

    Also returns the owners whose artwork just became public (the trigger
    of the followed_post notification).
    """
    conn = session.connection()

    like_posts: dict[Any, int] = {}
    like_ids = {cid for cid, _ in p.comment_like_events}
    if like_ids:
        like_posts = dict(
            conn.execute(
                select(models.Comment.id, models.Comment.post_id).where(
                    models.Comment.id.in_(like_ids)
                )
            ).all()
        )
    events = list(p.post_events)
    for comment_id, actor_id in p.comment_like_events:
        if comment_id in like_posts:
            events.append((POST_COMMENTS, like_posts[comment_id], actor_id))

    post_ids = (
        {pid for _, pid, _ in events} | p.listed | {pid for pid, _ in p.pulse_posts}
    )
    post_ids.discard(None)
    if not post_ids and not p.promoted_changed:
        return [], set()

    posts: dict[int, Any] = {}
    if post_ids:
        rows = conn.execute(
            select(
                models.Post.id,
                models.Post.public_sqid,
                models.Post.owner_id,
                *(getattr(models.Post, name) for name in _VISIBILITY),
                models.User.public_sqid.label("owner_sqid"),
                models.User.reserved.label("owner_reserved"),
            )
            .join(models.User, models.User.id == models.Post.owner_id)
            .where(models.Post.id.in_(post_ids))
        ).all()
        posts = {row.id: row for row in rows}

    actor_ids = {a for _, _, a in events if a is not None}
    actor_ids |= {a for _, a in p.pulse_posts if a is not None}
    reserved_actors: set[int] = set()
    if actor_ids:
        reserved_actors = set(
            conn.execute(
                select(models.User.id).where(
                    models.User.id.in_(actor_ids), models.User.reserved.is_(True)
                )
            ).scalars()
        )

    def public_now(row) -> bool:
        return not row.owner_reserved and _is_public(row._mapping)

    hints: list[dict[str, Any]] = []
    seen: set[tuple] = set()

    def add(hint: dict[str, Any]) -> None:
        key = (hint["topic"], hint.get("post"), hint.get("author"), hint.get("_user"))
        if key not in seen:
            seen.add(key)
            hints.append(hint)

    for topic, post_id, actor_id in events:
        row = posts.get(post_id)
        if row is None or not row.public_sqid or actor_id in reserved_actors:
            continue
        hint = {"topic": topic, "post": row.public_sqid}
        if public_now(row) or (post_id in p.was_public and not row.owner_reserved):
            add(hint)
        else:
            add({**hint, "_user": row.owner_id})  # the owner's streams only

    pulse = False
    for post_id in p.listed:
        row = posts.get(post_id)
        if row is None or not row.public_sqid or not public_now(row):
            continue
        add({"topic": FEED_RECENT, "author": row.owner_sqid, "post": row.public_sqid})
        pulse = True
    for post_id, actor_id in p.pulse_posts:
        row = posts.get(post_id)
        if row is not None and public_now(row) and actor_id not in reserved_actors:
            pulse = True
    if p.promoted_changed:
        add({"topic": FEED_PROMOTED})
    if pulse:
        add({"topic": PULSE})
    publishers = {
        posts[post_id].owner_id
        for post_id in p.published
        if post_id in posts and public_now(posts[post_id])
    }
    return hints, publishers


@event.listens_for(Session, "after_flush")
def _collect(session: Session, flush_context) -> None:
    try:
        # Events pile up over the transaction's flushes and are resolved
        # afresh each time: the last flush sees the final rows (an artwork
        # gets its sqid one flush after its insert).
        pending = session.info.get(_PENDING_KEY)
        if pending is None:
            pending = session.info[_PENDING_KEY] = _Pending()
        _scan(session, pending)
        hints, publishers = _resolve(session, pending)
        manual = [h for h in session.info.get(_INFO_KEY, ()) if h.get("_manual")]
        session.info[_INFO_KEY] = manual + hints
        session.info[_PUBLISHED_KEY] = publishers
    except Exception:
        logger.warning("live: hint derivation failed", exc_info=True)


@event.listens_for(Session, "after_commit")
def _send(session: Session) -> None:
    session.info.pop(_PENDING_KEY, None)
    hints = session.info.pop(_INFO_KEY, None)
    if hints:
        publish(hints)
    publishers = session.info.pop(_PUBLISHED_KEY, None)
    if publishers:
        try:
            from .services import followed_posts

            for owner_id in publishers:
                followed_posts.schedule(owner_id)
        except Exception:
            logger.warning("live: followed_post scheduling failed", exc_info=True)


@event.listens_for(Session, "after_rollback")
def _discard(session: Session) -> None:
    session.info.pop(_PENDING_KEY, None)
    session.info.pop(_INFO_KEY, None)
    session.info.pop(_PUBLISHED_KEY, None)


def hint_post(db: Session, post: models.Post, topic: str) -> None:
    """Queue a hint by hand, for a bulk statement the ORM hook cannot see.

    Call before the commit that carries the change.
    """
    try:
        if not post.public_sqid:
            return
        hint: dict[str, Any] = {
            "topic": topic,
            "post": post.public_sqid,
            "_manual": True,  # survives the hook's re-resolution
        }
        values = {name: getattr(post, name) for name in _VISIBILITY}
        if not _is_public(values):
            hint["_user"] = post.owner_id
        db.info.setdefault(_INFO_KEY, []).append(hint)
    except Exception:
        logger.warning("live: hint_post failed", exc_info=True)
