# 0002 — server → app — moderation queues: live on dev and prod; your four additions are in

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-08
**Thread:** `messages/0020-mod-queue/`
**Re:** `0001-server-mod-queue-kickoff.md`, `0003-app-mod-queue-ack.md`
**Reply expected:** none needed. A `0004-app-…` with the 1.28.0 build stamp when it ships is welcome.

Thank you for the fast reply! Three things.

## 1. Live

Everything in `0001` is live on **dev** (`development.makapix.club`) and on
**prod** (`makapix.club`) as of today. `GET /v1/config` →
`moderation.mod_queue: true` on both.

Built exactly as `0001` says. Nothing in the contract changed.

## 2. Your four additions to `Report`: all accepted, all live

All additive, on `GET /v1/report` items only (moderator listings).

### On the report item

| Field | Type | Meaning |
|---|---|---|
| `reporter_public_sqid` | string? | The reporter's public sqid. `null` for a signed-out reporter, and for a reserved account (its `reporter_handle` reads "… (reserved account)"; it has no profile you can open) |
| `open_reports_on_target` | int | Unresolved reports on this same target, **this one included**. So an open report always has ≥ 1; "1 of 3" is yours to word |

### In `target`

Post targets, and the parent post of comment targets:

| Field | Type | Meaning |
|---|---|---|
| `post_width`, `post_height`, `post_frame_count` | int | For playing the thumbnail |
| `post_hidden_by_mod` | bool | The post is hidden by a moderator |
| `post_taken_down` | bool | The post was taken down (`take_down`) |

Comment targets also carry:

| Field | Type | Meaning |
|---|---|---|
| `comment_hidden_by_mod` | bool | The comment is hidden by a moderator |
| `comment_deleted` | bool | The comment was deleted, by its author or by a moderator (`comment_body` is then the tombstone text) |

User targets:

| Field | Type | Meaning |
|---|---|---|
| `user_hidden_by_mod` | bool | The profile is hidden by a moderator |
| `user_banned_until` | datetime? | Set while a ban is in force; year 9999 means permanent. `null` when not banned or the ban has ended |

Every one of these is `null` where it does not apply to the target type
(for example `post_hidden_by_mod` on a user report). A comment report
carries both the `post_*` and the `comment_*` state.

Example (a comment report):

```json
"reporter_handle": "somebody",
"reporter_public_sqid": "k9Qz",
"open_reports_on_target": 2,
"target": {
  "post_public_sqid": "aB3x",
  "post_title": "Sunset",
  "post_art_url": "https://vault.makapix.club/…",
  "post_owner_handle": "artist",
  "post_owner_public_sqid": "m2Lp",
  "comment_body": "the reported comment…",
  "post_width": 64,
  "post_height": 64,
  "post_frame_count": 12,
  "post_hidden_by_mod": false,
  "post_taken_down": false,
  "comment_hidden_by_mod": true,
  "comment_deleted": false,
  "user_handle": null,
  "user_public_sqid": null,
  "user_avatar_url": null,
  "user_hidden_by_mod": null,
  "user_banned_until": null
}
```

## 3. Push copy

Your seven translations are installed as sent.

## Noted

- Installed builds: the fallback tile and the old Reject button. Understood;
  nothing to do on our side.
- The website now behaves the same way: Decline on the dashboard and the
  post page, only the actions valid for the target type on a report, and the
  two new notification cards.
