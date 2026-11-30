"""Tests for the download-stats rollup's vault access-log parsing."""

import json
from datetime import date, datetime, timezone
from uuid import UUID

from app.services.download_stats import _VAULT_URI_RE, _iter_artwork_downloads

KEY = "a1b2c3d4-e5f6-7890-abcd-ef1234567890"
DAY = date(2026, 6, 9)
TS = datetime(2026, 6, 9, 12, 0, tzinfo=timezone.utc).timestamp()


def _entry(
    uri,
    *,
    status=200,
    method="GET",
    host="vault.makapix.club",
    ua="Mozilla/5.0",
    ts=TS,
    logger="http.log.access",
):
    return json.dumps(
        {
            "level": "info",
            "ts": ts,
            "logger": logger,
            "msg": "handled request",
            "status": status,
            "request": {
                "method": method,
                "host": host,
                "uri": uri,
                "headers": {"User-Agent": [ua]},
            },
        }
    )


def _write_log(tmp_path, lines, name="vault-access.log"):
    p = tmp_path / name
    p.write_text("\n".join(lines) + "\n")
    return p


class TestUriRegex:
    def test_artwork(self):
        m = _VAULT_URI_RE.match(f"/24/07/{KEY}.png")
        assert m and m.group("uuid") == KEY

    def test_upscaled(self):
        assert _VAULT_URI_RE.match(f"/24/07/{KEY}_upscaled.webp")

    def test_three_component_paths_do_not_match(self):
        # The retired 3-level layout is not a vault location any more.
        assert not _VAULT_URI_RE.match(f"/a4/47/ee/{KEY}.png")

    def test_other_namespaces_do_not_match(self):
        assert not _VAULT_URI_RE.match(f"/avatar/24/07/{KEY}.jpg")
        assert not _VAULT_URI_RE.match(f"/blog_image/24/07/{KEY}.webp")
        assert not _VAULT_URI_RE.match(f"/mkpx/24/07/{KEY}.mkpx")
        assert not _VAULT_URI_RE.match(f"/api/vault/24/07/{KEY}.gif")

    def test_rejects_non_vault_paths(self):
        assert not _VAULT_URI_RE.match("/lander/product/index.html")
        assert not _VAULT_URI_RE.match("/")


class TestIterArtworkDownloads:
    def test_only_get_200_counts(self, tmp_path):
        log = _write_log(
            tmp_path,
            [
                _entry(f"/24/07/{KEY}.png", status=200),
                _entry(f"/24/07/{KEY}.png", status=304),
                _entry(f"/24/07/{KEY}.png", status=206),
                _entry(f"/24/07/{KEY}.png", status=404),
                _entry(f"/24/07/{KEY}.png", method="HEAD"),
                _entry(f"/24/07/{KEY}.png", method="POST"),
            ],
        )
        assert list(_iter_artwork_downloads([log], DAY)) == [(UUID(KEY), False)]

    def test_query_string_stripped(self, tmp_path):
        log = _write_log(tmp_path, [_entry(f"/24/07/{KEY}.png?t=12345")])
        assert len(list(_iter_artwork_downloads([log], DAY))) == 1

    def test_day_window(self, tmp_path):
        other_day = TS + 86400 * 2
        log = _write_log(
            tmp_path,
            [
                _entry(f"/24/07/{KEY}.png"),
                _entry(f"/24/07/{KEY}.png", ts=other_day),
            ],
        )
        assert len(list(_iter_artwork_downloads([log], DAY))) == 1

    def test_non_access_logger_entries_skipped(self, tmp_path):
        log = _write_log(
            tmp_path,
            [_entry(f"/24/07/{KEY}.png", logger="http.handlers.reverse_proxy")],
        )
        assert list(_iter_artwork_downloads([log], DAY)) == []

    def test_named_access_logger_outputs_counted(self, tmp_path):
        """Sites with their own log directive (the vault subdomains) tag
        entries http.log.access.log0/.log1 — these must count (prod bug
        found at deploy: an exact match dropped every vault entry)."""
        log = _write_log(
            tmp_path,
            [
                _entry(f"/24/07/{KEY}.png", logger="http.log.access.log0"),
                _entry(f"/24/07/{KEY}.png", logger="http.log.access.log1"),
            ],
        )
        assert len(list(_iter_artwork_downloads([log], DAY))) == 2

    def test_bot_classification(self, tmp_path):
        log = _write_log(
            tmp_path,
            [
                _entry(f"/24/07/{KEY}.png", ua="Googlebot/2.1"),
                _entry(f"/24/07/{KEY}.png", ua="Mozilla/5.0"),
            ],
        )
        assert [bot for _, bot in _iter_artwork_downloads([log], DAY)] == [True, False]
