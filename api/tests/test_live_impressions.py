"""GET /live/impressions — "Live on players" (docs/live-impressions/).

Device model only, never the member behind the device; only what the Recent
feed would show the caller; a 60-minute window; one hint per new showing.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import live
from app.models import Player, User, UserBlock, ViewEvent
from app.services import live_impressions
from tests.test_admin_pulse import _auth, _make_post, _make_user

URL = "/v1/live/impressions"


@pytest.fixture
def viewer(db: Session) -> User:
    return _make_user(db, handle_prefix="lv_viewer", roles=["user"])


@pytest.fixture
def artist(db: Session) -> User:
    return _make_user(db, handle_prefix="lv_artist", roles=["user"])


@pytest.fixture
def owner(db: Session) -> User:
    return _make_user(db, handle_prefix="lv_owner", roles=["user"])


def _player(db: Session, owner: User, model: str | None = "p3a") -> Player:
    player = Player(
        owner_id=owner.id,
        name="Secret bedroom name",
        device_model=model,
        registration_status="registered",
    )
    db.add(player)
    db.commit()
    db.refresh(player)
    return player


def _show(
    db: Session,
    post,
    *,
    user: User | None = None,
    player: Player | None = None,
    device_type: str = "player",
    view_type: str = "impression",
    minutes_ago: float = 1,
) -> ViewEvent:
    event = ViewEvent(
        id=uuid.uuid4(),
        post_id=post.id,
        viewer_user_id=user.id if user else None,
        viewer_ip_hash="h" * 64,
        device_type=device_type,
        view_source="player" if player else "web",
        view_type=view_type,
        player_id=player.id if player else None,
        created_at=datetime.now(timezone.utc) - timedelta(minutes=minutes_ago),
    )
    db.add(event)
    db.commit()
    return event


def _unsaved(post, *, user: User | None = None, player: Player | None = None):
    """A showing as the worker hands it to the hint, not yet in the table."""
    return live_impressions.Showing(
        id=uuid.uuid4(),
        post_id=post.id,
        created_at=datetime.now(timezone.utc),
        player_id=player.id if player else None,
        viewer_user_id=user.id if user else None,
        viewer_ip_hash="h" * 64,
        device_type="player" if player else "desktop",
    )


def _items(client: TestClient, user: User, **params) -> list[dict]:
    response = client.get(URL, headers=_auth(user), params=params)
    assert response.status_code == 200, response.text
    return response.json()["items"]


def test_requires_sign_in(client: TestClient):
    assert client.get(URL).status_code == 401


def test_empty(client: TestClient, viewer: User):
    assert client.get(URL, headers=_auth(viewer)).json() == {"items": []}


def test_config_advertises_the_feature(client: TestClient):
    assert client.get("/v1/config").json()["live_impressions"] is True


def test_rows_newest_first_with_device_and_post(
    client: TestClient, db: Session, viewer: User, artist: User, owner: User
):
    first = _make_post(db, owner=artist, title="lv_first")
    second = _make_post(db, owner=artist, title="lv_second")
    player = _player(db, owner, "p3a")
    old = _show(db, first, user=owner, player=player, minutes_ago=5)
    new = _show(db, second, user=owner, player=player, minutes_ago=1)
    # An Artwork View is not a showing.
    _show(db, first, user=owner, player=player, view_type="view")

    items = _items(client, viewer)
    assert [i["post"]["id"] for i in items] == [second.id, first.id]
    assert items[0]["shown_at"].startswith(new.created_at.isoformat()[:19])
    assert items[1]["shown_at"].startswith(old.created_at.isoformat()[:19])
    assert len({i["id"] for i in items}) == 2
    assert items[0]["device_model"] == "p3a"
    assert items[0]["web_player"] is False
    assert items[0]["post"]["id"] == second.id
    assert items[0]["post"]["owner"]["handle"] == artist.handle
    assert set(items[0]) == {"id", "shown_at", "device_model", "web_player", "post"}


def test_never_names_the_device_owner(
    client: TestClient, db: Session, viewer: User, artist: User, owner: User
):
    post = _make_post(db, owner=artist, title="lv_private")
    player = _player(db, owner)
    _show(db, post, user=owner, player=player)

    body = json.dumps(_items(client, viewer))
    assert owner.handle not in body
    assert owner.public_sqid not in body
    assert "Secret bedroom name" not in body
    assert str(player.id) not in body


def test_web_player_and_generic_player(
    client: TestClient, db: Session, viewer: User, artist: User, owner: User
):
    post = _make_post(db, owner=artist, title="lv_kinds")
    _show(db, post, device_type="desktop", minutes_ago=3)  # anonymous Web Player
    _show(db, post, user=owner, player=_player(db, owner, None), minutes_ago=2)

    generic, web = _items(client, viewer)
    assert (web["device_model"], web["web_player"]) == (None, True)
    assert (generic["device_model"], generic["web_player"]) == (None, False)


def test_window_and_limit(
    client: TestClient, db: Session, viewer: User, artist: User, owner: User
):
    player = _player(db, owner)
    _show(
        db, _make_post(db, owner=artist, title="lv_old"), player=player, minutes_ago=61
    )
    for minutes in (1, 2, 3):
        post = _make_post(db, owner=artist, title=f"lv_window_{minutes}")
        _show(db, post, user=owner, player=player, minutes_ago=minutes)

    assert len(_items(client, viewer)) == 3
    assert len(_items(client, viewer, limit=2)) == 2
    assert (
        client.get(URL, headers=_auth(viewer), params={"limit": 51}).status_code == 422
    )


def test_only_what_the_recent_feed_would_show(
    client: TestClient, db: Session, viewer: User, artist: User, owner: User
):
    player = _player(db, owner)
    pending = _make_post(db, owner=artist, title="lv_pending")
    pending.public_visibility = False
    hidden = _make_post(db, owner=artist, title="lv_hidden")
    hidden.hidden_by_user = True
    blocked_artist = _make_user(db, handle_prefix="lv_blocked", roles=["user"])
    blocked = _make_post(db, owner=blocked_artist, title="lv_blocked")
    db.add(UserBlock(blocker_id=viewer.id, blocked_id=blocked_artist.id))
    own = _make_post(db, owner=viewer, title="lv_own")
    db.commit()
    for p in (pending, hidden, blocked, own):
        _show(db, p, user=owner, player=player)

    assert [i["post"]["id"] for i in _items(client, viewer)] == [own.id]


def test_reserved_account_showings_are_hidden_and_not_hinted(
    client: TestClient,
    db: Session,
    viewer: User,
    artist: User,
    owner: User,
    monkeypatch,
):
    captured: list[dict] = []
    monkeypatch.setattr(live, "publish", lambda items: captured.extend(items))

    post = _make_post(db, owner=artist, title="lv_reserved")
    _show(db, post, user=owner, player=_player(db, owner))
    captured.clear()  # publishing the post hinted the feeds
    other = _make_post(db, owner=artist, title="lv_reserved_other")
    captured.clear()
    live_impressions.hint_new_showing(db, _unsaved(other, user=owner))
    live_impressions.hint_new_showing(db, _unsaved(other))  # anonymous Web Player
    assert captured == [{"topic": "live.impressions"}] * 2
    assert len(_items(client, viewer)) == 1

    owner.reserved = True
    db.commit()
    captured.clear()
    live_impressions.hint_new_showing(db, _unsaved(other, user=owner))
    assert captured == []
    assert _items(client, viewer) == []


# --- One device cannot fill the list (docs/live-impressions/ D6) ------------


def test_one_row_per_device_and_artwork(
    client: TestClient, db: Session, viewer: User, artist: User, owner: User
):
    """A device looping on one artwork is one row, at its latest showing."""
    looped = _make_post(db, owner=artist, title="lv_looped")
    player = _player(db, owner)
    for minutes in (50, 30, 10, 0.5):
        _show(db, looped, user=owner, player=player, minutes_ago=minutes)

    first = _items(client, viewer)
    assert len(first) == 1
    newest = (
        db.query(ViewEvent)
        .filter(ViewEvent.post_id == looped.id)
        .order_by(ViewEvent.created_at.desc())
        .first()
    )
    assert first[0]["shown_at"].startswith(newest.created_at.isoformat()[:19])

    # Another showing moves the row; its id stays, so clients don't re-add it.
    _show(db, looped, user=owner, player=player, minutes_ago=0)
    second = _items(client, viewer)
    assert len(second) == 1
    assert second[0]["id"] == first[0]["id"]
    assert second[0]["shown_at"] > first[0]["shown_at"]


def test_same_artwork_on_two_devices_is_two_rows(
    client: TestClient, db: Session, viewer: User, artist: User, owner: User
):
    post = _make_post(db, owner=artist, title="lv_two_devices")
    _show(db, post, user=owner, player=_player(db, owner), minutes_ago=2)
    _show(db, post, user=owner, player=_player(db, owner, "p64"), minutes_ago=1)
    _show(db, post, user=owner, device_type="desktop", minutes_ago=3)  # Web Player

    items = _items(client, viewer)
    assert [(i["device_model"], i["web_player"]) for i in items] == [
        ("p64", False),
        ("p3a", False),
        (None, True),
    ]
    assert len({i["id"] for i in items}) == 3


def test_at_most_three_rows_per_device(
    client: TestClient, db: Session, viewer: User, artist: User, owner: User
):
    busy = _player(db, owner, "p3a")
    quiet = _player(db, owner, "p64")
    busy_posts = [_make_post(db, owner=artist, title=f"lv_busy_{i}") for i in range(6)]
    for minutes, post in enumerate(busy_posts):  # busy_posts[0] is the newest
        _show(db, post, user=owner, player=busy, minutes_ago=minutes + 1)
    quiet_post = _make_post(db, owner=artist, title="lv_quiet")
    _show(db, quiet_post, user=owner, player=quiet, minutes_ago=30)

    items = _items(client, viewer)
    assert [i["post"]["id"] for i in items] == [p.id for p in busy_posts[:3]] + [
        quiet_post.id
    ]


def test_hidden_artworks_do_not_use_up_a_devices_rows(
    client: TestClient, db: Session, viewer: User, artist: User, owner: User
):
    player = _player(db, owner)
    shown = _make_post(db, owner=artist, title="lv_cap_shown")
    _show(db, shown, user=owner, player=player, minutes_ago=10)
    for i in range(3):
        hidden = _make_post(db, owner=artist, title=f"lv_cap_hidden_{i}")
        hidden.hidden_by_user = True
        db.commit()
        _show(db, hidden, user=owner, player=player, minutes_ago=i + 1)

    assert [i["post"]["id"] for i in _items(client, viewer)] == [shown.id]


def test_row_id_names_nothing(
    client: TestClient, db: Session, viewer: User, artist: User, owner: User
):
    post = _make_post(db, owner=artist, title="lv_row_id")
    player = _player(db, owner)
    event = _show(db, post, user=owner, player=player)

    (item,) = _items(client, viewer)
    uuid.UUID(item["id"])  # still UUID-shaped
    assert item["id"] not in (str(event.id), str(player.id), str(player.player_key))


def test_a_repeat_sends_no_hint(db: Session, artist: User, owner: User, monkeypatch):
    captured: list[dict] = []
    monkeypatch.setattr(live, "publish", lambda items: captured.extend(items))
    post = _make_post(db, owner=artist, title="lv_hint_repeat")
    other = _make_post(db, owner=artist, title="lv_hint_other")
    player = _player(db, owner)
    _show(db, post, user=owner, player=player, minutes_ago=5)
    captured.clear()

    live_impressions.hint_new_showing(db, _unsaved(post, user=owner, player=player))
    assert captured == []  # same device, same artwork, within the hour

    live_impressions.hint_new_showing(db, _unsaved(other, user=owner, player=player))
    live_impressions.hint_new_showing(
        db, _unsaved(post, user=owner, player=_player(db, owner, "p64"))
    )
    assert captured == [{"topic": "live.impressions"}] * 2


def test_a_showing_after_the_window_hints_again(
    db: Session, artist: User, owner: User, monkeypatch
):
    captured: list[dict] = []
    monkeypatch.setattr(live, "publish", lambda items: captured.extend(items))
    post = _make_post(db, owner=artist, title="lv_hint_window")
    player = _player(db, owner)
    _show(db, post, user=owner, player=player, minutes_ago=61)
    captured.clear()

    live_impressions.hint_new_showing(db, _unsaved(post, user=owner, player=player))
    assert captured == [{"topic": "live.impressions"}]
