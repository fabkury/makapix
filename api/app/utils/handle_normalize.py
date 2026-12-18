"""Handle normalization, validation, and confusable-skeleton helpers.

Pure functions only (no DB / model imports) so they can be reused from the ORM
layer (`models.User` `@validates`), the routers, and Alembic migrations without
circular imports.

Policy (see docs/http-api/authentication.md "Handle Rules"):
  - Stored handle is NFC-normalized and stripped; display casing is preserved.
  - Allowed characters: Unicode letters (any script), decimal digits, combining
    marks (at most 4 in a row), plus hyphen-minus ``-`` and low line ``_``. Must contain >=1 letter or
    digit and may not start/end with ``-``/``_``. 3-32 code points.
  - Uniqueness is by a *skeleton*: casefold(NFKC(handle)) with non-ASCII
    confusables folded to their ASCII look-alike, so visually identical handles
    across scripts (e.g. Latin "paypal" vs Cyrillic "pаypаl") collide. We fold
    only NON-ASCII -> ASCII, never ASCII<->ASCII (0/o, 1/l), to avoid false
    collisions between legitimate distinct ASCII handles. This is a pragmatic
    subset of Unicode TR39; `_CONFUSABLE_FOLD` is the single place to extend it
    toward the full table later.
"""

from __future__ import annotations

import logging
import unicodedata
from typing import TYPE_CHECKING, Any, NamedTuple

if TYPE_CHECKING:
    from ..errors import AppError

logger = logging.getLogger(__name__)

HANDLE_MIN_LENGTH = 3
HANDLE_MAX_LENGTH = 32

# Longest run of consecutive combining marks (Mn/Mc/Me) allowed in a handle,
# and kept in any other member text (see `clamp_combining_marks`). Unbounded
# runs ("Zalgo" text) are drawn over whatever sits above and below the line.
# Four covers ordinary use in every script we know of. Advertised to clients as
# `max_combining_marks` on GET /config (docs/international-text/).
MAX_COMBINING_MARKS = 4

# Non-ASCII characters that look like an ASCII letter, mapped to that letter.
# Keys are lowercase (the skeleton is casefolded first). High-confidence
# homoglyphs only — Cyrillic and Greek letters that are near-indistinguishable
# from a Latin letter in common fonts. NFKC already folds full-width/compat
# forms, so those are not listed here.
_CONFUSABLE_FOLD = {
    # --- Cyrillic -> Latin ---
    "а": "a",  # U+0430
    "б": "b",  # approx (uppercase Б/В)
    "в": "b",  # U+0432
    "г": "r",  # U+0433 (lowercase looks like r)
    "е": "e",  # U+0435
    "ё": "e",  # U+0451
    "з": "3",  # rarely; keep out of ASCII fold -> skip by not mapping to letter
    "и": "u",  # approx
    "к": "k",  # U+043A
    "м": "m",  # U+043C
    "н": "h",  # U+043D
    "о": "o",  # U+043E
    "п": "n",  # approx
    "р": "p",  # U+0440
    "с": "c",  # U+0441
    "т": "t",  # U+0442
    "у": "y",  # U+0443
    "х": "x",  # U+0445
    "ѕ": "s",  # U+0455
    "і": "i",  # U+0456
    "ї": "i",  # U+0457
    "ј": "j",  # U+0458
    "ԁ": "d",  # U+0501
    "һ": "h",  # U+04BB
    # --- Greek -> Latin (clear look-alikes only) ---
    "ο": "o",  # U+03BF
    "α": "a",  # U+03B1
    "ρ": "p",  # U+03C1
    "ε": "e",  # U+03B5
    "ν": "v",  # U+03BD
    "κ": "k",  # U+03BA
    "ι": "i",  # U+03B9
    "τ": "t",  # U+03C4
    "υ": "u",  # U+03C5
    "χ": "x",  # U+03C7
    "ѡ": "w",
}
# Drop the deliberately-ambiguous "з" mapping (we only fold to ASCII letters).
_CONFUSABLE_FOLD.pop("з", None)


def normalize_handle(handle: str) -> str:
    """Canonical *stored* form: NFC-normalized and outer-stripped.

    Casing is preserved for display; only Unicode composition + surrounding
    whitespace are normalized.
    """
    return unicodedata.normalize("NFC", handle).strip()


def is_combining_mark(ch: str) -> bool:
    """True for a combining mark: general category Mn, Mc or Me."""
    return unicodedata.category(ch) in ("Mn", "Mc", "Me")


def clamp_combining_marks_counted(
    text: str, limit: int = MAX_COMBINING_MARKS
) -> tuple[str, int]:
    """Drop the combining marks beyond the ``limit``-th of each consecutive run.

    Returns the text and how many marks were dropped. The text is
    NFC-normalized first only to count: if nothing has to be dropped, ``text``
    is returned untouched.
    """
    if not text or text.isascii():
        return text, 0
    out: list[str] = []
    run = 0
    dropped = 0
    for ch in unicodedata.normalize("NFC", text):
        if is_combining_mark(ch):
            run += 1
            if run > limit:
                dropped += 1
                continue
        else:
            run = 0
        out.append(ch)
    return ("".join(out), dropped) if dropped else (text, 0)


def clamp_combining_marks(text: str, limit: int = MAX_COMBINING_MARKS) -> str:
    """Drop the combining marks beyond the ``limit``-th of each consecutive run.

    Applied to free member text (titles, descriptions, comments, bios, taglines)
    when it is stored; see :func:`clamp_combining_marks_counted`.
    """
    return clamp_combining_marks_counted(text, limit)[0]


def is_allowed_handle_char(ch: str) -> bool:
    """True for letters (any script), decimal digits, combining marks, ``-``/``_``."""
    if ch in ("-", "_"):
        return True
    category = unicodedata.category(ch)
    return category[0] == "L" or category == "Nd" or category in ("Mn", "Mc")


class HandleProblem(NamedTuple):
    """Why a handle failed validation.

    ``reason`` is a stable code (empty|too_short|too_long|bad_edge|bad_char|
    no_alnum); ``details`` is the `handle_invalid` error payload (reason, the
    length limits, and ``position``/``char`` for bad_char).
    """

    reason: str
    message: str
    details: dict[str, Any]


def check_handle(
    handle: str | None,
    min_length: int = HANDLE_MIN_LENGTH,
    max_length: int = HANDLE_MAX_LENGTH,
) -> HandleProblem | None:
    """Validate a handle. Returns ``None`` when valid, else a :class:`HandleProblem`."""

    def problem(reason: str, message: str, **extra: Any) -> HandleProblem:
        details = {
            "reason": reason,
            "min_length": min_length,
            "max_length": max_length,
            **extra,
        }
        return HandleProblem(reason, message, details)

    if handle is None:
        return problem("empty", "Handle cannot be empty")

    h = normalize_handle(handle)
    if not h:
        return problem("empty", "Handle cannot be empty or whitespace-only")

    length = len(h)
    if length < min_length:
        return problem(
            "too_short",
            f"Handle must be at least {min_length} character"
            f"{'s' if min_length != 1 else ''}",
        )
    if length > max_length:
        return problem("too_long", f"Handle must be at most {max_length} characters")

    if h[0] in "-_" or h[-1] in "-_":
        return problem(
            "bad_edge", "Handle cannot start or end with a hyphen or underscore"
        )

    has_alnum = False
    mark_run = 0
    for i, ch in enumerate(h):
        mark_run = mark_run + 1 if is_combining_mark(ch) else 0
        if mark_run > MAX_COMBINING_MARKS:
            # So the owner can see whether real members hit the cap
            # (docs/international-text/). No handle text: it may be personal.
            logger.info("combining_marks_refused field=handle position=%d", i + 1)
            return problem(
                "too_many_marks",
                f"Handle has more than {MAX_COMBINING_MARKS} combining marks in a row",
                position=i + 1,
                max_marks=MAX_COMBINING_MARKS,
            )
        if not is_allowed_handle_char(ch):
            return problem(
                "bad_char",
                f"Handle has an unsupported character at position {i + 1}: "
                f"'{ch}' (U+{ord(ch):04X}). Use letters, digits, hyphen, or underscore.",
                position=i + 1,
                char=ch,
            )
        if ch.isalpha() or unicodedata.category(ch) == "Nd":
            has_alnum = True

    if not has_alnum:
        return problem("no_alnum", "Handle must contain at least one letter or digit")

    return None


def validate_handle(
    handle: str | None,
    min_length: int = HANDLE_MIN_LENGTH,
    max_length: int = HANDLE_MAX_LENGTH,
) -> tuple[bool, str | None]:
    """Validate a handle. Returns ``(True, None)`` or ``(False, error_message)``."""
    found = check_handle(handle, min_length, max_length)
    return (True, None) if found is None else (False, found.message)


def handle_invalid_error(
    handle: str | None,
    min_length: int = HANDLE_MIN_LENGTH,
    max_length: int = HANDLE_MAX_LENGTH,
) -> AppError | None:
    """The ``handle_invalid`` AppError to raise for ``handle``, or ``None`` if valid.

    Message is ``"Invalid handle: <reason text>"`` (what the routers always sent).
    """
    found = check_handle(handle, min_length, max_length)
    if found is None:
        return None
    # Imported lazily: this module stays importable from models/migrations.
    from fastapi import status

    from ..errors import AppError, ErrorCode

    return AppError(
        ErrorCode.handle_invalid,
        f"Invalid handle: {found.message}",
        status.HTTP_400_BAD_REQUEST,
        details=found.details,
    )


def compute_handle_skeleton(handle: str) -> str:
    """Confusable-folded, case-insensitive uniqueness key for a handle.

    casefold(NFKC(handle)) with non-ASCII confusables folded to ASCII. Two
    handles that look the same (even across scripts) produce the same skeleton.
    """
    s = unicodedata.normalize("NFKC", handle).strip().casefold()
    return "".join(_CONFUSABLE_FOLD.get(ch, ch) for ch in s)
