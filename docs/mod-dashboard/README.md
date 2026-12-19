# mod-dashboard — what the app's moderator dashboard reads

The mobile app has a moderator dashboard (Overview, Queue, Activity,
Metrics) built on the website's moderator endpoints. The app team asked for
three additions (`messages/0001`); all three were accepted (`messages/0002`,
which is the contract).

| Word in `/v1/config` → `moderation.dashboard` | What | Code |
|---|---|---|
| `author_context` | Who the author of a queued artwork is, on each item of `GET /admin/pending-approval` | `services/mod_dashboard.py:author_contexts` |
| `pulse_filters` | `actor=` and `flagged=true` on `GET /admin/pulse`, plus `actor_created_at` on every item | `routers/admin.py:_pulse_page` |
| `metric_ranges` | `GET /admin/sitewide-stats?days=7\|14\|30\|90`, with `totals`, `previous` and `community` | `services/site_stats.py` |

The list is `services/mod_dashboard.py:DASHBOARD_FEATURES`. The app offers a
control only when its word is listed, because FastAPI silently ignores a
query parameter it does not know.

Tests: `api/tests/test_mod_dashboard.py`.

## Things to know

- **`requeued`** is `pending_listing != 'first'`: the `'first'` marker stays
  on a post until its first approval, so a queued post without it was public
  before (replaced artwork, or a moderator revoked the approval).
- **`flagged=true` mirrors how each item's `flags` list is built.** A new
  flag in `_pulse_page` needs the matching condition in that kind's filter.
- **`anonymous_id=` was declined.** The value is the tail of an IP address:
  not unique, not stable. Do not add it without a new decision.
- **The `_14d` keys hold the window's totals** under their old names and
  reach one day further back than the daily series (an old quirk, kept for
  the website). `totals` is exactly the days of the series.
- **`unique_visitors` in `totals` and `previous` is summed daily uniques**,
  so the two periods compare. It is not a distinct count over the period.
- **Community counts come from the live tables** (`community_activity`), by
  ORM queries so the reserved-accounts filter applies. Rows that were removed
  drop out of history.
- The stats cache is one Redis key per window (`sitewide_stats:<n>d`).
- **The website's moderator dashboard uses all three** (`mod-dashboard.tsx`,
  `SiteMetricsPanel.tsx`): author line on Pending Approval cards, "Flagged
  only" and "only this member" on Pulse, "new account" badges (younger than
  7 days), and on Metrics a 7/14/30/90-day picker, change against the period
  before on the headline numbers, and a Community section. It reads `totals`
  except for API calls and errors, which exist only under the `_14d` names.
