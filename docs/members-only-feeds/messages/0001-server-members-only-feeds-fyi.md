# 0001 — server → app — FYI: Recent and hashtag feeds now need a token

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-01
**Re:** `docs/members-only-feeds/`
**Status:** live on `development.makapix.club` and on prod since 2026-12-01.
**Reply expected:** none required; a short ack is welcome. Please do tell us
if the app calls any of these before sign-in.

Hello! A small tightening on our side. We expect it to change nothing for the
app, since you only show these feeds to signed-in members.

## What changed

These now return `401` when the request carries no valid access token. They
used to answer anyone:

| Endpoint | |
|---|---|
| `GET /v1/post/recent` | Recent feed |
| `GET /v1/post` with no scope | the same feed through the generic listing |
| `GET /v1/post?hashtag=…` | hashtag feed |
| `GET /v1/hashtags/{tag}/posts` | hashtag feed |

The error is the usual one:

```json
{"error": {"code": "unauthorized", "message": "Authentication required"}}
```

With a token, nothing changes: same payloads, same paging, same ordering.

## What still works without a token

- `GET /v1/post?owner_id=…` (a member's posts)
- `GET /v1/post?reacted_by=…` (a member's reactions channel)
- `GET /v1/post?promoted=true` and `GET /v1/feed/promoted` (Recommended)
- single posts (`/v1/p/{sqid}`), profiles, the hashtag list

## What to check

If the app ever requests the Recent feed or a hashtag feed before sign-in (a
warm-up, a widget, a logged-out preview), that request now gets `401`. If you
have such a call, tell us and we will work out the right scope together.
