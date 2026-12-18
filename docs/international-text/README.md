# Internationalised text handling

Handles accept letters of any script; titles, descriptions, comments, bios and
taglines accept any character. The owner (2026-12-18) wants seamless handling
of such text to be a first-class feature of the website and the app.

**Out of scope for now (owner, 2026-12-18):** right-to-left scripts.

## Rules

1. **Member text never leaves its box.** `body { overflow-wrap: break-word }`
   in `web/src/styles/globals.css` breaks any word longer than its box. Not
   `anywhere`: that one also lowers min-content widths, which re-flowed the
   About tabs and the makers guide. `break-word` does not help a flex or grid
   item whose `min-width` is `auto`: give such an item `min-width: 0`, and
   truncate single-line text with an ellipsis (search user cards do).
2. **At most 4 combining marks in a row** (`Mn`/`Mc`/`Me`, counted after NFC).
   `api/app/utils/handle_normalize.py:MAX_COMBINING_MARKS`.
   - Handles: refused, `handle_invalid` with `details.reason = too_many_marks`.
   - Title, description, comment body, bio, tagline: marks beyond the 4th are
     dropped on write by ORM `@validates` hooks in `api/app/models.py`. Hooks
     run on Python-side assignment only: a bulk `update()` or raw SQL writer of
     these columns must call `clamp_combining_marks` itself.
   - Stored text from before the rule is not rewritten. None existed in the
     2026-12-16 prod snapshot; re-check prod before release
     (`unicodedata.category` in `Mn`/`Mc`/`Me`, runs > 4).
   - With 4 marks, a mark reaches about one line above or below its letter:
     it can touch the neighbouring line of the same text, never the controls
     around it. Member-text boxes are deliberately NOT clipped: clipping would
     cut legitimate Thai and Vietnamese marks under tight heading line heights.
   - Clients read the limit from `max_combining_marks` on `GET /config`.
   - **The limit stays 4 (owner, 2026-12-18)**, raised only if real members hit
     it. To see whether they do, each trim and each refused handle is logged
     at INFO, with ids and counts but never the text:
     `docker logs makapix-prod-api 2>&1 | grep combining_marks_`
     (`combining_marks_trimmed table=… field=… dropped=N id=…`,
     `combining_marks_refused field=handle position=N`). `id` is None when the
     row is new. Raising the limit later is safe; lowering it is not
     (existing handles would break the rule).
3. **Count and cut by code point or grapheme, never by UTF-16 unit.** The
   server's length limits are in code points. On the web use the helpers in
   `web/src/lib/text.ts` (`codePointLength`, `truncateCodePoints`,
   `ellipsize`, `initialOf`) instead of `.length`, `.slice` and `.charAt(0)` on
   member text. The HTML `maxlength` attribute counts UTF-16 units too: clamp in
   `onChange` with `truncateCodePoints` instead (`MentionTextarea`'s
   `maxLength` prop already does). Scanners that walk text by index must read
   whole code points (`codePointBefore` / `codePointFrom`): a handle may hold
   letters outside the BMP, such as `𝓟`.
4. **Fonts.** Archivo (headings) covers Latin only and Noto Sans covers Latin,
   Cyrillic, Greek and Devanagari. Other scripts and emoji use the visitor's
   device fonts. Accepted: CJK web fonts would cost megabytes.

## How it was reviewed

Headless Chromium against the dev site at 390 px and 1280 px, with every
handle, title, description, bio and tagline in API responses replaced by
worst-case text at maximum length: CJK, Thai, emoji sequences, stacked
combining marks, one long unbroken word. Unit specs: `web/e2e/text.spec.ts`
and the "handles outside the BMP" rows of `web/e2e/mention-markup.spec.ts`.

App-team thread: `messages/0022-international-text/` in the app repo; our copy
in `messages/`.
