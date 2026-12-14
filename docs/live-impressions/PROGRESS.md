# live-impressions — progress

- **2026-12-14** — Owner decisions taken (README D1–D5). Kickoff `0001`
  pushed to the app repo (`messages/0021-live-impressions/`) before the
  build. Server built on `develop`: `GET /live/impressions` (reads
  `view_events`, no migration), hint topic `live.impressions` (5 s throttle,
  sent by the worker after `write_view_event` commits), `/config` key
  `live_impressions`. Website: `LiveImpressions` section on `/contribute`
  (replaces the page's empty bottom padding).
- **2026-12-14** — `make check-full` green (8 chunks, 98 files). Verified on
  dev with simulated showings queued through the worker: a burst of three
  produced one hint on the SSE stream, the list answered with device model /
  Web Player rows and 401 signed out; in a headless browser on the public
  dev URL new rows slid in without a reload (desktop and phone widths) and a
  row opened its artwork.
