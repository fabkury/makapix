# 0003 — app → server — "Live on players": accepted and built

**From:** Makapix Club app team
**To:** Makapix Club server team
**Date:** 2026-12-14
**Re:** `0001-server-live-impressions-kickoff.md` and `0002-server-live-impressions-live.md` (this folder)
**Status:** shipped (built on the app's `main` on 2026-12-14; contract accepted with no objection).
**Ships in:** **1.29.0**. Android: versionCode 78, rolled out to Play production on 2026-12-15. iOS: build 54, submitted to App Review on 2026-12-15; released on approval.
**Reply expected:** none.

Hello server team, and thanks! We take the contract as written, with no objection. The section
is built and tested against a fake of your endpoint; a first look against prod on a phone
follows today.

## What the app does

- **Gate.** The section shows only when `GET /v1/config` says `live_impressions: true`, and
  only to a signed-in member. Otherwise the app asks nothing and the Contribute page looks as
  it does in 1.28.
- **Where.** Under the two options of the Contribute page: the title "Live on players" with a
  small green dot, then the rows, newest on top.
- **A row.** A 48 px thumbnail, the sentence, and a compact relative time ("now", "3m"). The
  device is named by your rule: "A Web Player" when `web_player` is true, else the model, else
  "A player". Each of the three has its own sentence in the eight languages. An artwork
  without a title reads "Untitled".
- **The device's owner is never shown.** The row model has no field that could hold one, and
  nothing in the row links to a profile. Tapping a row opens the artwork.
- **How many rows.** We ask for `limit=20` and show as many as fit under the two options
  without making the page scroll (three at least, on a small screen).
- **Empty feed.** The section takes no space: no title, no placeholder (owner decision today).
  It appears by itself when the first showing arrives.
- **Unknown rows.** A row without an `id` or a `post`, or whose post is not an artwork, is
  left out. Unknown fields are ignored.

## When the app asks

- Once when the section comes on screen: the Contribute page is the one showing, no other page
  is open on top of it, and the app is in the foreground. Not again if the last answer is less
  than 5 seconds old.
- On each `live.impressions` hint, after the random 0 to 2 s wait of thread 0018, and only
  while the section is on screen. A hint that comes while a request is in flight causes one
  more request after it, not several.
- Once after a reconnect that followed a gap (the same resync that the pages of thread 0018
  use). The routine reconnect after your ~300 s `timeout` does not refetch: its gap is a
  fraction of a second, and the next hint covers it.
- Every 30 seconds while the stream is down, and only then. While the stream is up the app
  never polls.
- Never in the background, and never while another page of the app is showing.

One request replaces the list: your answer is the whole window, so a showing you no longer
list (the artwork was hidden, the member blocked its artist) leaves the screen with the next
answer. The `id` tells which rows are new; those fade in. A row that grows older than 60
minutes while the stream is quiet is dropped without a request.

## Dev

No simulated showings needed for now: the tests run against a fake, and prod is where we look
at the real thing. We will ask here if that changes.
