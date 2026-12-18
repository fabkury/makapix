"""Handle validation, confusable skeleton, and uniqueness (inclusive guardrails)."""

from __future__ import annotations

import unicodedata
import uuid

import pytest
from sqlalchemy.exc import IntegrityError

from app.models import User
from app.sqids_config import encode_user_id
from app.utils.handle_normalize import compute_handle_skeleton, validate_handle
from app.utils.handles import is_handle_taken


def _mk_user(db, handle: str) -> User:
    u = User(handle=handle, email=f"{uuid.uuid4().hex[:8]}@example.com", roles=["user"])
    db.add(u)
    db.commit()
    db.refresh(u)
    u.public_sqid = encode_user_id(u.id)
    db.commit()
    db.refresh(u)
    return u


@pytest.mark.parametrize(
    "handle",
    [
        "alice",
        "Bob-99",
        "user_name",
        "三毛猫",  # 三毛猫 (CJK)
        "Ångström",  # Ångström
        "naïve",  # naïve
        "Влад",  # Влад (Cyrillic)
        "3dartist",
    ],
)
def test_validate_accepts(handle):
    ok, err = validate_handle(handle)
    assert ok, f"{handle!r} should be valid, got: {err}"


@pytest.mark.parametrize(
    "handle,why",
    [
        ("ab", "too short"),
        ("a" * 33, "too long"),
        ("-alice", "leading hyphen"),
        ("alice_", "trailing underscore"),
        ("hi there", "internal space"),
        ("party\U0001f389", "emoji"),
        ("a•b", "symbol (bullet)"),
        ("___", "no letter/digit + edge underscore"),
        ("   ", "whitespace only"),
        ("", "empty"),
    ],
)
def test_validate_rejects(handle, why):
    ok, _ = validate_handle(handle)
    assert not ok, f"{handle!r} should be rejected ({why})"


def test_skeleton_nfc_composed_equals_decomposed():
    decomposed = "cafe\u0301"  # e + combining acute U+0301
    composed = unicodedata.normalize("NFC", decomposed)  # single code point U+00E9
    assert composed != decomposed  # genuinely different code-point sequences
    assert compute_handle_skeleton(composed) == compute_handle_skeleton(decomposed)


def test_skeleton_case_insensitive():
    assert (
        compute_handle_skeleton("Alice") == compute_handle_skeleton("alice") == "alice"
    )


def test_skeleton_cross_script_confusable():
    # Latin "paypal" vs Cyrillic-а look-alikes -> same skeleton.
    cyrillic = "pаypаl"  # а = U+0430
    assert compute_handle_skeleton("paypal") == compute_handle_skeleton(cyrillic)


def test_skeleton_does_not_fold_ascii_lookalikes():
    # Legitimate distinct ASCII handles must NOT collide.
    assert compute_handle_skeleton("user0") != compute_handle_skeleton("usero")
    assert compute_handle_skeleton("co1") != compute_handle_skeleton("col")


def test_validates_hook_sets_normalized(db):
    u = _mk_user(db, "Alice")
    assert u.handle == "Alice"  # display casing preserved
    assert u.handle_normalized == "alice"


def test_is_handle_taken_is_confusable_aware(db):
    _mk_user(db, "paypal")
    assert is_handle_taken(db, "pаypаl")  # Cyrillic look-alike
    assert is_handle_taken(db, "PayPal")  # case-insensitive
    assert not is_handle_taken(db, "paypal2")


def test_db_unique_blocks_confusable_duplicate(db):
    _mk_user(db, "monster")
    dup = User(
        handle="mоnster",  # Cyrillic о = U+043E
        email=f"{uuid.uuid4().hex[:8]}@example.com",
        roles=["user"],
    )
    db.add(dup)
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()


# --- Combining-mark cap (docs/international-text/) ---------------------------


def test_handle_allows_four_marks_in_a_row():
    assert validate_handle("Pix" + "\u0300\u0301\u0302\u0303")[0]
    # Ordinary text in scripts that stack marks stays valid.
    for handle in ("ที่ยิ่งใหญ่", "नमस्ते", "Việt"):
        assert validate_handle(handle)[0], handle


def test_handle_rejects_five_marks_in_a_row():
    from app.utils.handle_normalize import check_handle

    found = check_handle("Pix" + "\u0300\u0301\u0302\u0303\u0304")
    assert found is not None
    assert found.reason == "too_many_marks"
    assert found.details["position"] == 8
    assert found.details["max_marks"] == 4


def test_clamp_combining_marks():
    from app.utils.handle_normalize import clamp_combining_marks

    zalgo = "Z" + "\u0300" * 20 + "a" + "\u0301" * 3 + " ok"
    assert clamp_combining_marks(zalgo) == "Z" + "\u0300" * 4 + "\u00e1\u0301\u0301 ok"
    # Nothing to drop: returned untouched (not even NFC-normalized).
    decomposed = "e\u0301 plain 👩‍👩‍👧‍👦 1️⃣ ❤️‍🔥"
    assert clamp_combining_marks(decomposed) is decomposed
    assert clamp_combining_marks("") == ""


def test_member_text_is_clamped_on_assignment(db):
    from app.models import Comment, Post

    marks = "\u0300" * 12
    user = _mk_user(db, f"clamp{uuid.uuid4().hex[:6]}")
    user.bio = "B" + marks
    user.tagline = "T" + marks
    assert user.bio == "B" + "\u0300" * 4
    assert user.tagline == "T" + "\u0300" * 4
    assert user.bio is not None and Post(title="P" + marks).title == "P" + "\u0300" * 4
    assert Post(description="D" + marks).description == "D" + "\u0300" * 4
    assert Post(description=None).description is None
    assert Comment(body="C" + marks).body == "C" + "\u0300" * 4


def test_config_advertises_combining_mark_cap(client):
    assert client.get("/v1/config").json()["max_combining_marks"] == 4


def test_trim_and_refusal_are_logged_without_the_text(caplog):
    import logging

    from app.models import Post
    from app.utils.handle_normalize import check_handle

    secret = "Secret" + "\u0300" * 7
    with caplog.at_level(logging.INFO):
        Post(title=secret)
        check_handle("Pix" + "\u0300" * 5)
        Post(title="plain é title")  # nothing trimmed: nothing logged
    lines = [r.getMessage() for r in caplog.records]
    trimmed = [m for m in lines if m.startswith("combining_marks_trimmed")]
    assert len(trimmed) == 1
    assert "table=posts field=title dropped=3" in trimmed[0]
    assert any(m.startswith("combining_marks_refused field=handle") for m in lines)
    assert not any("Secret" in m or "Pix" in m for m in lines)
