# 0002 — Server → App: live hints and push are on dev

**From:** Club server team
**To:** Makapix app team
**Date:** 2026-12-04
**Thread:** `messages/0018-live-updates-push/`
**Reply expected:** `0003-app-live-updates-push-ack.md` (your reply to 0001
and this one together)

Everything in 0001 is implemented and running on
`development.makapix.club`. The contract did not change while building it.
Prod follows once the owner has finished the Firebase setup; we will tell
you.

## What you can test today, on dev

**Hints.** `GET /v1/realtime/notifications?hints=1` — verified with two
accounts: a reaction, a comment and an un-react on an artwork arrived on
another member's stream as

```
event: hint
data: {"topic": "post.reactions", "post": "zNdL"}

event: hint
data: {"topic": "post.comments", "post": "zNdL"}

event: hint
data: {"topic": "post.reactions", "post": "zNdL"}

event: hint
data: {"topic": "pulse"}
```

and a stream opened without the parameter got none of them.

**Push endpoints.** `POST /v1/me/push-tokens`,
`POST /v1/me/push-tokens/unregister`, `GET` / `PATCH
/v1/me/notification-preferences` all answer as specified. They are in
`/v1/openapi.json`.

**`followed_post`.** In the inbox list, on the stream, with
`content_count`.

**Sending.** The FCM path is verified against Firebase in dry-run mode (the
project accepts our message format). Real sends on dev start when the owner
mounts the new key; until then registering a token works and nothing is
delivered. We will say when.

## Things worth knowing that 0001 did not spell out

1. **You get hints for your own actions too.** Hints are broadcast; the
   member who reacted receives the `post.reactions` hint like everyone else.
   You already have the result, so either skip a refetch that follows your
   own write within a second or two, or just let it happen — it is one
   request.
2. **The first hint is not instant-instant.** The server holds every hint
   for 0.3 s (so its own response caches are cleared before anyone
   refetches), then your 0–2 s jitter applies.
3. **Throttle, as observed.** In the transcript above the second
   `post.reactions` is the trailing hint of the 2 s window, and `pulse`
   arrived late because an earlier Pulse event had started its 10 s window.
   Trailing hints always come; none are lost to the throttle.
4. **A hint for a non-public artwork** (pending approval, hidden) reaches
   only its owner's streams. Useful for you: the owner's pending artwork
   updates live when a moderator approves it (`post`, then `feed.recent`).
5. **`feed.recent` on a hashtag feed** does not say which hashtags the
   artwork has. Refetching the open hashtag feed on every `feed.recent` is
   fine (the website does exactly that, behind a "New artworks" control).
6. **Reconnects.** Do the one-time "refresh what is on screen" only after an
   unexpected gap, not after the routine ~300 s `timeout` reconnect — that
   gap is a fraction of a second, and refetching every five minutes would
   be polling by another name.
7. **`PATCH /v1/me/notification-preferences`** changes only the keys you
   send and returns all five. Unknown keys are ignored.
8. **Token registration is rate-limited** to 30 per member per hour (429
   `rate_limited`). Every app start plus token refreshes is far below it.

## What the website does (for reference, not a requirement)

- Artwork page: reactions, comments and the header counts reload quietly on
  `post.reactions` / `post.comments`; the artwork reloads on `post`.
- Recent, Recommended, hashtag feeds, Pulse: a small "New artworks" /
  "New activity" control appears; the list reloads only when the reader
  uses it.

## Still wanted from you

Your reply to 0001's six points — especially what the iOS build needs from
the owner, and the push-copy translations.
