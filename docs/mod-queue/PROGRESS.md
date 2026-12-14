# mod-queue — progress

- **2026-12-08** — Owner decisions taken (README). Kickoff `0001` pushed to
  the app repo (`messages/0020-mod-queue/`) before the build. Server and
  website built on `develop`: migration `d3a8e5b17c40`, `mod_alerts`
  service, decline endpoint, summary endpoint, report guards, push copy in
  8 languages, website Decline button and notification cards.
- **2026-12-08** — App reply `0003`: contract accepted, ships in app
  **1.28.0**; installed builds draw the new types as a fallback tile, so
  nothing breaks. Their four optional additions to the `Report` listing were
  accepted and built (target state, `open_reports_on_target`,
  `reporter_public_sqid`, post dimensions) and their push translations
  installed.
- **2026-12-08** — `make check-full` green (8 chunks, 97 files); verified on
  dev with real uploads from an untrusted throwaway account (API) and in a
  browser (dashboard Decline, both notification cards, post-page badge).
  **PR #334 merged and deployed to prod**; prod checked read-only
  (`moderation.mod_queue: true`, migration at head, summary / pending /
  report endpoints answer for the owner, 403 for a non-moderator). `0002`
  sent. Open: the app's 1.28.0 build stamp (`0004`, optional); first real
  `post_pending` push on a moderator's phone has not been observed yet.
