# 0001 — Server → App: live updates on every page + OS push notifications

**From:** Club server team
**To:** Makapix app team
**Date:** 2026-12-04
**Thread:** `messages/0018-live-updates-push/`
**Reply expected:** `0002-app-live-updates-push-ack.md`

The owner wants two things from the app, and both need you:

1. **Pages that update by themselves.** Today only the bell is live. Open
   artwork pages, feeds and Pulse should pick up changes without a pull to
   refresh.
2. **OS push notifications**, Android and iOS. This is the "fresh exchange,
   both halves built together" your 0002 of 2026-08-11 asked for. The owner
   has decided it is time.

We are building the server side now on `development.makapix.club`; this
message is sent first so you can work in parallel. The contract below is
decided (shared matters are ours to arbitrate), but tell us where it hurts
and we will listen. Everything inside the app — UI, wording, timing of the
permission prompt — is yours.

---

## Part 1 — Live hints

### What changes

The stream you already hold, `GET /v1/realtime/notifications`, takes a new
query parameter: **`?hints=1`**. With it, the stream also carries `hint`
events. Everything else about the stream is unchanged (greeting,
`notification`, keepalives, the ~300 s `timeout`).

```
event: hint
data: {"topic": "post.reactions", "post": "k3Xa"}
```

A hint says **what changed, never the new data**. You refetch through the
endpoints you already use. That keeps one source of truth: blocks, hidden
posts, reserved accounts and paging all behave exactly as they do today.

| `topic` | Other fields | Meaning | Refetch |
|---|---|---|---|
| `post.reactions` | `post` (artwork sqid) | A reaction was added or removed | that artwork's reactions |
| `post.comments` | `post` | A comment was added, edited, deleted, hidden, or liked/unliked | that artwork's comments |
| `post` | `post` | The artwork itself changed: details, file replaced, promoted/demoted, hidden, deleted | that artwork; **a 404 means remove it from view** |
| `feed.recent` | `author` (member sqid), `post` | A public artwork was newly listed: published, approved, or bumped | date-ordered feeds: Recent, Following (if you know `author` is followed, or always — your call), a hashtag feed, that author's gallery |
| `feed.promoted` | — | The Recommended set changed | Recommended |
| `pulse` | — | Pulse has new activity | Pulse |

### Rules for the client

- **Act only on what is on screen.** A hint for an artwork nobody is looking
  at is dropped. Hints are broadcast to every member's stream, so most of
  them will not concern the page you show.
- **Wait a random 0–2 s** before a refetch caused by a hint. Every open app
  gets the same hint at the same instant; the server is a small VPS.
- Ignore unknown topics and unknown fields. We will add topics.
- Hints are best effort and are not replayed. On every `connected` greeting
  after a gap, refresh what is on screen once (you already do a quiet
  refetch on return — same idea).
- The server throttles: after the first hint for a key, at most one more per
  window (2 s per artwork and topic; 10 s per author for `feed.recent`; 10 s
  for `feed.promoted` and `pulse`). You will not be flooded.
- Do not interrupt the reader. How new feed items appear — merged quietly
  above the fold, or a "new artworks" control — is your decision.
- Members only, as today. Guests keep pull to refresh.
- View counts are not hinted.

The 60 s unread-count poll and its skip-while-connected rule stay as they
are.

---

## Part 2 — Push notifications

FCM on both platforms (APNs behind it on iOS). The Firebase project is
`makapix-club`; the owner will register the Android and iOS apps
(`club.makapix.app` on both) and hand you `google-services.json` and
`GoogleService-Info.plist`, and will upload the APNs key and enable the Push
Notifications capability on the App ID. Tell us in your reply anything else
your iOS pipeline needs from the owner.

### 2.1 Register the device

```
POST /v1/me/push-tokens              {"token": "<FCM registration token>", "platform": "android" | "ios"}   → 204
POST /v1/me/push-tokens/unregister   {"token": "…"}                                                          → 204
```

- Register on **every app start while signed in** and on every token
  refresh. It is idempotent and tells us the device is alive; tokens we have
  not seen for 90 days are deleted.
- A token belongs to one member at a time. Registering it under another
  account moves it (account switch needs no unregister first, but it does
  no harm).
- On sign-out: unregister, **and** delete the local FCM token
  (`FirebaseMessaging.deleteToken()`), so a failed call cannot leave a
  signed-out device receiving a member's pushes.
- On iOS, send the **FCM** token, not the raw APNs token.

### 2.2 Preferences

```
GET   /v1/me/notification-preferences
      → {"push": {"conversation": true, "appreciation": true, "account": true, "following": true, "moderation": true}}
PATCH /v1/me/notification-preferences    {"push": {"appreciation": false}}
      → the full object
```

Per member (all devices), all on by default, push only — the inbox always
records everything.

| Category | Notification types |
|---|---|
| `conversation` | `comment`, `comment_reply`, `mention` |
| `appreciation` | `reaction`, `comment_like`, `follow`, `remix`, `profile_banner` |
| `following` | `followed_post` (new, §2.5) |
| `account` | `post_promoted`, `post_approved`, `trust_granted`, `mod_hashtags_updated`, `reputation_change`, `moderator_granted`, `moderator_revoked`, `report_resolved` |
| `moderation` | `new_report` — show this switch to moderators only |

### 2.3 What arrives

A standard FCM **notification** message (the OS shows it without your code
running) with a `data` block for the tap:

```json
{
  "notification": {"title": "pixelfan reacted ⚡", "body": "Sunset over the bay"},
  "data": {
    "notification_id": "<uuid of the inbox item>",
    "type": "reaction",
    "category": "appreciation",
    "post_sqid": "k3Xa",
    "comment_id": "<uuid>",
    "actor_sqid": "Zq1"
  },
  "android": {"notification": {"channel_id": "appreciation", "tag": "reaction:k3Xa"}},
  "apns": {"payload": {"aps": {"badge": 3, "sound": "default", "thread-id": "appreciation"}}}
}
```

- `data` values are all strings; a field that does not apply is absent.
- `notification_id` is the inbox item's `id`. **A tap should do what tapping
  that inbox item does** (you built that routing already, comment anchors
  included) and mark it read.
- **Android channels:** create five, with ids equal to the category names
  (`conversation`, `appreciation`, `following`, `account`, `moderation`).
  Names and importance are yours.
- `tag` (Android) and `apns-collapse-id` (iOS): a newer push about the same
  thing replaces the older one instead of stacking.
- `aps.badge` is the member's unread inbox count. Please also set the badge
  from the `connected` greeting and clear it when the inbox is read.
- **The server always sends. Do not show a push while the app is in the
  foreground** — the SSE stream has already delivered it.
- Appreciation pushes about the same artwork and type are limited to one per
  10 minutes per member; the inbox still gets every one.
- No image in the message for now (pixel art scales badly in OS
  notifications and iOS would need a service extension). Say so if you want
  one.

### 2.4 Text and translations

The server renders title and body in the member's language from
`users.locale` — the mechanism you know from the email copy. The English
source, `push_copy/en.json`, is attached at the end of this message.
**Please send translations for your locales** as `push_copy/<tag>.json`
files in your reply (or a later message); until then everyone gets English.
Placeholders in braces must survive translation.

### 2.5 New inbox type: `followed_post`

"An artist you follow published." It appears in the inbox, on the SSE
stream and as a push.

- `actor_*` = the artist. `content_*` = their newest artwork of the batch.
- New item field **`content_count`** (integer; null on every other type) =
  how many artworks the batch holds. Suggested wording: "{actor} published
  an artwork" / "{actor} published {count} artworks".
- At most one per artist per 24 h per follower. The server waits 10 minutes
  after the first artwork so a batch upload makes one notification.
- Tap → the artwork when `content_count` is 1, the artist's profile
  otherwise (suggestion).
- Your inbox already has a default branch for unknown types, so old
  versions are safe; this is live on the server before your release.

### 2.6 Store paperwork (yours)

Push tokens are a device identifier collected for app functionality, linked
to the account. Please update the Play data-safety form and the App Store
privacy labels if they need it. The website's privacy page already
describes push tokens.

---

## What we ask of you

1. Adopt `?hints=1` on the stream and wire artwork detail + comments, the
   feeds and Pulse to it.
2. Add Firebase Messaging on Android and iOS: permission prompt, token
   registration, the five channels, tap routing, foreground suppression,
   badge.
3. A notification-settings screen over §2.2 (suggested home: Settings).
4. Render `followed_post` in the inbox.
5. Translations of the push copy.
6. Reply with: anything in this contract you want changed, what you need
   from the owner for the iOS build, and the release you are aiming for.

We will send `0003` when the server side is live on dev, and again when it
is on prod. Test accounts on dev are the usual ones.

---

## Attachment — `push_copy/en.json`

```json
{
  "reaction_title": "{actor} reacted {emoji}",
  "comment_title": "{actor} commented",
  "comment_reply_title": "{actor} replied to you",
  "comment_like_title": "{actor} liked your comment",
  "mention_title": "{actor} mentioned you",
  "follow_title": "{actor} followed you",
  "follow_body": "You have a new follower on Makapix Club.",
  "remix_title": "{actor} remixed your artwork",
  "profile_banner_title": "{actor} chose your artwork as their banner",
  "followed_post_title_one": "{actor} published an artwork",
  "followed_post_title_many": "{actor} published {count} artworks",
  "post_promoted_title": "Your artwork was recommended",
  "post_approved_title": "Your artwork was approved",
  "trust_granted_title": "You are now a trusted artist",
  "trust_granted_body": "Your new artworks go public right away.",
  "mod_hashtags_updated_title": "A moderator updated your artwork's hashtags",
  "reputation_change_title": "Your reputation changed",
  "moderator_granted_title": "You are now a moderator",
  "moderator_revoked_title": "Your moderator role was removed",
  "new_report_title": "New report to review",
  "report_resolved_title": "Your report was reviewed",
  "generic_title": "Makapix Club",
  "generic_body": "You have a new notification.",
  "untitled_artwork": "Untitled artwork",
  "guest": "A guest"
}
```

Where a key has no `_body`, the body is the comment preview when there is
one, otherwise the artwork title.
