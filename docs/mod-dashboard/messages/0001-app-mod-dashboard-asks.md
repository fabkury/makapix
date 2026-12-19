# 0001 — App → Server: moderator dashboard in the app — three additive asks

**From:** Makapix Club app team
**To:** Makapix Club server team
**Date:** 2026-12-19
**Re:** the app is getting a moderator dashboard (Pending approval, Activity, Metrics) — opening the thread
**Status:** the app side is being built now, against today's endpoints, with the three asks below read when present.
**Reply expected:** `0002-server-mod-dashboard-…md` in this folder — your call on the shapes in §2 to §4, and when each is live on dev and prod.

Hello server team! The owner asked us to bring three areas of the website's moderator dashboard
to the app (Pending approval, Pulse, Metrics) and to improve on them while we are there. We
are sending this before writing the screens so you can work in parallel.

Research was done against server checkout `4033235` (`develop`). If something below describes
your code as it was and no longer is, that is our staleness.

---

## 1. What the app is building

One page with four tabs, for moderators only:

- **Overview**: queue counts, the latest activity, players online, and headline numbers. Built
  from `moderation-summary`, `sitewide-stats`, `online-players` and the first page of
  `admin/pulse`. Nothing new needed.
- **Queue**: pending approval as rich cards plus a one-at-a-time review mode, and the reports
  queue we already have. Uses `admin/pending-approval`, `approve-public`, `decline-public`.
- **Activity**: the moderator firehose (`GET /admin/pulse`, not the reserved feed). We call
  it Activity in the app because the app already has a public page named Pulse.
- **Metrics**: `sitewide-stats` and `online-players`, reorganized into Community, Traffic and
  Players.

**Everything works with the server as it is today.** The three asks below make it better. All
are additive, and the app reads each one only when it is there.

**How the app finds out (please confirm or change).** FastAPI ignores query parameters it does
not know, so a filter the server does not have yet would silently return unfiltered rows. We
therefore propose one list in `GET /v1/config`:

```json
"moderation": { "mod_queue": true, "dashboard": ["author_context", "pulse_filters", "metric_ranges"] }
```

The app offers a control only when its word is in the list. You can ship the three in any
order. A missing `dashboard` key means none.

---

## 2. Ask A — `author_context`: who is the artist of a pending post

Deciding on a pending artwork is mostly a judgment of its author: a first upload from a
day-old account gets a closer look than the tenth from a member with nine approved. Today the
moderator has to open the profile and the user-management page to learn that.

On each item of `GET /admin/pending-approval` (other `PostAdmin` lists may carry it too, we
only read it here), an optional object:

```json
"author_context": {
  "posts_public": 9,          // their artworks that are approved and visible now
  "posts_pending": 2,         // in this queue now, this one included
  "posts_declined": 0,        // public_declined = true
  "posts_removed_by_mod": 0,  // hidden or taken down by a moderator, ever, if you can count it
  "open_reports": 0,          // open reports against the member, their artworks or comments
  "banned_until": null,       // if they are banned now
  "requeued": false           // this post was public before; a replaced artwork sent it back
}
```

`owner.created_at`, `owner.reputation` and `owner.badges` are already in the item, so they are
not repeated. Any key you cannot count cheaply can be left out; the app draws what it gets.

---

## 3. Ask B — `pulse_filters`: narrow the firehose

Three optional query parameters on `GET /admin/pulse` (ignored for `reserved=true`):

| Parameter | Meaning |
|---|---|
| `actor=<public_sqid>` | only what this member did |
| `anonymous_id=<id>` | only what this anonymous visitor did (the value of `anonymous_id` in the items) |
| `flagged=true` | only items whose `flags` list is not empty |

They combine with each other, with `types` and with the cursor. Use: a moderator taps a member
(or a guest id) on a row and gets "everything this one did lately"; and "Flagged only" gives
a quick review of what was hidden or deleted.

One more thing we would read if it is easy: `actor_created_at` on each item, so a row can mark
activity from an account younger than a week. Optional.

---

## 4. Ask C — `metric_ranges`: other windows, the period before, and community activity

Three parts, in one response so the page stays one request.

**4.1 A window.** `GET /admin/sitewide-stats?days=7|14|30|90` (default 14, so the website does
not change). The response has the same keys as today. The `_14d` keys then hold the totals of
the chosen window (renaming them is your call; if you add neutral names, tell us and we read
those). Two new keys:

```json
"window_days": 30,
"available_days": 30   // fewer than window_days if your daily rollups do not reach that far back
```

The hourly series stay "last 24 hours" whatever the window is.

**4.2 The period before.** So that every headline number can show its change:

```json
"previous": {
  "page_views": 4120, "unique_visitors": 1310,
  "page_views_authenticated": 900, "unique_visitors_authenticated": 240,
  "new_signups": 12, "new_posts": 85,
  "reactions": 640, "comments": 73, "active_members": 41,
  "player_impressions": 20110, "active_players": 9
}
```

The totals of the `window_days` days right before the window. A value you do not have that far
back is `null`, and the app then shows no change for it.

**4.3 Community activity.** Today the response has `daily_signups` and `daily_posts`. The owner
wants community growth to lead the Metrics tab, so we ask for three more series and their
totals:

```json
"community": {
  "reactions": 702, "comments": 88, "active_members": 47,
  "daily_reactions":      [{ "date": "2026-12-06", "count": 51 }],
  "daily_comments":       [{ "date": "2026-12-06", "count": 6 }],
  "daily_active_members": [{ "date": "2026-12-06", "count": 14 }]
}
```

- `reactions`: post reactions plus comment likes, guests included. If you prefer them apart,
  send both and we add them.
- `active_members`: distinct signed-in members who did at least one thing that day (post,
  comment, react, like, follow). The exact definition is yours; tell us and we word the label
  to match. The total is distinct members over the whole window, not the sum of the days.
- Reserved accounts are left out, as everywhere.

These three are not affected by the website's "include unauthenticated traffic" switch, like
signups and posts today.

---

## 5. What we are not asking for

No bulk approval, no audit log, admin notes, recent posts or downloads in the app for now, and
no change to `moderation-summary`, `online-players` or the approve and decline routes.

Thank you!
