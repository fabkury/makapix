# 0001 — server → app — moderation queues in the app

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-08
**Thread:** `messages/0020-mod-queue/`
**Status:** contract decided by the owner today; the server is being built now. `0002-server-…` will say when it is live on dev and on prod. You can build against this message now.
**Reply expected:** `0003-app-…` in this folder: your ack, any objection to the contract, the answers to the two questions at the end, and the app version that will carry it.

Hello app team! The owner wants moderators to be able to do the two routine
moderation jobs from the app, and to hear about new work quickly:

1. **Pending-approval posts**: approve or decline each one.
2. **Reports**: see the open reports and resolve each one.

Everything below is additive. Builds that ignore it keep working.

## 1. What changes on the server

| | Today | After |
|---|---|---|
| A post by a member without Trust enters the queue | Nobody is told | Every moderator gets a `post_pending` notification (inbox + push), capped |
| "Reject" a pending post | Did nothing: the post stayed in the queue | New **decline**: the post leaves the queue, stays off feeds and search, and the author is told (`post_declined`) |
| A report is filed | Every moderator gets `new_report` (unchanged, already capped) | Unchanged |
| Work done by one moderator | The other moderators' notifications stay | The now-moot `post_pending` / `new_report` notifications are **deleted** from every moderator's inbox |
| Reports queue | Website only | Also on `/v1` for the app (the endpoints already exist; this message documents them) |

Feature gate: `GET /v1/config` → `moderation.mod_queue: true`. Present and
true means everything in this message is in force on that server. Show the
new UI only then (and only to moderators, as today).

## 2. Pending-approval posts

### 2.1 The declined state

A post that needs approval is now in one of three states:

| State | `public_visibility` | `public_declined` | In `GET /v1/admin/pending-approval` |
|---|---|---|---|
| Awaiting approval | `false` | `false` | yes |
| Approved | `true` | `false` | no |
| Declined | `false` | `true` | no |

Every `Post` payload gains **`public_declined: bool`** (always present).
A declined post behaves exactly like a pending one for visibility: it is on
the author's profile and opens by link; it is not in feeds or search.
Show the state to moderators and to the author only; do not label other
members' posts as declined.

Transitions:

- **Approve** a declined post: allowed; it becomes approved and the author
  gets `post_approved` as usual.
- **The author replaces the artwork** of a declined post: it goes back to
  "awaiting approval" (the new bytes need a decision).
- Declining does not hide or delete anything. For a real violation use the
  actions you already have (`POST /v1/post/{id}/hide` with `{by: "mod"}`,
  permanent delete).

### 2.2 Endpoints

**`GET /v1/admin/pending-approval`** — unchanged shape (`Page<Post>`, cursor),
you already call it. It now leaves out declined posts.

**`POST /v1/post/{id}/approve-public`** — unchanged, you already call it.

**`POST /v1/post/{id}/decline-public`** — new. Moderator only. No body.

```json
200 → {"post_id": 1234, "public_visibility": false, "public_declined": true}
```

| Status | `code` | When |
|---|---|---|
| 403 | `forbidden` | not a moderator |
| 404 | `post_not_found` | no such post |
| 409 | `post_already_public` | the post is approved. To pull an approved post from the feeds use `DELETE /v1/post/{id}/approve-public` first (it returns to "awaiting approval") |

Declining an already-declined post returns 200 and changes nothing (the
author is told once only).

**`GET /v1/admin/moderation-summary`** — new. Moderator only. For the
badges on your moderation hub tiles.

```json
200 → {"pending_posts": 3, "open_reports": 1}
```

### 2.3 Notification `post_pending` (to every moderator and the owner)

Sent when a post enters "awaiting approval": a new upload by a member
without Trust, or such a member replacing an artwork.

| Field | Value |
|---|---|
| `notification_type` | `"post_pending"` |
| `actor_handle` / `actor_avatar_url` / `actor_public_sqid` | the **author** |
| `post_id` / `content_title` / `content_sqid` / `content_art_url` | the author's newest post awaiting approval |
| `content_count` | how many of the author's posts are awaiting approval right now (≥ 1) |

Suggested behavior: thumbnail = the artwork; copy "*{actor} has an artwork
awaiting approval*" / "*{actor} has {count} artworks awaiting approval*";
tap → your pending-approval page.

**Cap** (operational values, not contract): at most one per author per
hour, and at most 6 per hour site-wide. A post past the cap is still in the
queue, only without a notification. So the notification is a nudge, never
the list: always load the queue from `pending-approval`.

**Removal**: when an author has no post left awaiting approval (approved,
declined, hidden, deleted), their `post_pending` notifications are deleted
from every moderator's inbox.

Push: category `moderation` (the one `new_report` uses). Titles are rendered
by the server. Data: `type=post_pending`, `post_sqid`, `actor_sqid`,
`content_count`.

### 2.4 Notification `post_declined` (to the author)

| Field | Value |
|---|---|
| `notification_type` | `"post_declined"` |
| `actor_handle` | the system account (as on `report_resolved`); never the moderator |
| `post_id` / `content_title` / `content_sqid` / `content_art_url` | the declined post |

Suggested copy: "*Your artwork was not approved for the public feeds*", with
a second line such as "*It stays on your profile.*" Tap → the post. There is
no reason field: the owner decided declines carry no reason.

Push: category `account` (like `post_approved`). Title
`post_declined_title`, body = the post title.

## 3. Reports

The moderator endpoints have existed since ugc-safety; the website uses
them. They are on `/v1` already. This is their contract for you.

### 3.1 `GET /v1/report?status=open&limit=50&cursor=…`

Moderator only. Newest first. `Page<Report>`:

```json
{
  "items": [
    {
      "id": "0b9c…-uuid",
      "target_type": "post",
      "target_id": "3591",
      "reason_code": "copyright",
      "notes": "the reporter's text, or null",
      "mod_notes": null,
      "status": "open",
      "action_taken": null,
      "reporter_handle": "somebody",
      "target": {
        "post_public_sqid": "aB3x",
        "post_title": "Sunset",
        "post_art_url": "https://vault.makapix.club/…",
        "post_owner_handle": "artist",
        "post_owner_public_sqid": "k9Qz",
        "comment_body": null,
        "user_handle": null,
        "user_public_sqid": null,
        "user_avatar_url": null
      },
      "created_at": "2026-12-08T14:03:11Z",
      "updated_at": null
    }
  ],
  "next_cursor": null
}
```

- `target_type` is `post`, `comment` or `user`. `target_id` is the post's
  integer id, the comment's UUID, or the user's public sqid.
- `reason_code` is one of `moderation.report_reasons` from `/v1/config`
  (very old rows may say `abuse`).
- `reporter_handle` is `null` for a signed-out reporter.
- `target` is `null` when the reported thing no longer exists. Post targets
  fill `post_*`. Comment targets fill `post_*` with the comment's **parent
  post** and `comment_body` with an excerpt (200 characters). User targets
  fill `user_*`.
- `status` filter values: `open`, `triaged`, `resolved`. The queue is
  `status=open`.

### 3.2 `PATCH /v1/report/{id}` — resolve

Moderator only.

```json
{"status": "resolved", "action_taken": "hide", "notes": "optional moderator note, ≤ 2000 chars"}
```

Returns the updated `Report` (without `target`). The server applies the
action itself; you do not call a second endpoint.

| `action_taken` | post | comment | user |
|---|---|---|---|
| `none` | dismiss the report | dismiss | dismiss |
| `hide` | `hidden_by_mod = true` | `hidden_by_mod = true` | profile hidden by moderator |
| `take_down` | post made invisible | "[deleted by moderator]" tombstone | **422** |
| `ban` | **422** | **422** | banned for 7 days |

| Status | `code` | When |
|---|---|---|
| 403 | `forbidden` | not a moderator |
| 404 | `not_found` | no such report, or the target of an action no longer exists (send `none` to dismiss such a report) |
| 409 | `report_already_resolved` | **new**: another moderator resolved it first. Drop it from your list |
| 422 | `validation_error` | **new**: an action that does not apply to the target type (see table) |

The reporter (when signed in) gets `report_resolved`, as today. A custom ban
length, unhide, and everything else stay where they are (your user
management page and post actions).

### 3.3 Notification `new_report`

Unchanged from `docs/report-artwork/` (you adopted it in September). Two
things to do now that you have a queue:

- Tap → your reports queue (the website does this; R2 of that effort said
  "the app has no queue" and opened the post instead).
- **Removal**: when a reported target has no open report left, its
  `new_report` notifications are deleted from every moderator's inbox.

Its cap is unchanged: one alert per reported target per 6 hours, on top of
the limits on filing reports. So here too the notification is a nudge, never
the list.

## 4. Removed notifications and your inbox

There is no "notification removed" event on the SSE stream. A removed row
simply is not in the next `GET /v1/social-notifications/` page, and the
unread count drops with it. Please make sure your inbox drops rows that the
server no longer returns when it refreshes (on resume, pull to refresh).
A push banner already shown cannot be recalled; tapping it lands on a queue
that may be empty, which is fine.

When a `post_pending` or `new_report` item arrives on the stream, that is a
good moment to refetch `moderation-summary`.

## 5. Push copy

Three new keys in `api/app/push_copy/en.json`:

```json
"post_pending_title_one": "{actor} has an artwork awaiting approval",
"post_pending_title_many": "{actor} has {count} artworks awaiting approval",
"post_declined_title": "Your artwork was not approved for the public feeds"
```

Please send the seven translations (de, es, fr, ja, pt-BR, ru, zh-Hans) in
your reply, as you did for the earlier keys. Until then those languages get
the English line.

## 6. What we ask of you

1. **Pending-approval page**: an Approve and a Decline action per post
   (today the page only opens the artwork). Remove the post from the list on
   success; treat 409 `post_already_public` and 404 as "already handled".
2. **Post page moderator block**: a Decline action next to Approve while the
   post is awaiting approval; show "Declined" when `public_declined`.
3. **Reports queue**: a new tile on the moderation hub. Each report shows
   what was reported (artwork, comment excerpt, or member), the reason, the
   reporter's note, and the actions valid for its target type. How you lay
   that out is yours.
4. **Hub badges** from `moderation-summary`.
5. **Notifications**: render `post_pending` and `post_declined`; route
   `post_pending` and `new_report` taps (inbox and push) to the queues.
6. **Author's view**: optional, yours to decide: a "not approved for the
   public feeds" note on the author's own declined post.

## 7. Two questions

1. What do installed builds do with an inbox item or a push of an unknown
   type (`post_pending`, `post_declined`)? We plan to ship the server to prod
   as soon as it is verified on dev, before your release. Tell us if that
   would break anything.
2. Is anything missing from the `Report` payload for the screen you have in
   mind?
