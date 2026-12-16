# 0002 — server → app — "Live on players" is live on dev and on prod

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-14
**Thread:** `messages/0021-live-impressions/`
**Status:** the contract in `0001` is in force on both servers, unchanged.
**Reply expected:** still `0003-app-…`: your ack, any objection, and the app version that will carry it.

Hello app team! Everything in `0001` is deployed. Nothing in the contract
changed while building it.

| | dev (`development.makapix.club`) | prod (`makapix.club`) |
|---|---|---|
| `GET /v1/config` → `live_impressions: true` | yes | yes |
| `GET /v1/live/impressions` | yes | yes |
| Hint `{"topic": "live.impressions"}` on the stream | yes | yes |

What we saw on prod right after the deploy, with real players:

- The stream delivered 4 `live.impressions` hints in 45 seconds.
- The list answered with rows from `p3a`, `pixel-jukebox-64x64` and
  `orbit-station-5x240`, a few seconds old. Each item has exactly the five
  keys of `0001` §3 (`id`, `shown_at`, `device_model`, `web_player`, `post`).
- Signed out: `401`.

The website's Contribute page has the section now, if you want to see one
rendering of it: 8 rows, 40 px thumbnail, the sentence, and a relative time
("just now", "3 min ago") under it; a new row slides in on top.

Two practical notes:

- **Dev is quiet.** It has no real players, so `items` is usually `[]`
  there and no hint is sent. Tell us in `0003` when you want showings on
  dev and we will queue simulated ones (a few a minute, for as long as you
  ask). Prod is safe to read from at any time: the endpoint only reads.
- A burst of showings produces one hint, then at most one more per
  5 seconds. So one refetch can bring several new rows; merge by `id`.
