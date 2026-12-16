"""The front page: one recommended artwork at a time, and the art around it.

The hero changes every two hours. It comes from Recommended, is at least
32 x 32 and has at least 4 frames (owner's rules, docs/site-revamp/). Within
that pool every artwork gets its turn before any repeats, and the same artist
never comes up twice in a row.

The welcome page takes its colors from the hero, so the server reads a ground,
an ink and a few accents from the file. That is bounded work: a handful of
frames of one moderator-chosen artwork, then cached. Nothing is stored.
"""

from __future__ import annotations

import hashlib
import logging
from collections import Counter
from datetime import datetime, timedelta, timezone

from PIL import Image
from sqlalchemy.orm import Session, joinedload

from .. import models, schemas
from ..cache import cache_get, cache_set
from ..utils.monitored_hashtags import filter_posts_by_monitored_hashtags
from ..vault import get_artwork_file_path
from .post_stats import annotate_posts_with_counts

logger = logging.getLogger(__name__)

SLOT_SECONDS = 2 * 60 * 60
MIN_SIDE = 32
MIN_FRAMES = 4
STRIP_LENGTH = 28
# How many works of each canvas size hang on the welcome page's wall, where
# every artwork is shown at the same pixel scale
WALL = {128: 2, 64: 4, 32: 3, 16: 7}
CACHE_TTL = 600
COLORS_TTL = 7 * 24 * 60 * 60
# Frames read to find an artwork's colors, whatever its length
COLOR_FRAMES = 8

Color = tuple[int, int, int]


def take_turns(posts: list, seed: object) -> list:
    """A fixed shuffle of `posts` for `seed`, with no artist twice in a row
    while another one is left."""

    def rank(post) -> str:
        return hashlib.sha256(f"{seed}:{post.id}".encode()).hexdigest()

    left = sorted(posts, key=rank)
    out: list = []
    while left:
        last = out[-1].owner_id if out else None
        i = next((i for i, p in enumerate(left) if p.owner_id != last), 0)
        out.append(left.pop(i))
    return out


def is_hero_material(post) -> bool:
    return (
        min(post.width, post.height) >= MIN_SIDE
        and (post.frame_count or 1) >= MIN_FRAMES
    )


def _luminance(c: Color) -> float:
    def linear(v: int) -> float:
        x = v / 255
        return x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4

    return 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2])


def contrast(a: Color, b: Color) -> float:
    hi, lo = sorted((_luminance(a), _luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def _hex(c: Color) -> str:
    return "#%02x%02x%02x" % c


def _top(counts: Counter) -> list[tuple[Color, float]]:
    """Colors merged to 32 levels a channel, most used first, with their share."""
    merged: dict[tuple, list] = {}
    for (r, g, b), n in counts.items():
        m = merged.setdefault((r >> 3, g >> 3, b >> 3), [0, 0, 0, 0])
        m[0] += n
        m[1] += r * n
        m[2] += g * n
        m[3] += b * n
    total = sum(m[0] for m in merged.values()) or 1
    ranked = sorted(merged.values(), key=lambda m: -m[0])
    return [((m[1] // m[0], m[2] // m[0], m[3] // m[0]), m[0] / total) for m in ranked]


def colors_of(image: Image.Image) -> schemas.ArtColors:
    """Ground, ink and accents for a page built around `image`."""
    everywhere: Counter = Counter()
    sides: Counter = Counter()
    previous: list[Color] | None = None
    flicker = 0.0
    pairs = 0
    for n in range(min(getattr(image, "n_frames", 1), COLOR_FRAMES)):
        image.seek(n)
        frame = Image.new("RGB", image.size)
        rgba = image.convert("RGBA")
        frame.paste(rgba, mask=rgba.getchannel("A"))
        w, h = frame.size
        everywhere.update(frame.getdata())
        column = list(frame.crop((0, 0, 1, h)).getdata())
        column += list(frame.crop((w - 1, 0, w, h)).getdata())
        sides.update(column)
        if previous is not None:
            moved = sum(
                abs(a - b) for p, q in zip(column, previous) for a, b in zip(p, q)
            )
            flicker += moved / (3 * len(column))
            pairs += 1
        previous = column

    def spread(c: Color) -> int:
        return max(c) - min(c)

    ground = _top(sides)[0][0]
    palette = _top(everywhere)
    inks = [(c, s) for c, s in palette if s > 0.004 and contrast(c, ground) >= 7]
    if inks:
        ink = max(inks, key=lambda e: spread(e[0]) + min(90, e[1] * 900))[0]
    else:
        ink = max(((255, 255, 255), (10, 10, 14)), key=lambda c: contrast(c, ground))

    accents: list[Color] = []
    vivid = sorted(
        ((c, s) for c, s in palette if s > 0.003 and contrast(c, ground) >= 1.6),
        key=lambda e: -(spread(e[0]) + min(60, e[1] * 500)),
    )
    for c, _ in vivid:
        if len(accents) == 4:
            break
        if all(sum((x - y) ** 2 for x, y in zip(c, a)) > 3600 for a in accents):
            accents.append(c)
    return schemas.ArtColors(
        ground=_hex(ground),
        ink=_hex(ink),
        accents=[_hex(c) for c in accents] or [_hex(ink)],
        steady_sides=(flicker / pairs if pairs else 0) <= 6,
    )


def _colors(post: models.Post) -> schemas.ArtColors:
    key = f"art-colors:{post.storage_key}"
    cached = cache_get(key)
    if cached:
        return schemas.ArtColors(**cached)
    native = next((f for f in post.files if f.is_native), None)
    try:
        path = get_artwork_file_path(
            post.storage_key, f".{native.format}", post.storage_shard
        )
        with Image.open(path) as image:
            colors = colors_of(image)
    except Exception:
        # A missing or unreadable file must not take the welcome page down
        logger.warning("No colors for post %s", post.id, exc_info=True)
        return schemas.ArtColors(
            ground="#000000", ink="#ffffff", accents=["#00d4ff"], steady_sides=False
        )
    cache_set(key, colors.model_dump(), ttl=COLORS_TTL)
    return colors


def _recommended(db: Session) -> list[models.Post]:
    posts = (
        db.query(models.Post)
        .options(joinedload(models.Post.owner))
        .filter(
            models.Post.promoted == True,  # noqa: E712
            models.Post.visible == True,  # noqa: E712
            models.Post.hidden_by_mod == False,  # noqa: E712
            models.Post.hidden_by_user == False,  # noqa: E712
            models.Post.non_conformant == False,  # noqa: E712
            models.Post.public_visibility == True,  # noqa: E712
            models.Post.deleted_by_user == False,  # noqa: E712
        )
        .order_by(models.Post.promoted_order_key().desc(), models.Post.id.desc())
        .all()
    )
    # Public page: what a visitor may not see is not on it
    return filter_posts_by_monitored_hashtags(posts, None)


def _heroes(posts: list[models.Post], slot: int) -> list[models.Post]:
    """The hero of this slot, then one by another artist for the artist guide."""
    pool = {p.id: p for p in posts if is_hero_material(p)}
    if not pool:
        return []
    # Keep the pick for its whole slot: a promotion in the meantime changes the
    # pool, and with it whose turn it would be.
    key = f"front-page:heroes:{slot}"
    picked = cache_get(key)
    if picked and all(i in pool for i in picked):
        return [pool[i] for i in picked]
    cycle, turn = divmod(slot, len(pool))
    order = take_turns(list(pool.values()), cycle)
    hero = order[turn]
    rest = order[turn + 1 :] + order[:turn]
    heroes = [hero] + [p for p in rest if p.owner_id != hero.owner_id][:1]
    cache_set(key, [p.id for p in heroes], ttl=SLOT_SECONDS)
    return heroes


def _wall(posts: list[models.Post], slot: int) -> list[models.Post]:
    wall: list[models.Post] = []
    for side, count in WALL.items():
        same = [p for p in posts if p.width == side and p.height == side]
        wall += take_turns(same, f"wall:{slot}")[:count]
    return wall


def get_front_page(db: Session, now: datetime | None = None) -> schemas.FrontPage:
    now = now or datetime.now(timezone.utc)
    slot = int(now.timestamp()) // SLOT_SECONDS
    key = f"front-page:{slot}"
    cached = cache_get(key)
    if cached:
        return schemas.FrontPage(**cached)

    posts = _recommended(db)
    heroes = _heroes(posts, slot)
    strip = take_turns(
        [p for p in posts if min(p.width, p.height) >= MIN_SIDE][:150], f"strip:{slot}"
    )[:STRIP_LENGTH]
    wall = _wall(posts, slot)
    shown = {p.id: p for p in (*heroes, *strip, *wall)}
    annotate_posts_with_counts(db, list(shown.values()), None)

    page = schemas.FrontPage(
        heroes=[
            schemas.FrontPageHero(
                post=schemas.Post.model_validate(p), colors=_colors(p)
            )
            for p in heroes
        ],
        changes_at=datetime.fromtimestamp((slot + 1) * SLOT_SECONDS, timezone.utc),
        strip=[schemas.Post.model_validate(p) for p in strip],
        wall=[schemas.Post.model_validate(p) for p in wall],
        recommended_plays=sum(p.impression_count or 0 for p in posts),
    )
    left = page.changes_at - now
    cache_set(
        key,
        page.model_dump(),
        ttl=max(1, min(CACHE_TTL, int(left / timedelta(seconds=1)))),
    )
    return page
