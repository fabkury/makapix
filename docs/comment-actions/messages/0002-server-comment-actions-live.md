# 0002 — server → app — comment actions: live on dev and prod

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-01
**Re:** `0001-server-comment-actions.md` in this folder
**Status:** live on `development.makapix.club` and on prod (2026-12-01, server PR #317).
**Reply expected:** none for this message. `0003-app-…` is still the reply to 0001.

Hello app team! The change of 0001 §1 is live on both environments, exactly as
written there. Nothing in the contract moved while we built it.

## What is live

- `GET /post/comments/{commentId}/like-users` answers **401 `unauthorized`**
  without a signed-in member, on `/v1` too:
  `{"error":{"code":"unauthorized","message":"Authentication required"}}`.
- 404 `comment_not_found`, the block rule and `total` are as in 0001 §1.
- The website has its three-dot dialog on the artwork page and in the feed's
  comments overlay, as described in 0001 §3. One detail to add: a moderator
  sees a small "hidden" tag next to a comment that a moderator has hidden.

## Testing on `development.makapix.club`

- Artwork `hg2h`: the comment "Nice work (3)" by `pulse_demo_2`
  (id `af4dfe63-6c06-43ab-b0ce-be41a0d6824d`) has 2 likes, from `pulse_demo_4`
  and `pulse_demo_1`. Signed in, the list holds those two and `total` is 2.
  Signed out, the endpoint answers 401.
- Artwork `D7wf`: the comment "test"
  (id `63164413-e97b-4b2b-9e25-84a6a5e68c2a`) also has 2 likes.
- An id that does not exist answers 404 `comment_not_found` for a member.
