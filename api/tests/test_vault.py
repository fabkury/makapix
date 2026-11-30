"""Test vault storage utilities."""

import hashlib
from uuid import UUID

import pytest

from app.vault import (
    TMP_SUFFIX,
    compute_storage_shard,
    delete_all_artwork_formats,
    delete_artwork_from_vault,
    get_artwork_file_path,
    get_artwork_url,
    get_upscaled_file_path,
    save_artwork_to_vault,
    save_upscaled_artwork,
    write_file_atomic,
)

# Worked example: sha256("a1b2c3d4-e5f6-7890-abcd-ef1234567890") starts
# a447ee..., and 0xa4 & 0x3f = 0x24, 0x47 & 0x3f = 0x07.
WORKED_KEY = UUID("a1b2c3d4-e5f6-7890-abcd-ef1234567890")
SHARD = "24/07"


@pytest.fixture()
def vault(tmp_path, monkeypatch):
    """Point VAULT_LOCATION at a temp dir."""
    monkeypatch.setenv("VAULT_LOCATION", str(tmp_path))
    return tmp_path


class TestShardDerivation:
    def test_worked_example(self):
        assert compute_storage_shard(WORKED_KEY) == SHARD

    def test_matches_digest_masking(self):
        key = UUID("12345678-1234-5678-1234-567812345678")
        d = hashlib.sha256(str(key).encode()).digest()
        assert compute_storage_shard(key) == f"{d[0] & 0x3F:02x}/{d[1] & 0x3F:02x}"

    def test_components_in_range(self):
        """Both components must be in 00..3f (4,096 shards)."""
        for i in range(50):
            a, b = compute_storage_shard(UUID(int=i)).split("/")
            assert 0 <= int(a, 16) <= 0x3F
            assert 0 <= int(b, 16) <= 0x3F

    def test_deterministic(self):
        key = UUID("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")
        assert compute_storage_shard(key) == compute_storage_shard(key)


class TestRequiredShard:
    """Paths must never be silently derived from the key: the stored shard
    is the source of truth for where a row's files live."""

    def test_file_path_requires_shard(self, vault):
        with pytest.raises(ValueError):
            get_artwork_file_path(WORKED_KEY, ".png", None)
        with pytest.raises(ValueError):
            get_artwork_file_path(WORKED_KEY, ".png", "")

    def test_url_requires_shard(self, vault):
        with pytest.raises(ValueError):
            get_artwork_url(WORKED_KEY, ".png", None)

    def test_upscaled_path_requires_shard(self, vault):
        with pytest.raises(ValueError):
            get_upscaled_file_path(WORKED_KEY, None)


class TestPathAndUrlBuilders:
    def test_shard_path(self, vault):
        p = get_artwork_file_path(WORKED_KEY, "png", "24/07")
        assert p == vault / "24/07" / f"{WORKED_KEY}.png"

    def test_url_uses_shard_opaquely(self, vault, monkeypatch):
        monkeypatch.setenv("VAULT_PUBLIC_BASE_URL", "https://vault.test")
        assert (
            get_artwork_url(WORKED_KEY, ".gif", "24/07")
            == f"https://vault.test/24/07/{WORKED_KEY}.gif"
        )

    def test_url_requires_public_base_url(self, vault, monkeypatch):
        """VAULT_PUBLIC_BASE_URL is required — no /api/vault fallback
        (docs/remove-api-vault/): unset must fail loudly, not mint dead
        relative URLs."""
        monkeypatch.delenv("VAULT_PUBLIC_BASE_URL", raising=False)
        with pytest.raises(RuntimeError, match="VAULT_PUBLIC_BASE_URL"):
            get_artwork_url(WORKED_KEY, ".gif", "24/07")


class TestAtomicWrite:
    def test_writes_content_and_leaves_no_tmp(self, vault):
        target = vault / "x" / "file.bin"
        write_file_atomic(target, b"hello")
        assert target.read_bytes() == b"hello"
        assert not list(vault.rglob(f"*{TMP_SUFFIX}"))

    def test_overwrites_existing(self, vault):
        target = vault / "file.bin"
        write_file_atomic(target, b"one")
        write_file_atomic(target, b"two")
        assert target.read_bytes() == b"two"


class TestSave:
    def test_save_writes_exactly_one_file(self, vault):
        content = b"fake png bytes"
        path = save_artwork_to_vault(WORKED_KEY, content, "png", SHARD)
        assert path == vault / SHARD / f"{WORKED_KEY}.png"
        assert path.read_bytes() == content
        assert [p for p in vault.rglob("*") if p.is_file()] == [path]

    def test_save_requires_shard(self, vault):
        with pytest.raises(ValueError):
            save_artwork_to_vault(WORKED_KEY, b"x", "png", None)

    def test_save_rejects_unknown_format(self, vault):
        with pytest.raises(ValueError):
            save_artwork_to_vault(WORKED_KEY, b"x", "tiff", SHARD)

    def test_save_upscaled(self, vault):
        content = b"upscaled webp"
        path = save_upscaled_artwork(WORKED_KEY, content, SHARD)
        assert path == vault / SHARD / f"{WORKED_KEY}_upscaled.webp"
        assert path.read_bytes() == content


class TestDelete:
    def test_delete_removes_file(self, vault):
        path = save_artwork_to_vault(WORKED_KEY, b"x", "png", SHARD)
        assert delete_artwork_from_vault(WORKED_KEY, ".png", SHARD) is True
        assert not path.exists()

    def test_delete_missing_returns_false(self, vault):
        assert delete_artwork_from_vault(WORKED_KEY, ".png", SHARD) is False

    def test_delete_all_formats(self, vault):
        save_artwork_to_vault(WORKED_KEY, b"p", "png", SHARD)
        save_artwork_to_vault(WORKED_KEY, b"g", "gif", SHARD)
        save_upscaled_artwork(WORKED_KEY, b"u", SHARD)

        results = delete_all_artwork_formats(WORKED_KEY, ["png", "gif"], SHARD)
        assert results == {"png": True, "gif": True, "upscaled": True}
        leftovers = [p for p in vault.rglob("*") if p.is_file()]
        assert leftovers == []
