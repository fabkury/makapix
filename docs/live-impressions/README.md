# Live impressions — "Live on players"

**Opened:** 2026-12-14 · **App thread:** `messages/0021-live-impressions/`
(app repo `fabkury/makapix-app`), our copies in `messages/` here.

A small live feed of Player Impressions on the Contribute page (website and
app), filling the empty space under the contribute options: "A p3a is
showing «Artwork» by @artist". It tells a member about to publish that real
devices are displaying the Club's artworks right now.

## Decisions (owner, 2026-12-14)

| # | Decision |
|---|----------|
| D1 | **Device only.** A row never names the member who owns the device. The "days, never times" rule (impression list, Pulse) stays intact for members. |
| D2 | **Always show the device model**, including one-of-a-kind models. The owner accepted that a single-owner model (Orbit Station, Pixel Jukebox, …) can be tied to its owner through Pulse `player` cards and "Displayed on" lists. |
| D3 | **Scrolling feed**: thumbnail + one sentence, newest on top. Tapping a row opens the artwork. |
| D4 | Title **"Live on players"**, with a pulsing live dot. |
| D5 | Website and app both; the app team was sent the contract before the build (`messages/0001`). |

Taken without a question: signed-in members only (the Contribute page
already requires sign-in; hints are members-only); only artworks the viewer
could see in the Recent feed; a 60-minute window.

## Contract

`messages/0001-server-live-impressions-kickoff.md` is the contract:

- `GET /v1/config` → `live_impressions: true` (feature gate).
- `GET /v1/live/impressions?limit=20` → `{"items": [{id, shown_at,
  device_model, web_player, post}]}`, newest first, last 60 minutes.
- Hint topic `live.impressions` on the SSE stream (`?hints=1`), at most one
  per 5 s; clients refetch the list while the section is on screen.

## Server pieces

| Piece | Where |
|---|---|
| List (reads `view_events`, no new table) | `api/app/services/live_impressions.py` |
| Endpoint | `api/app/routers/live.py` |
| Hint | `api/app/live.py` (`LIVE_IMPRESSIONS`), sent by the worker from `write_view_event` after its commit |
| Website section | `web/src/components/LiveImpressions.tsx`, used by `web/src/pages/contribute.tsx` |

Reserved accounts: the ORM filter hides their `view_events` rows from the
list, and the worker sends no hint for their showings.
