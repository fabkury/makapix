"""Vault access log → download statistics rollup service.

One nightly pass (invoked by :func:`app.tasks.rollup_download_stats`)
fills ``download_stats_daily`` — per-artwork download counts: GET + status
200 only, artwork class only, read from the vault-subdomain access log
(``vault-access.log`` / ``vault-dev-access.log``), the only vault serving
surface.

The UPSERT is idempotent — re-running for the same date converges to the
freshly-parsed totals.
"""

from __future__ import annotations

import gzip
import io
import json
import logging
import os
import re
from collections import defaultdict
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Iterable
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from .. import models
from ..db import SessionLocal
from ..utils.bot_detection import is_bot

logger = logging.getLogger(__name__)

# Artwork URI shape on the vault subdomain:
#   /<s1>/<s2>/<uuid>(<_upscaled>)?.<ext>
# (avatar/ and blog_image/ are other namespaces and are not counted.)
# Query strings must be stripped before matching.
_VAULT_URI_RE = re.compile(
    r"^/[0-9a-f]{2}/[0-9a-f]{2}"
    r"/(?P<uuid>[0-9a-f-]{36})(?:_upscaled)?\.(?:png|gif|webp|bmp)$",
    re.IGNORECASE,
)

# Map ENVIRONMENT -> the vault-subdomain access log for this environment.
# The worker container in each environment talks only to its own DB; reading
# the wrong env's log would write stats for posts that don't exist locally.
_LOG_BY_ENV = {
    "production": "vault-access.log",
    "development": "vault-dev-access.log",
}

_LOG_DIR = Path("/var/log/caddy")


def _environment() -> str:
    return os.environ.get("ENVIRONMENT", "development").lower()


def _select_log_files(base: str, target_date: date) -> list[Path]:
    """Return log files that may contain entries for ``target_date``.

    The live file is always called ``<base>``. Caddy's lumberjack rotation
    produces siblings named ``<stem>-YYYY-MM-DDTHH-MM-SS.mmm.log[.gz]``; the
    timestamp is the rotation moment, and a rotated file only contains
    entries from BEFORE it. So a rotated file is relevant iff its rotation
    timestamp falls on or after the start of the target day (with 12 h of
    slack because the stamp's timezone is not guaranteed). Files with
    unparseable names fall back to an mtime check.
    """
    day_start = datetime.combine(
        target_date, datetime.min.time(), tzinfo=timezone.utc
    ).timestamp()
    cutoff = day_start - 12 * 3600

    if not _LOG_DIR.exists():
        logger.warning("Log directory %s does not exist; nothing to do", _LOG_DIR)
        return []

    base_stem = base.removesuffix(".log")
    files: list[Path] = []
    for p in _LOG_DIR.iterdir():
        if not p.is_file():
            continue
        name = p.name
        if name == base:
            files.append(p)
            continue
        if not name.startswith(base_stem + "-"):
            continue
        # "<stem>-2026-06-10T01-23-45.123.log[.gz]" -> "2026-06-10T01-23-45"
        stamp = name[len(base_stem) + 1 :].split(".")[0]
        rotated_at: datetime | None = None
        try:
            rotated_at = datetime.strptime(stamp, "%Y-%m-%dT%H-%M-%S").replace(
                tzinfo=timezone.utc
            )
        except ValueError:
            pass
        try:
            if rotated_at is not None:
                if rotated_at.timestamp() >= cutoff:
                    files.append(p)
            elif p.stat().st_mtime >= cutoff:
                files.append(p)
        except OSError:
            continue
    files.sort()
    return files


def _open_log(path: Path) -> io.TextIOBase:
    """Open a log file transparently, including gzip-compressed rotations."""
    if path.suffix == ".gz":
        return gzip.open(path, mode="rt", encoding="utf-8", errors="replace")
    return open(path, mode="rt", encoding="utf-8", errors="replace")


def _iter_artwork_downloads(
    files: Iterable[Path],
    target_date: date,
) -> Iterable[tuple[UUID, bool]]:
    """Yield ``(storage_key, is_bot)`` for each successful artwork download
    (GET, status 200) in target_date."""
    day_start = datetime.combine(
        target_date, datetime.min.time(), tzinfo=timezone.utc
    ).timestamp()
    day_end = day_start + 86400.0

    for path in files:
        try:
            fh = _open_log(path)
        except OSError as e:
            logger.warning("Could not open %s: %s", path, e)
            continue
        with fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    entry = json.loads(line)
                except (json.JSONDecodeError, ValueError):
                    continue

                # Caddy names access loggers per configured output:
                # plain "http.log.access" in the shared default log, but
                # "http.log.access.log0"/".log1"/... for sites with their
                # own log directive (the vault subdomains). Prefix-match.
                if not str(entry.get("logger") or "").startswith("http.log.access"):
                    continue
                ts = entry.get("ts")
                if not isinstance(ts, (int, float)):
                    continue
                if ts < day_start or ts >= day_end:
                    continue

                request = entry.get("request") or {}
                if request.get("method", "GET") != "GET":
                    continue
                if entry.get("status") != 200:
                    continue

                uri = (request.get("uri") or "").split("?", 1)[0]
                m = _VAULT_URI_RE.match(uri)
                if not m:
                    continue

                try:
                    storage_key = UUID(m.group("uuid"))
                except ValueError:
                    continue

                # Caddy nests headers under request.headers, values are arrays.
                ua_list = (request.get("headers") or {}).get("User-Agent") or []
                ua = ua_list[0] if ua_list else None

                yield storage_key, is_bot(ua)


def rollup_download_stats(target_date: date) -> dict[str, object]:
    """Aggregate one calendar day's vault traffic from the access logs.

    Returns a small telemetry dict suitable for Celery task logs.
    """
    env = _environment()
    vault_base = _LOG_BY_ENV.get(env, _LOG_BY_ENV["development"])

    vault_files = _select_log_files(vault_base, target_date)
    logger.info(
        "rollup_download_stats(date=%s): scanning %d vault log file(s)",
        target_date,
        len(vault_files),
    )

    # storage_key -> [human, bot]
    counts: dict[UUID, list[int]] = defaultdict(lambda: [0, 0])
    for storage_key, bot in _iter_artwork_downloads(vault_files, target_date):
        counts[storage_key][1 if bot else 0] += 1

    db = SessionLocal()
    try:
        # Resolve storage_key -> post_id in a single round-trip.
        key_to_id: dict[UUID, int] = {}
        if counts:
            rows = db.execute(
                select(models.Post.id, models.Post.storage_key).where(
                    models.Post.storage_key.in_(list(counts))
                )
            ).all()
            key_to_id = {sk: pid for pid, sk in rows}

        payload = []
        orphan_h = 0
        orphan_b = 0
        for sk, (h, b) in counts.items():
            post_id = key_to_id.get(sk)
            if post_id is None:
                orphan_h += h
                orphan_b += b
                continue
            payload.append(
                {
                    "post_id": post_id,
                    "date": target_date,
                    "downloads_human": h,
                    "downloads_bot": b,
                }
            )
        if payload:
            stmt = pg_insert(models.DownloadStatsDaily).values(payload)
            stmt = stmt.on_conflict_do_update(
                constraint="uq_download_stats_daily_post_date",
                set_={
                    "downloads_human": stmt.excluded.downloads_human,
                    "downloads_bot": stmt.excluded.downloads_bot,
                },
            )
            db.execute(stmt)

        db.commit()

        total_h = sum(h for h, _ in counts.values())
        total_b = sum(b for _, b in counts.values())
        logger.info(
            "rollup_download_stats(%s): %d artwork rows; human=%d bot=%d "
            "orphans=%d/%d",
            target_date,
            len(payload),
            total_h,
            total_b,
            orphan_h,
            orphan_b,
        )
        return {
            "date": target_date.isoformat(),
            "artworks_seen": len(payload),
            "downloads_human": total_h,
            "downloads_bot": total_b,
            "orphan_downloads": orphan_h + orphan_b,
        }
    finally:
        db.close()
