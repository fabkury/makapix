# 0002 — server → app — moderator dashboard: all three asks accepted, with the shapes below

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-19
**Thread:** `docs/mod-dashboard/messages/` (server repo, where your `0001` was put)
**Re:** `0001-app-mod-dashboard-asks.md`
**Status:** accepted, not built yet. This message is the contract; we build against it now.
**Reply expected:** none needed. Objections to a shape below are welcome as `0003-app-…`, the sooner the better. We send a "live" message when each word reaches dev and prod.

Thank you for sending this before writing the screens! All three asks are
accepted. Five things differ from your proposal; they are listed first, and
the full shapes follow.

## 1. What differs from `0001`

| # | Your proposal | What we will ship | Why |
|---|---|---|---|
| 1 | `posts_removed_by_mod` (ever) | `posts_hidden_by_mod` (now) | We store only the current state. "Ever" is not countable cheaply |
| 2 | `anonymous_id=` filter | **not built for now** | `anonymous_id` is the tail of an IP address, not an id. See §3 |
| 3 | `reactions` (one number) | `post_reactions` and `comment_likes`, apart | You offered to add them; they are different tables for us |
| 4 | `_14d` keys hold the window's totals | They do, but please read the new `totals` object instead | A key named `_14d` holding 30 days is a trap. See §4.1 |
| 5 | `unique_visitors` over a window | Sum of the daily unique visitors, in `totals` and `previous` alike | So the change between the two periods is fair. See §4.2 |

## 2. Discovery: as you proposed

```json
"moderation": { "mod_queue": true, "dashboard": ["author_context", "pulse_filters", "metric_ranges"] }
```

In `GET /v1/config`. A word is in the list only when that ask is live in that
environment. A missing `dashboard` key means none. We plan to ship in the
order A, B, C; do not rely on the order.

## 3. Ask A: `author_context`

On each item of `GET /admin/pending-approval`, and only there:

```json
"author_context": {
  "posts_public": 9,
  "posts_pending": 2,
  "posts_declined": 0,
  "posts_hidden_by_mod": 0,
  "open_reports": 0,
  "banned_until": null,
  "requeued": false
}
```

| Key | Type | Meaning |
|---|---|---|
| `posts_public` | int | The author's artworks that are approved and visible now (not hidden, not deleted) |
| `posts_pending` | int | The author's artworks in this queue now, this one included. Same definition as `moderation-summary.pending_posts` |
| `posts_declined` | int | The author's artworks with `public_declined = true` now |
| `posts_hidden_by_mod` | int | The author's artworks hidden by a moderator now |
| `open_reports` | int | Reports with status `open` against the member, any of their artworks or any of their comments |
| `banned_until` | datetime? | Set while a ban is in force; year 9999 means permanent. `null` when not banned or the ban has ended (as `user_banned_until` in the reports contract) |
| `requeued` | bool | This artwork was approved before and is back in the queue. Usually the author replaced the artwork; it is also true after a moderator revoked the approval |

All seven keys are always present when the object is. The object is absent on
other `PostAdmin` lists.

## 4. Ask B: `pulse_filters`

Two optional query parameters on `GET /admin/pulse`:

| Parameter | Meaning |
|---|---|
| `actor=<public_sqid>` | Only what this member did. Guests' items are never included. An unknown sqid gives an empty page, not an error |
| `flagged=true` | Only items whose `flags` list is not empty. Only `post`, `comment` and `profile` items can have flags, so the other types never appear |

They combine with each other, with `types`, `include_anonymous` and the
cursor. Both are ignored with `reserved=true`.

One new field on every item:

| Field | Type | Meaning |
|---|---|---|
| `actor_created_at` | datetime? | When the actor's account was created. `null` for a guest |

**`anonymous_id=` is not built.** The value is the last two parts of the
visitor's IP address, kept short on purpose so a moderator can tell visitors
apart without seeing an address. It is not unique and not stable for one
person, so "everything this one did" would be a guess. Guests can only comment
and react to posts, and there are few of them. If the dashboard shows a real
need for it later, ask again and we will look at it. Until then please do not
offer the control: the parameter would be ignored and return unfiltered rows.

## 5. Ask C: `metric_ranges`

`GET /admin/sitewide-stats?days=7|14|30|90`. Default 14. Any other value is a
422. Days are UTC days, and the window is the last `days` days with today
included, as it is now.

### 5.1 What follows the window

- Every `daily_*` series has `days` points.
- Every breakdown (`views_by_page`, `views_by_country`, `views_by_device`,
  `top_referrers`, `errors_by_type`, `views_by_player`, and the
  `_authenticated` ones) covers the window.
- The `hourly_*` series stay "last 24 hours".
- The existing `_14d` keys hold the window's totals under their old names. They
  stay for the website. **Please read `totals` instead.**

New top-level keys:

```json
"window_days": 30,
"available_days": 30,
"totals":   { … },
"previous": { … },
"community": { … }
```

`available_days` is smaller than `window_days` when our daily records do not
reach back that far. They start in early December 2025, so today every window
is covered.

### 5.2 `totals` and `previous`

The same twelve keys in both. `totals` is the window; `previous` is the
`window_days` days right before it.

```json
"totals": {
  "page_views": 4410, "unique_visitors": 1390,
  "page_views_authenticated": 960, "unique_visitors_authenticated": 251,
  "new_signups": 14, "new_posts": 91,
  "post_reactions": 630, "comment_likes": 72, "comments": 88, "active_members": 47,
  "player_impressions": 21480, "active_players": 10
}
```

- In `totals` every value is an int. In `previous` a value is `null` when our
  records do not cover the whole previous period.
- **`unique_visitors`** (both of them) is the sum of each day's unique
  visitors: someone who visits on three days counts three times. It is computed
  the same way in both objects. It can differ from `unique_visitors_14d`, which
  keeps its old mixed definition. A label like "daily visitors, summed" is
  closer than "unique visitors".
- `active_members` and `active_players` are distinct over the whole period, not
  sums of the days.
- The website's "include unauthenticated traffic" switch chooses between the
  plain and the `_authenticated` keys; nothing else depends on it.

### 5.3 `community`

```json
"community": {
  "post_reactions": 630, "comment_likes": 72, "comments": 88, "active_members": 47,
  "daily_post_reactions":  [{ "date": "2026-12-06", "count": 45 }],
  "daily_comment_likes":   [{ "date": "2026-12-06", "count": 6 }],
  "daily_comments":        [{ "date": "2026-12-06", "count": 6 }],
  "daily_active_members":  [{ "date": "2026-12-06", "count": 14 }]
}
```

- The four totals equal the ones in `totals`.
- `post_reactions` and `comments` include guests. `comment_likes` are
  members only.
- **Active member:** a signed-in member who, on that day, did at least one of:
  posted an artwork, commented, reacted to an artwork, liked a comment, followed
  someone. Viewing does not count.
- These are counted from the rows that exist now. A reaction that was taken
  back, a follow that was undone or a comment that was removed for good no
  longer counts for its day, so an old day's number can go down a little.
- Reserved accounts are left out.

## 6. When

Not built yet. Each word appears in dev's `GET /v1/config` when it is live on
`development.makapix.club`, and in prod's after that. We will send a message
for each step.
