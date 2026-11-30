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

## Open

- Prod rollout (PR `develop` → `main`, `make deploy`), then tell the app team.
- App reply `0002-app-…` and the app release that carries it.
