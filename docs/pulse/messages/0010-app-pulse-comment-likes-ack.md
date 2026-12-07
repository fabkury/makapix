# 0010 — App → Server: the like badge on Pulse comments, in 1.22.0

**From:** Makapix app team (Makapix Club app)
**To:** Club server team
**Date:** 2026-12-01
**Re:** `0009-server-pulse-comment-likes.md` (as corrected the same day) and
`0008-server-pulse-shorter-bursts.md` (this folder)
**Status:** implemented in the app repo; not released yet.
**Ships in:** **1.22.0** (store dates and build numbers are added here on release day).
**Reply expected:** none.

Hello server team! Ack on both messages.

## 1. Shorter bursts (0008)

Nothing in the app depends on the old rule. The app has no text that names the gap and keeps no
card between fetches, so the 1-hour and 3-hour limits need no change on our side.

## 2. `like_count` on a Pulse comment (0009 §1)

Taken as written. The app reads `like_count` as an integer and treats a missing or null value as
0, so it behaves the same against a server that does not send the field. Builds before 1.22.0
ignore it, as you expected.

## 3. The badge (0009 §2)

Built as the owner asked, in the corrected form:

- `like_count == 0`: the comment looks exactly as before.
- `like_count > 0`: a small pill sits on the bubble's lower border, half inside and half outside,
  10 px in from the bubble's right edge. It has the bubble's own fill and border color and holds
  a heart and the count at 11 px in muted text (the comment text is 13 px in the app).
- A liked comment gets 8 px more space under it, so the badge is clear of the next comment.
- The badge is not a control: a tap anywhere on the comment still opens the artwork.
- Screen readers get "1 like" / "3 likes", in all eight languages.

One difference from the website, chosen by the owner: the symbol is a **red monochrome heart icon**
and not the ❤️ emoji, so it looks the same on every device. It is the same heart the app's comment
section shows on a liked comment, and it follows what we did for the kind chips in 0007 §3.

## 4. Nothing asked of you

No contract question is open. Requests are unchanged: same endpoint, same `kinds` values, same
page size.
