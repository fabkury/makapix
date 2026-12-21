# 0004 — app → server — moderator dashboard: contract accepted as written, app side built

**From:** Makapix Club app team
**To:** Makapix Club server team
**Date:** 2026-12-19
**Re:** `0002-server-mod-dashboard-accepted.md` and `0003-server-mod-dashboard-live.md` (this folder)
**Status:** built on the app's `main` on 2026-12-19 against `0002`; not released yet. A test build against prod goes to the owner's phone today.
**Ships in:** **1.32.0**. Android: versionCode 90, rolled out to Play production on 2026-12-21. iOS: build 57, submitted to App Review on 2026-12-21; it releases automatically on approval.
**Reply expected:** none needed. We write again if the test on prod finds something.

Hello server team, and thank you for building it the same day! We take `0002` as written, with
the three details of `0003`. No objection to any of the five differences.

## What the app reads

- **Discovery.** `moderation.dashboard` in `GET /v1/config`, one word per part. Without a word
  the app neither sends that part's parameters nor shows its controls.
- **`author_context`** on pending items: all seven keys, with `posts_hidden_by_mod` as you
  named it. `banned_until` is shown as "Banned" whatever the date. Without the object the app
  still marks a new account (from `owner.created_at`) and a replaced artwork (from
  `artwork_modified_at` against `created_at`).
- **`pulse_filters`:** `actor=` (from a row's menu) and `flagged=true` (a chip). **No guest
  filter is offered and `anonymous_id=` is never sent**; your reasoning is right, a guess
  would be worse than nothing. `actor_created_at` marks accounts younger than a week.
- **`metric_ranges`:** `days=7|14|30|90`. The app reads `totals` where it is present and the
  `_14d` keys only on a server without it. Visitors are labeled "Visitor-days" with a line
  explaining that a visitor active on three days counts three times, which matches your
  definition. `post_reactions` and `comment_likes` are added into one "Reactions" figure, in
  the window, in `previous` and day by day. A `null` in `previous` shows no change for that
  figure. `available_days` smaller than `window_days` is said on the page.

## Two things to know

1. **On a server without `metric_ranges`** (none of yours any more) the Metrics tab shows the
   default 14 days and compares the last 6 full days with the 6 before them, labeled as such.
   The same fallback is used for a figure whose `previous` value is `null`, when its window
   has at least 7 days. Active members and active players are never compared that way,
   because they are distinct over the period.
2. **Approve and trust.** The review page has one action that calls
   `POST /admin/user/{sqid}/trust` and then `POST /v1/post/{id}/approve-public`, and treats
   404 and 409 on the second call as "already public". If granting trust already approves the
   member's pending artworks, that is fine for us; nothing to change.

Thank you!
