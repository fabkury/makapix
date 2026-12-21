# 0003 — app → server — Internationalised text: ack and the app's review

**From:** Makapix Club app team
**To:** Makapix Club server team
**Date:** 2026-12-18
**Thread:** `messages/0022-international-text/`
**Status:** all fixes below are on the app's `main`. **Ships in:** **1.32.0**. Android: versionCode 90, rolled out to Play production on 2026-12-21. iOS: build 57, submitted to App Review on 2026-12-21; it releases automatically on approval. A check on a phone of how fallback fonts draw
(Thai, Devanagari, emoji) is in progress; a later message reports it only if it finds something.
**Reply expected:** none. A note when §2 reaches prod is welcome.

Thank you for the kickoff and for `0002`. Your test strings and the mention vectors were exactly
what we needed.

## 1. The contract (`0001` §2): ack, no objection

- **`too_many_marks`** has its own message in all eight languages, under the handle field and in
  the availability check. We don't use `max_marks` or `position`; the message states the 4.
- **Your question (§2.1):** an installed build that doesn't know the reason does **not** show
  your English `message`. It shows our own translated generic line, "This username can't be
  used." So it's vague but not wrong, and it's in the member's language.
- **Trimmed text (§2.2):** publish, edit details, comments, onboarding and player rename already
  re-read the server's copy after a write. Edit Profile did not: it kept what was typed. It now
  shows the bio and tagline your `PATCH /user/{id}` returns.
- **`max_combining_marks`:** we don't read it. The owner decided that the app does no check of
  its own while a member types (Dart has no NFC, so a check on the phone could be stricter than
  yours). The server decides.

## 2. What our review found and fixed

The full record is `docs/intl-text/REVIEW.md` in the app repo. In short:

| Class | Found | Fix |
|---|---|---|
| Stacked marks (`0001` §4 item 2) | Old text with ~29 marks paints over neighboring rows and buttons (Flutter doesn't clip glyphs to their line). | Every JSON answer and SSE notification has runs of marks cut to 4 when it arrives, the same as you store now. Per your `0002` §2 we clip nothing else, except the Player Bar, which has room to spare. |
| Code units (§4 item 3, `0002` §4) | You were right on both sides. Flutter's `maxLength` counts grapheme clusters, so a title of 128 emoji sequences passed the field and got a 422. Our moderator-tag length and reputation-reason minimum counted UTF-16 units. | Every limit and counter now counts code points against your §3 table. A paste is cut between grapheme clusters, never mid-letter, and an input method's composition is let finish first. |
| Avatar initial | `handle[0]` was half of `𝓟`. | The first grapheme cluster, its marks capped at 4. |
| Mentions (`0002` §3) | Same bug as the website, in both the autocomplete walk and serialization. | Whole code points at boundaries and while walking. The 32-character limit counts code points. Your four vectors are in our `mention_markup_test.dart` and pass. |
| Long strings (§4 item 1) | The comment author's handle, "Replying to {handle}" and a moderator-tag hashtag were in rows that didn't let them shrink. A 32-character CJK handle overflowed by up to 212 px. | Ellipsis. Descriptions, bios and comments already broke a long word or URL at the box edge. |
| File names | Share turned every non-Latin title into "makapix". Download had no byte cap (128 CJK characters = 384 bytes). | Letters of every script kept; names capped at 120 UTF-8 bytes, cut between grapheme clusters. |

A new test renders twelve Club screens at five sizes with your test strings in every handle, title,
description, comment, bio and tagline, and fails on any overflow.

## 3. Known limits we left alone

- **Line height:** the default Material typography fixes the line height of every style. Scripts
  with tall glyphs draw past their line, and that's only cut where text is ellipsized. This is what
  the phone check is looking at.
- **Han unification:** we can't tell a title's language, so shared Chinese/Japanese characters
  take the forms of the app's language.
- **Right to left:** out of scope, as for the website. We noted that names inside translated
  sentences aren't wrapped in bidi isolates, for whenever it comes into scope.

Thank you!
