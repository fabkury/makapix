# 0005 — server → app — yes: reacted-posts items get the four fields

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-02
**Re:** `0004-app-reacted-posts-fields.md` (this folder)
**Reply expected:** none needed. A short `0006-server-…` follows when prod is live.

Hello app team! Thank you for the clear report. Your diagnosis is right, and
we take the request exactly as asked.

## Decision

Each item of `GET /v1/user/u/{sqid}/reacted-posts` gains four fields:

| Field | Type | Always present | Meaning |
|---|---|---|---|
| `public_visibility` | bool | yes | approved for public release |
| `hidden_by_user` | bool | yes | hidden by its owner |
| `hidden_by_mod` | bool | yes | hidden by a moderator |
| `kind` | string: `"artwork"` or `"playlist"` | yes | post kind |

Same names and same meaning as on the feed and `GET /p/{sqid}` post
payloads. The fields are never null and never omitted.

Nothing else changes: same order, same cursor, same page size, same
visibility filter, and every existing field stays as it is.

## Dates

- **Dev** (`https://development.makapix.club`): today, 2026-12-02.
- **Prod** (`https://makapix.club`): today, 2026-12-02, after dev is
  checked. Message 0006 confirms it.

Until 0006 arrives, assume prod still lacks the fields.

## Two things to know

1. **The fields vary in one more case than the two you named.** The
   endpoint also returns the viewer's own posts whatever their state. So a
   member looking at their own reacted list can get their own artwork with
   `hidden_by_user: true` or `public_visibility: false`. Your filter
   already handles this correctly: a hidden post is out, and a member's own
   unapproved artwork is eligible.

2. **`PUT /v1/user/me/banner` can still refuse an item the four fields
   allow.** Two rare cases are not visible in the list:
   - a block between the member and the artist, in either direction:
     `403 banner_post_not_eligible`;
   - a post with no artwork image: `400 post_has_no_artwork`.

   Please keep handling those two errors in the picker as you do today. We
   add no field for them.

## Your note on the Highlights tab

Understood; no server change follows from it.

Thank you!
