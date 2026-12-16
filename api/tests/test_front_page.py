"""The front page (app/services/front_page.py): which artwork is the hero, for
how long, and the colors read from it."""

from __future__ import annotations

import io
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from PIL import Image

from app.models import Post, PostFile, User
from app.services import front_page
from app.sqids_config import encode_id, encode_user_id
from app.vault import compute_storage_shard

NOW = datetime(2026, 12, 16, 12, 30, tzinfo=timezone.utc)


@pytest.fixture(autouse=True)
def no_cache(monkeypatch):
    store: dict = {}
    monkeypatch.setattr(front_page, "cache_get", lambda k: store.get(k))
    monkeypatch.setattr(
        front_page, "cache_set", lambda k, v, ttl=None: store.__setitem__(k, v)
    )
    return store


def _user(db) -> User:
    tag = uuid.uuid4().hex[:8]
    user = User(handle=f"front_{tag}", email=f"{tag}@example.com", roles=["user"])
    db.add(user)
    db.commit()
    user.public_sqid = encode_user_id(user.id)
    db.commit()
    return user


def _post(db, owner, *, side=64, frames=8, promoted=True, **extra) -> Post:
    key = uuid.uuid4()
    post = Post(
        storage_key=key,
        storage_shard=compute_storage_shard(key),
        owner_id=owner.id,
        kind="artwork",
        title="t",
        art_url=f"https://vault.test/{key}.gif",
        width=side,
        height=side,
        frame_count=frames,
        hash=uuid.uuid4().hex,
        metadata_modified_at=NOW,
        artwork_modified_at=NOW,
        visible=True,
        public_visibility=True,
        promoted=promoted,
        promoted_at=NOW if promoted else None,
        **extra,
    )
    db.add(post)
    db.flush()
    post.public_sqid = encode_id(post.id)
    db.add(PostFile(post_id=post.id, format="gif", file_bytes=1, is_native=True))
    db.commit()
    return post


def _heroes(db, now=NOW) -> list[int]:
    return [h.post.id for h in front_page.get_front_page(db, now).heroes]


def test_hero_must_be_recommended_large_enough_and_moving(db, no_cache):
    artist = _user(db)
    _post(db, artist, side=16)
    _post(db, artist, frames=3)
    _post(db, artist, promoted=False)
    _post(db, artist, hidden_by_mod=True)
    _post(db, artist, hashtags=["nsfw"])
    good = _post(db, artist, side=32, frames=4)
    assert _heroes(db) == [good.id]


def test_empty_recommended_gives_an_empty_page(db):
    page = front_page.get_front_page(db, NOW)
    assert page.heroes == [] and page.strip == [] and page.wall == []


def test_hero_holds_for_two_hours_even_if_recommended_changes(db, no_cache):
    a, b = _user(db), _user(db)
    for _ in range(3):
        _post(db, a), _post(db, b)
    first = _heroes(db)
    page = front_page.get_front_page(db, NOW)
    assert page.changes_at == datetime(2026, 12, 16, 14, tzinfo=timezone.utc)

    _post(db, a)
    later = NOW + timedelta(minutes=80)
    no_cache.pop(f"front-page:{int(NOW.timestamp()) // front_page.SLOT_SECONDS}")
    assert _heroes(db, later) == first


def test_the_guide_gets_another_artist(db):
    a, b = _user(db), _user(db)
    for _ in range(4):
        _post(db, a)
    _post(db, b)
    owners = {h.post.owner_id for h in front_page.get_front_page(db, NOW).heroes}
    assert owners == {a.id, b.id}


def test_take_turns_shows_everything_once_and_spreads_artists():
    posts = [SimpleNamespace(id=i, owner_id=1 if i < 5 else 2) for i in range(9)]
    order = front_page.take_turns(posts, 7)
    assert sorted(p.id for p in order) == list(range(9))
    assert order == front_page.take_turns(posts, 7)
    assert all(x.owner_id != y.owner_id for x, y in zip(order, order[1:]))
    assert order != front_page.take_turns(posts, 8)


def test_wall_hangs_each_size_up_to_its_count(db):
    artist = _user(db)
    for side in (128, 128, 128, 64, 16):
        _post(db, artist, side=side, frames=1)
    wall = front_page.get_front_page(db, NOW).wall
    assert [p.width for p in wall] == [128, 128, 64, 16]


def _gif(frames: list[Image.Image]) -> Image.Image:
    buffer = io.BytesIO()
    frames[0].save(
        buffer, "GIF", save_all=True, append_images=frames[1:], duration=100, loop=0
    )
    return Image.open(buffer)


def _scene(side: str, middle: str) -> Image.Image:
    image = Image.new("RGB", (32, 32), side)
    image.paste(Image.new("RGB", (12, 20), middle), (10, 6))
    return image


def test_colors_come_from_the_sides_and_stay_legible():
    colors = front_page.colors_of(_gif([_scene("#101840", "#ffe060")] * 2))
    rgb = lambda h: tuple(int(h[i : i + 2], 16) for i in (1, 3, 5))  # noqa: E731
    assert colors.steady_sides
    assert colors.ground == "#101840"
    assert front_page.contrast(rgb(colors.ink), rgb(colors.ground)) >= 7
    assert 1 <= len(colors.accents) <= 4


def test_colors_fall_back_to_a_neutral_ink():
    # Two near-identical grays: nothing in the artwork reads on its own ground
    colors = front_page.colors_of(_gif([_scene("#404040", "#484848")]))
    assert colors.ink in ("#ffffff", "#0a0a0e")


def test_flickering_sides_are_reported():
    frames = [_scene("#000000", "#ff0000"), _scene("#ffffff", "#ff0000")] * 2
    assert not front_page.colors_of(_gif(frames)).steady_sides


def test_missing_file_does_not_break_the_page(db):
    _post(db, _user(db))
    assert front_page.get_front_page(db, NOW).heroes[0].colors.ink == "#ffffff"


def test_endpoint_is_public(client):
    response = client.get("/feed/front-page")
    assert response.status_code == 200
    assert set(response.json()) >= {"heroes", "changes_at", "strip", "wall"}
