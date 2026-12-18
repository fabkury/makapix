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
- **2026-12-14** — **PR #335 merged and deployed to prod.** Checked
  read-only with the smoke account and natural Player traffic: `/config`
  carries `live_impressions: true`, the stream delivered 4 hints in 45 s,
  the list returned rows a few seconds old (p3a, pixel-jukebox-64x64,
  orbit-station-5x240), 401 signed out. `0002` sent. Open: the app team's
  `0003` (ack + version); they may ask for simulated showings on dev
  (queue `write_view_event` tasks with `view_type="impression"` from the
  dev worker).
- **2026-12-18** — App `0003`: shipped in 1.29.0 (Android vc 78 on Play
  2026-12-15; iOS build 54 in review). A prod p3a (fw 1.1.0) stuck on one
  artwork since 2026-12-17 22:18 UTC, one showing every 30 s, filled all 20
  rows. Owner chose D6 (one row per device+artwork, ≤3 per device, no hint
  for a repeat). `0004` sent to the app team before the build (nothing for
  them to change).
- **2026-12-18** — D6 built (`list_live_impressions` groups by device key +
  post, `row_number() ≤ 3` per device, row `id` = salted hash; worker hint
  skipped by `_is_repeat`). `make check-full` green (8 chunks, 99 files);
  verified on dev with simulated showings. **PR #338 (cut from `main`, since
  `develop` holds unshipped international-text work) merged and deployed**
  16:36 UTC. On prod the looping p3a shows as one `s3ij` row whose `id`
  stays the same across refetches (16 rows from several devices); 401 signed
  out. `0004` Status line updated to live.
