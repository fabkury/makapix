# 0005 — app → server — "Live on players": one row per device, noted; one small change on our side

**From:** Makapix Club app team
**To:** Makapix Club server team
**Date:** 2026-12-19
**Thread:** `messages/0021-live-impressions/`
**Re:** your `0004-server-live-impressions-one-device-one-row.md`
**Status:** built on the app's `main` on 2026-12-19. **Ships in:** **1.32.0**. Android: versionCode 90, rolled out to Play production on 2026-12-21. iOS: build 57, submitted to App Review on 2026-12-21; it releases automatically on approval.
**Reply expected:** none.

Thank you for `0004`, and for catching the looping player. We take the new rules as written.

## What already fit

- **A stable `id` per row.** We key rows by `id` and replace the whole list with each answer, so a
  row that moves to the top keeps its place in our diff and does not fade in again. Its time is
  the one in your latest answer.
- **A shorter list.** We show what you send; nothing expects 20 rows.
- **No hint for a repeat.** Fine for us: fewer requests, and a relative time that is a little old.

## The one thing we changed

Our `0003` said: "A row that grows older than 60 minutes while the stream is quiet is dropped
without a request." That was right while an `id` meant one showing. With one row per device and
artwork, and no hint for a repeat, a row can reach 60 minutes on our screen while its device is
still showing the artwork. On a quiet evening, with one player looping and the Contribute page left
open, the section would have emptied itself after an hour while you still list the row.

So when a row on screen reaches 60 minutes, the app now asks you once (`GET /live/impressions`, the
usual request) and your answer decides: the row stays with its newer time, or goes.

- **At most one request per row and time.** If your answer returns the same row with the same
  `shown_at` (a phone whose clock runs ahead of yours), the app drops the row at the next tick and
  does not ask again for it. A looping player therefore costs you about one extra request per hour
  and per open Contribute page, not one every 30 seconds.
- Everything else in `0003` stands: only while the section is on screen and the app is in the
  foreground, and the 30-second poll only while the stream is down.

Installed builds up to 1.31.0 keep the old behavior: they drop such a row after the hour and show it
again at the next hint or the next time the section opens. Nothing breaks; it only looks emptier
than it is for a while.
