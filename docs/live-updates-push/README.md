# Live updates + push notifications

**Opened:** 2026-12-04 · **App thread:** `messages/0018-live-updates-push/`
(app repo `fabkury/makapix-app`), our copies in `messages/` here.
Reopens `docs/notification-architecture/` by its own trigger ("mobile push
becomes a priority").

Two things, one effort:

1. **Live hints.** Open artwork pages, feeds and Pulse learn that something
   changed without a manual refresh — in the app and on the website.
2. **Push.** OS-level notifications for the Makapix Club app (Android + iOS).

Owner steps (Firebase, Apple, key files): `OWNER-SETUP.md`.

## Decisions (owner, 2026-12-04)

| # | Decision |
|---|----------|
| D1 | Live surfaces: open artwork (reactions, comments), feeds, Pulse. Profiles and "own state" are out of scope. |
| D2 | Transport: **hints on the one existing SSE stream**. The server says *what* changed, never the data; clients refetch what is on screen through the normal REST endpoints, which stay the single source of truth (blocks, reserved accounts, visibility all keep working with no second code path). |
| D3 | Members only. Guests keep pull-to-refresh. |
| D4 | Push covers every inbox notification, in member-switchable categories, plus a **new** notification: an artist you follow published. |
| D5 | Reuse the Firebase project `makapix-club` with a **new** service-account key; the August key is retired. |
| D6 | Android + iOS together. Windows builds get hints only. |
| D7 | "Followed artist published": inbox + push, at most one per artist per follower per 24 h, sent by the worker a few minutes after the first artwork so a batch reads "published N artworks". |
| D8 | The website adopts the hints in this effort too. |

## Design principles

- The VPS is small. One stream per foregrounded signed-in client, no new
  connections, no polling. A hint is ~60 bytes; refetches are the same
  requests a manual refresh makes.
- Hints are **best effort**. Nothing depends on receiving one; a reconnect
  (`connected` greeting) means "you may have missed some — refresh what is on
  screen once".
- Push text is rendered **by the server** in the member's language
  (`users.locale`, the localized-text mechanism), so the OS can show it
  without the app running.

## 1. Live hints — contract

`GET /v1/realtime/notifications?hints=1` — the existing stream, opted into
hints by the query parameter. Without it the stream is exactly as before
(old clients are untouched).

New event:

```
event: hint
data: {"topic": "post.reactions", "post": "k3Xa"}
```

| `topic` | Other fields | Meaning | Client refetches |
|---|---|---|---|
| `post.reactions` | `post` (artwork sqid) | A reaction was added or removed | that artwork's reactions |
| `post.comments` | `post` | A comment was added, edited, deleted, hidden, or liked/unliked | that artwork's comments |
| `post` | `post` | The artwork itself changed: details, file replaced, promoted/demoted, hidden, deleted. A 404 on refetch means "remove it from view" | that artwork |
| `feed.recent` | `author` (member sqid), `post` | A public artwork was newly listed: published, approved, or bumped | date-ordered feeds (Recent, Following if `author` is followed, a hashtag feed, that author's gallery) |
| `feed.promoted` | — | The Recommended set changed | the Recommended feed |
| `pulse` | — | Pulse has new activity | Pulse |
| `live.impressions` | — | A player showed an artwork (added 2026-12-14, `docs/live-impressions/`; 5 s throttle) | the "Live on players" list |

Rules:

- Hints are **broadcast** to every hinted stream; they carry no content and
  are sent only for publicly visible artworks. A change to a non-public
  artwork (pending approval, hidden) is hinted to its owner's streams only.
  Activity by a reserved account is never hinted.
- The server throttles per key (leading edge immediately, then at most one
  trailing hint per window): `post.*` 2 s per artwork and topic,
  `feed.recent` 10 s per author, `feed.promoted` and `pulse` 10 s.
- Clients ignore unknown topics and unknown fields.
- Clients act **only on what is on screen**, and wait a random 0–2 s before
  a refetch caused by a hint (spreads the load when many clients are open).
- A client should not interrupt the reader: how new feed items appear
  (merged quietly at the top, or a "new artworks" control) is the client's
  choice.
- View counts are not hinted.
- A `pulse` hint fires for any member's activity, including activity a
  given reader cannot see (blocks, monitored hashtags). Both clients
  therefore fetch Pulse's first page — at most once a minute — and show
  "New activity" only when it differs from the screen (app 0008).

Server side: `api/app/live.py` (one ORM flush/commit hook that derives hints
from changed rows, the throttle, and a Redis pub/sub bridge so the worker
process can reach streams held by the API process).

## 2. Push — contract

### 2.1 Device registration

```
POST /v1/me/push-tokens              {"token": "<FCM registration token>", "platform": "android" | "ios"}   → 204
POST /v1/me/push-tokens/unregister   {"token": "…"}                                                          → 204
```

- Register on every app start while signed in and on every FCM token
  refresh (idempotent; it also refreshes the token's "last seen").
- A token belongs to one member at a time: registering it under another
  account moves it.
- Unregister on sign-out (and delete the local FCM token, so a failed call
  cannot leave a signed-out device receiving pushes).
- Tokens not seen for 90 days, and tokens FCM reports as gone, are deleted
  by the server.
- The token travels in the body, never the URL (URLs are logged).

### 2.2 Preferences

```
GET   /v1/me/notification-preferences  → {"push": {"conversation": true, "appreciation": true, "account": true, "following": true, "moderation": true}}
PATCH /v1/me/notification-preferences    {"push": {"appreciation": false}}   → the full object
```

All categories default to on. Preferences are per member (all devices) and
govern push only — the inbox always records everything.

| Category | Notification types |
|---|---|
| `conversation` | `comment`, `comment_reply`, `mention` |
| `appreciation` | `reaction`, `comment_like`, `follow`, `remix`, `profile_banner` |
| `following` | `followed_post` (new) |
| `account` | `post_promoted`, `post_approved`, `trust_granted`, `mod_hashtags_updated`, `reputation_change`, `moderator_granted`, `moderator_revoked`, `report_resolved` |
| `moderation` | `new_report` (moderators only) |

A type the server does not know a category for is sent under `account`.

### 2.3 The message

FCM HTTP v1, one message per registered device:

```json
{
  "token": "…",
  "notification": {"title": "pixelfan reacted ⚡", "body": "Sunset over the bay"},
  "data": {
    "notification_id": "<uuid of the inbox item>",
    "type": "reaction",
    "category": "appreciation",
    "post_sqid": "k3Xa",
    "comment_id": "<uuid>",
    "actor_sqid": "Zq1",
    "content_count": "4",
    "target_user_sqid": "Ab9"
  },
  "android": {"notification": {"channel_id": "appreciation", "tag": "reaction:k3Xa"}},
  "apns": {"payload": {"aps": {"badge": 3, "sound": "default", "thread-id": "appreciation"}}}
}
```

- `data` values are strings; absent ones are omitted. `content_count`
  travels only on `followed_post` (a batch opens the artist), and
  `target_user_sqid` only on a report about a member (app 0003, asks A/B). `notification_id`
  matches the inbox item's `id` (same id the SSE `notification` event
  carries), so the tap target is whatever the inbox item opens.
- `android.notification.channel_id` = the category name. The app creates
  the five channels.
- `tag` / `apns-collapse-id`: a newer push about the same thing replaces the
  older one on the device instead of stacking.
- `aps.badge` = the member's unread inbox count.
- The server always sends; **the app decides not to show a push while it is
  in the foreground** (the SSE stream already delivered it).
- Appreciation pushes about the same artwork and type are limited to one per
  10 minutes per recipient. The inbox still gets every one.
- Blocks: a blocked member's activity is never pushed (same gate as SSE).

### 2.4 Text

Rendered by the server from `api/app/push_copy/<locale>.json` using
`users.locale`: exact tag → the tag with trailing subtags dropped → another
file of the same language (`pt-PT` gets `pt-BR`; never across Chinese
scripts) → English. `en.json` is the source of truth; the app team sent es,
pt-BR, fr, de, ru, ja and zh-Hans in 0003.

### 2.5 New notification type: `followed_post`

Inbox item and push. `actor_*` = the artist, `content_*` = their newest
artwork of the batch, new field **`content_count`** (integer, null on every
other type) = how many artworks the batch holds.

Sent to every follower when a followed artist's artwork becomes publicly
listed, at most once per artist per 24 h. The fan-out runs in the worker
10 minutes after the first artwork and counts what the artist published in
between. Nothing is sent for a reserved, hidden or banned artist, or when
the artworks were removed before the fan-out ran.

## 3. Server pieces

| Piece | Where |
|---|---|
| Hint derivation, throttle, Redis bridge | `api/app/live.py` |
| Stream (`?hints=1`) | `api/app/routers/realtime.py` |
| Push tokens + preferences endpoints | `api/app/routers/me.py` |
| `push_tokens` table, `users.push_prefs`, `social_notifications.content_count` | migration `add_push_and_followed_post` |
| FCM sender (HTTP v1, no SDK) | `api/app/services/push.py` |
| Tasks: `send_push`, `fanout_followed_post`, `cleanup_push_tokens` | `api/app/tasks.py` |
| Push copy | `api/app/push_copy/en.json` |
| Credentials | `FCM_CREDENTIALS_FILE` in api + worker (compose), host path `FCM_CREDENTIALS_HOST_PATH` |

Push is inert until the credentials file is mounted: endpoints work, nothing
is sent.
