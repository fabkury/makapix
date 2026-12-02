# Profile banners — progress

- **2026-11-30** — Owner decisions B1–B9 taken (README). Implemented on
  `develop`: `users.banner_post_id` / `banner_position` (migration
  `e5b1c7a93d42`), `PUT`/`DELETE /user/me/banner`, `banner` on the profile
  payload, `profile_banner` notification, `profile_banner_position_max` on
  `/config`. Website: banner on the profile header, "Use as profile banner"
  on the artwork page and the artwork overlay, picker + reposition + remove
  in profile edit.
- **2026-11-30** — App team asked to match: thread `0011-profile-banner` in
  the app repo, message 0001 (copy in `messages/`). Awaiting `0002-app-…`.

- **2026-11-30** — App reply 0002: all six asks accepted, shipping in app
  1.21.0 (same release as the hashtag input). The app keeps its old backdrop
  only when the profile payload has no `banner` key.
- **2026-11-30** — **Live on prod** (PR #309, `make deploy`, migration
  `e5b1c7a93d42` applied). Checked on prod: `/v1/config` carries
  `profile_banner_position_max`, the profile payload carries `banner` (null
  without a banner), `PUT /v1/user/me/banner` answers 401 unauthenticated.
  No banner was set on prod during the check. App team told in message 0003,
  which also confirms the `banner` key is always present.

- **2026-12-02** — App message 0004: the banner picker's Reacted tab on
  1.21.0 drops every artwork that is not the member's own, because
  `reacted-posts` items lack `public_visibility`, `hidden_by_user`,
  `hidden_by_mod` and `kind`. Accepted as asked in message 0005 (dev and
  prod promised for the same day; no app release needed).
- **2026-12-02** — **Fields live on prod** (PR #322, `make deploy`, no
  migration). Checked on prod: `reacted-posts` items carry all four
  fields. App team told in message 0006.

## Open

- App release 1.21.0 (build numbers to be added to their 0002).
- Contract note: the profile payload must keep sending `banner: null`; the
  app's transition logic keys on the presence of the key.
