"""Shared hashtag normalization.

Single implementation for every path that writes posts.hashtags /
posts.mod_hashtags (create, upload, edit, mod-hashtags endpoint, import job).
See docs/mod-hashtags/DECISIONS.md D12 and docs/hashtag-input/README.md.
"""

import re
from typing import Iterable

# Anything that can stand between two hashtags: whitespace, "#" and commas,
# including the full-width forms East Asian keyboards type ("＃", "，", "、").
# A hashtag therefore never contains any of these characters.
_SEPARATORS = re.compile(r"[\s#＃,，、]+")


def normalize_hashtags(tags: Iterable[str], cap: int | None) -> list[str]:
    """Normalize raw hashtag strings into the stored list.

    Each input string may itself hold several hashtags, typed any way a
    person might: "#pokemon, #pikachu", "pokemon pikachu", "#pokemon#pikachu"
    all give ["pokemon", "pikachu"].

    Pipeline: split on separators → lowercase → drop empties →
    order-preserving dedupe → truncate to ``cap`` (``None`` = no truncation).
    """
    normalized: list[str] = []
    for raw in tags:
        for tag in _SEPARATORS.split(raw):
            tag = tag.lower()
            if tag and tag not in normalized:
                normalized.append(tag)
    if cap is not None:
        normalized = normalized[:cap]
    return normalized


def normalize_hashtag_lookup(tag: str) -> str:
    """Normalize ONE hashtag named in a lookup (URL, filter, player channel).

    Separators are removed rather than split on, so "#Pokemon" finds
    "pokemon" and a link saved before multi-word hashtags were joined
    ("video game") still finds "videogame". May return "".
    """
    return _SEPARATORS.sub("", tag).lower()
