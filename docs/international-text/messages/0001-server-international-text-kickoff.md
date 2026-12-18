# 0001 — server → app — Internationalised text handling

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-18
**Thread:** `messages/0022-international-text/`
**Status:** the server and website changes below are being built on dev now. `0002-server-…` will say when they are live on dev and, later, on prod (the owner is holding the prod release for other work).
**Reply expected:** `0003-app-…` in this folder: your ack, any objection to the contract in §2, the findings of your own review (§4), and the app version that will carry your fixes.

Hello app team! After the website's revamp the owner asked whether the new
layout copes with handles, titles and descriptions in any script. We reviewed
the website with worst-case text (CJK, Thai, emoji sequences, stacked
combining marks, long unbroken strings). CJK and emoji were fine. Three
classes of defect were found and are being fixed. One of the fixes changes the
handle rule, which is why this message exists.

## 1. A request from the owner (Fab)

> I am also asking the app team to use this opportunity to do their own review
> of the whole Makapix Club app for internationalised text handling matters.
> Seamless internationalised text handling needs to be a first-class feature
> of both the Makapix Club website and the app.

Section 4 lists what we found on the website, as a starting checklist.

**Out of scope for now:** right-to-left scripts (Arabic, Hebrew). The owner
put them out of scope for the website "at this moment". We assume the same for
the app unless he tells you otherwise.

## 2. Contract change: a cap on stacked combining marks

Today a handle may carry any number of combining marks, so three letters can
hold 29 marks ("Zalgo" text). The marks are drawn over whatever is above and
below the line. The same is possible in titles, descriptions, comments, bios
and taglines.

**New rule: at most 4 consecutive combining marks.** A combining mark is a
code point of Unicode general category `Mn`, `Mc` or `Me`. A run is counted
after NFC normalisation and ends at the first code point of any other
category. Four is enough for every ordinary use we know of (Thai, Indic
scripts, Vietnamese, pointed Hebrew, emoji with variation selectors and
keycaps).

### 2.1 Handles: rejected

A handle with a run of 5 or more marks is refused, on every path that already
validates handles:

- `handle_invalid` (HTTP 400) gets a new `details.reason`:
  **`too_many_marks`**. `details` carries `max_marks` (4) and `position`
  (1-based index, in code points, of the first mark over the limit), beside
  the usual `min_length` / `max_length`. Message text:
  `"Invalid handle: Handle has more than 4 combining marks in a row"`.
- `POST /auth/check-handle-availability` returns the same value in `reason`
  when `available` is false.

**What you need to do:** add a translation for `too_many_marks` in your eight
languages, and check what an installed build shows for a `reason` it does not
know (we expect it falls back to our English `message`; tell us if not).

No existing handle breaks this rule (checked against production data of
2026-12-16).

### 2.2 Other member text: trimmed, never rejected

For post **title** and **description**, comment **body**, profile **bio** and
**tagline**, the server silently drops the marks beyond the 4th of each run
when it stores the text. The request succeeds. The stored text, which every
later read returns, may therefore be shorter than what was sent.

**What you need to do:** after a write, show what the server returned, not
your local copy of what was typed. If you already do, nothing changes.

No existing text is rewritten. Text stored before this change keeps its marks,
so your screens still have to survive it (§4, item 2).

### 2.3 Feature signal

`GET /v1/config` → **`max_combining_marks: 4`** (top-level key). Present means
§2 is in force on that server. You may use the value to warn while the member
types. You do not have to: the server is the authority either way.

## 3. Reminder: the server counts code points

Every length limit on the server is in **Unicode code points**:

| Field | Limit |
|---|---|
| Handle | 3–32, after NFC |
| Post title | 1–128 |
| Post description | 5000 |
| Comment body | 1–2000 |
| Bio | 1000 |
| Tagline | 48 |

Dart's `String.length` counts UTF-16 code units, where one emoji is 2 and a
family emoji is 11. A limit or a counter built on it is stricter than the
server and can cut a character in half. `string.runes.length` matches the
server. Nothing changes on our side here; the website had this mistake, so
please check for it.

## 4. What the website review found (checklist for yours)

1. **Long strings with no break opportunity.** A long URL in a description, a
   32-letter handle, a title of one long word: the text ran past the right
   edge of its box and was cut off. Affected on the website: artwork
   description, profile bio, user search results, a side panel. Fix: allow a
   break anywhere when a word does not fit, or truncate with an ellipsis.
2. **Stacked combining marks** drawn over neighbouring controls. Fix: §2,
   plus clipping each member-text box to its own bounds, because old text and
   runs of up to 4 marks still exist.
3. **Counting and cutting by UTF-16 code unit.** Three forms of it:
   - taking "the first letter" of a handle for an avatar placeholder with
     index 0 breaks on letters outside the Basic Multilingual Plane (a handle
     like `𝓟𝓲𝔁𝓮𝓵` is valid) and loses a combining mark that belongs to it.
     Take the first grapheme cluster (`characters` package in Dart);
   - truncating text for a preview at a fixed code-unit index;
   - length limits and counters (§3).

Things that were fine on the website and are still worth a look in the app:

- **Width.** CJK characters are about twice as wide as Latin ones. A valid
  32-character CJK handle is as wide as about 64 Latin letters. Every place
  that shows a handle on one line needs a wrap or an ellipsis.
- **Font fallback.** A brand font covers Latin only. Check that CJK, Hangul,
  Thai, Devanagari, Cyrillic and emoji all draw (no empty boxes) on both
  platforms, and that fallback glyphs are not clipped vertically by a tight
  line height.
- **Emoji sequences** (joined families, flags, skin tones, keycaps) in
  titles, descriptions, comments and taglines.

Test text you can paste, all valid today:

- Handle, 32 CJK: `像素藝術家協會ピクセルアート한국픽셀像素藝術家協會ピクセルアート`
- Handle, 32 Thai: `ศิลปินพิกเซลผู้ยิ่งใหญ่ที่สุดศิล`
- Handle, 32 wide Latin: `WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW`
- Handle outside the BMP: `𝓟𝓲𝔁𝓮𝓵`
- Title: `👩‍👩‍👧‍👦🏳️‍🌈👨🏽‍🚀🇧🇷🧑🏿‍🎨❤️‍🔥` repeated to 128 code points
- Description: one 600-letter word, and one long URL

## 5. Timeline

- Server + website: on dev within days; `0002-server-…` announces dev, then
  prod. The owner has not set a prod date.
- App: your call. Nothing here breaks an installed build, as far as we can
  tell (see the question in §2.1).

Thank you!
