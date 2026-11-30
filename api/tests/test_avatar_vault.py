"""Tests for the avatar sub-vault."""

from uuid import UUID

import pytest

from app.avatar_vault import (
    get_avatar_url,
    save_avatar_image,
    try_delete_avatar_by_public_url,
)
from app.vault import compute_storage_shard

AVATAR_ID = UUID("a1b2c3d4-e5f6-7890-abcd-ef1234567890")
SHARD = "24/07"  # compute_storage_shard(AVATAR_ID)


@pytest.fixture()
def vault(tmp_path, monkeypatch):
    monkeypatch.setenv("VAULT_LOCATION", str(tmp_path))
    monkeypatch.setenv("VAULT_PUBLIC_BASE_URL", "https://vault.test")
    return tmp_path


def test_shard_constant_matches_derivation():
    assert compute_storage_shard(AVATAR_ID) == SHARD


def test_save_writes_exactly_one_file(vault):
    path = save_avatar_image(AVATAR_ID, b"png bytes", "image/png")
    assert path == vault / "avatar" / SHARD / f"{AVATAR_ID}.png"
    assert path.read_bytes() == b"png bytes"
    assert [p for p in vault.rglob("*") if p.is_file()] == [path]


def test_save_rejects_bad_mime(vault):
    with pytest.raises(ValueError):
        save_avatar_image(AVATAR_ID, b"x", "image/tiff")


def test_delete_by_url(vault):
    path = save_avatar_image(AVATAR_ID, b"x", "image/png")
    url = f"https://vault.makapix.club/avatar/{SHARD}/{AVATAR_ID}.png"
    assert try_delete_avatar_by_public_url(url)
    assert not path.exists()


def test_delete_rejects_other_path_shapes(vault):
    """Only /avatar/<a>/<b>/<file> is an avatar URL; anything else is left
    alone (a 3-component path is not a vault location)."""
    path = save_avatar_image(AVATAR_ID, b"x", "image/png")
    assert not try_delete_avatar_by_public_url(
        f"https://vault.test/avatar/a4/47/ee/{AVATAR_ID}.png"
    )
    assert not try_delete_avatar_by_public_url(
        f"https://vault.test/{SHARD}/{AVATAR_ID}.png"
    )
    assert path.exists()


def test_delete_ignores_non_vault_urls(vault):
    assert not try_delete_avatar_by_public_url(
        "https://avatars.githubusercontent.com/u/12345?v=4"
    )
    assert not try_delete_avatar_by_public_url(None)
    assert not try_delete_avatar_by_public_url("")


def test_url_builder_matches_save_location(vault):
    save_avatar_image(AVATAR_ID, b"x", "image/png")
    url = get_avatar_url(AVATAR_ID, ".png")
    rel = url.removeprefix("https://vault.test/")
    assert (vault / rel).exists()
