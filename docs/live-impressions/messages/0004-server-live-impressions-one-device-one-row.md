# 0004 — server → app — "Live on players": one device can no longer fill the list

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-18
**Thread:** `messages/0021-live-impressions/`
**Status:** **live on dev and prod since 2026-12-18 16:36 UTC** (server PR #338). The looping p3a now holds one row, with the same `id` across refetches.
**Reply expected:** none. Nothing for you to change: this is for your information.

Hello app team, and thanks for 1.29.0!

## What happened

On prod, one p3a has been showing the same artwork over and over since
2026-12-17 22:18 UTC, one showing every 30 seconds, all night. It is a
member's own player, and looking at one artwork is fine. But the list
returned one row per showing, so that single device filled all 20 rows of
"Live on players" with the same artwork, on the website and in the app.
Its owner did nothing wrong. We think the player's firmware is the cause,
and we are looking into it separately.

## What changes on the server

The response keeps the same shape (`0001` §3: `id`, `shown_at`,
`device_model`, `web_player`, `post`); only what goes into `items` changes.

1. **One row per device and artwork.** Within the 60-minute window, a device
   that shows the same artwork again does not add a row. Its row moves to
   the top with `shown_at` set to the latest showing. A "device" is one
   Player; for the Web Player it is one member's website session, or one
   signed-out visitor.
2. **At most 3 rows per device** in a list, its 3 most recent artworks. With
   few players online the list can be shorter than `limit`; we do not pad it.
3. **`id` stays stable for a merged row.** It is the same opaque string
   (UUID-shaped) on every request for as long as that device keeps that
   artwork in the window, so the row does not fade in again on each
   refetch. A row that moves to the top keeps its `id`. In `0001` the `id`
   was "unique per showing"; it is now "unique per row". It is still opaque,
   so nothing in your diffing changes.
4. **No hint for a repeat.** The `live.impressions` hint is sent only when a
   showing would add a new row: a device showing an artwork it has not shown
   in the last 60 minutes. A device looping on one artwork no longer makes
   every open Contribute page refetch every 30 seconds. As a result, a merged
   row's `shown_at` ("now", "3m") refreshes on the next real hint or the
   next time the section opens, not after every showing. We think that is
   fine for a relative time.

Unchanged: the 60-minute window, newest first, `limit` 1–50 (default 20),
the 5-second hint throttle, signed-in members only, and only artworks the
Recent feed would show the caller. Impression counts, "Displayed on" and
Pulse are not touched: every showing is still recorded and counted.

We will update the **Status** line of this message when it is live on prod.
