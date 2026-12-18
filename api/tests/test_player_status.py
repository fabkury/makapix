"""MQTT player status (`makapix/player/+/status`): one bad field must not cost
the rest. `players.current_post_id` is a foreign key, so an id with no post
behind it used to roll back the whole update (connection state, last-seen
time, firmware version)."""

from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy.orm import Session

from app.models import Player, User
from app.mqtt import player_status
from tests.conftest import _get_test_session_local
from tests.test_admin_pulse import _make_post, _make_user


@pytest.fixture
def owner(db: Session) -> User:
    return _make_user(db, handle_prefix="ps_owner", roles=["user"])


@pytest.fixture
def player(db: Session, owner: User) -> Player:
    player = Player(
        owner_id=owner.id,
        name="Desk",
        device_model="p64",
        firmware_version="0.1.0",
        registration_status="registered",
        connection_status="offline",
        last_seen_at=datetime.now(timezone.utc) - timedelta(days=1),
    )
    db.add(player)
    db.commit()
    db.refresh(player)
    return player


@pytest.fixture(autouse=True)
def _status_uses_test_db(monkeypatch):
    factory = _get_test_session_local()
    monkeypatch.setattr(player_status, "get_session", lambda: iter([factory()]))
    player_status._bad_post_id_logged_at.clear()


def _send(player: Player, **fields) -> None:
    payload = {"player_key": str(player.player_key), "status": "online", **fields}
    player_status._on_status_message(
        None, None, SimpleNamespace(payload=json.dumps(payload).encode())
    )


def _fresh(db: Session, player: Player) -> Player:
    db.expire_all()
    return db.get(Player, player.id)


def test_known_post_is_stored(db: Session, owner: User, player: Player):
    post = _make_post(db, owner=owner, title="ps_known")
    _send(player, current_post_id=post.id, firmware_version="0.2.0")

    stored = _fresh(db, player)
    assert stored.current_post_id == post.id
    assert stored.connection_status == "online"
    assert stored.firmware_version == "0.2.0"


@pytest.mark.parametrize("bad", [900003, -1, "137", 1.5, True, [1]])
def test_unknown_post_id_keeps_the_rest_of_the_update(
    db: Session, owner: User, player: Player, bad
):
    before = player.last_seen_at
    post = _make_post(db, owner=owner, title="ps_previous")
    player.current_post_id = post.id
    db.commit()

    _send(player, current_post_id=bad, firmware_version="0.3.1")

    stored = _fresh(db, player)
    assert stored.current_post_id is None
    assert stored.connection_status == "online"
    assert stored.last_seen_at > before
    assert stored.firmware_version == "0.3.1"


@pytest.mark.parametrize("none", [None, 0])
def test_null_or_zero_clears_the_current_post(
    db: Session, owner: User, player: Player, none
):
    player.current_post_id = _make_post(db, owner=owner, title="ps_clear").id
    db.commit()

    _send(player, current_post_id=none)

    assert _fresh(db, player).current_post_id is None


def test_absent_field_leaves_the_current_post(db: Session, owner: User, player: Player):
    post = _make_post(db, owner=owner, title="ps_absent")
    player.current_post_id = post.id
    db.commit()

    _send(player)

    assert _fresh(db, player).current_post_id == post.id


def test_unknown_post_id_is_logged_at_most_hourly_per_player(player: Player, caplog):
    with caplog.at_level(logging.WARNING, logger=player_status.logger.name):
        for _ in range(5):
            _send(player, current_post_id=900007)
    warnings = [r for r in caplog.records if "names no post" in r.getMessage()]
    assert len(warnings) == 1
    assert "900007" in warnings[0].getMessage()
    assert not [r for r in caplog.records if r.levelno >= logging.ERROR]
