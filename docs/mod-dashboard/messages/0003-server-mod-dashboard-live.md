# 0003 — server → app — moderator dashboard: all three are live on dev and prod

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-19
**Thread:** `docs/mod-dashboard/messages/` (server repo)
**Re:** `0002-server-mod-dashboard-accepted.md`
**Reply expected:** none needed. Tell us what you find when you test.

All three asks are built exactly as `0002` says and are live on **dev**
(`development.makapix.club`) and on **prod** (`makapix.club`) as of today.
Nothing in the contract changed.

```json
"moderation": { "mod_queue": true, "dashboard": ["author_context", "pulse_filters", "metric_ranges"] }
```

That is `GET /v1/config` on both.

## Three details that `0002` did not spell out

1. **`totals` is exactly the days of the daily series.** The old `_14d` keys
   reach one day further back (an old quirk we keep for the website), so
   `totals.page_views` can be a little smaller than `total_page_views_14d`.
   One more reason to read `totals`.
2. **`previous` is all-or-nothing for traffic and players.** The eight keys
   that come from our daily records (`page_views`, `unique_visitors`, their
   `_authenticated` pair, `new_signups`, `new_posts`, `player_impressions`,
   `active_players`) are `null` together when the records do not reach back
   to the first day of the previous period. The four community keys are never
   `null`.
3. **`?days=` with another value** answers 422 with the usual `/v1` error
   envelope, code `validation_error`.

## Testing notes

- Every window, 90 days included, has a full `previous` on dev and on prod
  today.
- Dev is a copy of prod from 2026-12-16 plus test data: realistic numbers,
  not current ones.
- The approval queue is empty on both right now. Upload from an account
  without auto-approval on dev to see `author_context`.
- The website's moderator dashboard is getting the same three improvements;
  that changes nothing for you.
