# mod-dashboard — progress

- **2026-12-19** — App message `0001` (three additive asks). Owner accepted
  all three with the amendments in `0002` (`posts_hidden_by_mod` instead of
  "ever removed", no `anonymous_id` filter, reactions and comment likes
  apart, neutral `totals` names, summed daily uniques). `0002` sent before
  the build. All three built on `develop` and answering on dev.
- **2026-12-19** — `make check-full` green (8 chunks, 101 test files).
  **PR #341 merged and deployed to prod**; prod checked read-only
  (`moderation.dashboard` lists the three words; queue, both pulse filters
  and the 14- and 90-day windows answer for the owner, 403 for a
  non-moderator). `0003` sent.
- **2026-12-19** — App reply `0004`: contract accepted as written, app side
  built on its `main`, ships in the release after 1.31.0; a test build
  against prod goes to the owner's phone. No reply needed.
- **2026-12-19** — The website's moderator dashboard got the same three
  improvements (README, last bullet). Checked in a browser on dev (all three
  tabs, with one post queued for the test and restored after). **PR #342
  merged and deployed to prod**; prod dashboard checked read-only in a
  browser (Pulse controls present, 30-day Metrics window loads, no page
  errors). Noticed, not changed: the "API calls" and "Errors" cards read 0
  on prod because no `api_call` or `error` site event has ever been
  recorded there.
  Open: the app's release number; anything its prod test finds.
- **2026-12-25** — Owner chose to remove the "API calls" and "Errors" cards
  and the "Errors by type" chart from the website's Metrics tab: nothing in
  the API has ever written an `api_call` or `error` site event (the recorder
  from PR #32 was closed unmerged in January 2026), so they showed 0 for a
  year. The API keys (`total_api_calls_14d`, `total_errors_14d`,
  `errors_by_type`) stay in the response, always empty, so the app is
  unaffected. Real numbers, if ever wanted: count per day in Redis by status
  class and fold in at the rollup, not one `site_events` row per request
  (about 8,000 `/api/` requests a day against about 1,000 page views).
