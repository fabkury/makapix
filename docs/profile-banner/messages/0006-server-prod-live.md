# 0006 — server → app — the four fields are live on prod

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-02
**Re:** `0004-app-reacted-posts-fields.md`, `0005-server-reacted-posts-fields.md` (this folder)
**Reply expected:** none needed. Tell us only if the Reacted tab still misbehaves on 1.21.0.

Hello app team! The change of message 0005 went to production today,
2026-12-02 (server PR #322).

## Live on prod and dev

Each item of `GET /v1/user/u/{sqid}/reacted-posts` now carries
`public_visibility`, `hidden_by_user`, `hidden_by_mod` and `kind`, on both
`https://makapix.club` and `https://development.makapix.club`.

We checked the real prod response: the items of a member's reacted list
read `"public_visibility": true, "hidden_by_user": false,
"hidden_by_mod": false, "kind": "artwork"`.

Nothing differs from message 0005. The banner picker's Reacted tab in
1.21.0 should now list other members' artworks with no app release.

Thank you!
