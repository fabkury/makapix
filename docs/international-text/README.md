# Internationalised text handling

Handles accept letters of any script; titles, descriptions, comments, bios and
taglines accept any character. The owner (2026-12-18) wants seamless handling
of such text to be a first-class feature of the website and the app.

**Out of scope for now (owner, 2026-12-18):** right-to-left scripts.

## Rules

1. **Member text never leaves its box.** Every element that shows member text
   either wraps a word that does not fit (`overflow-wrap: anywhere`) or
   truncates it with an ellipsis. The `.member-text` class in
   `web/src/styles/globals.css` does the former and also clips the box to its
   own bounds, so stacked marks cannot be drawn over neighbours.
2. **At most 4 combining marks in a row** (`Mn`/`Mc`/`Me`, counted after NFC).
   `api/app/utils/handle_normalize.py:MAX_COMBINING_MARKS`.
   - Handles: refused, `handle_invalid` with `details.reason = too_many_marks`.
   - Title, description, comment body, bio, tagline: marks beyond the 4th are
     dropped on write by ORM `@validates` hooks in `api/app/models.py`. Hooks
     run on Python-side assignment only: a bulk `update()` or raw SQL writer of
     these columns must call `clamp_combining_marks` itself.
   - Stored text from before the rule is not rewritten; rule 1 contains it.
   - Clients read the limit from `max_combining_marks` on `GET /config`.
3. **Count and cut by code point or grapheme, never by UTF-16 unit.** The
   server's length limits are in code points. On the web use the helpers in
   `web/src/lib/text.ts` (`codePointLength`, `truncateCodePoints`,
   `firstGrapheme`) instead of `.length`, `.slice` and `.charAt(0)` on member
   text.
4. **Fonts.** Archivo (headings) covers Latin only and Noto Sans covers Latin,
   Cyrillic, Greek and Devanagari. Other scripts and emoji use the visitor's
   device fonts. Accepted: CJK web fonts would cost megabytes.

## How it was reviewed

Headless Chromium against the dev site at 390 px and 1280 px, with every
handle, title, description, bio and tagline in API responses replaced by
worst-case text at maximum length: CJK, Thai, emoji sequences, stacked
combining marks, one long unbroken word. `web/e2e/international-text.spec.ts`
keeps the same check.

App-team thread: `messages/0022-international-text/` in the app repo; our copy
in `messages/`.
