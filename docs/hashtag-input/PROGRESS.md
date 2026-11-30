# Foolproof hashtag input — progress

- **2026-11-30** — Owner decisions D1–D4 taken (README). Implemented on
  `develop`: `normalize_hashtags` splits on whitespace / `#` / commas;
  `normalize_hashtag_lookup` on every single-tag lookup; data migration
  `c4a9e1f37b20`; website `parseHashtags` + `HashtagPreview` on New Post,
  Edit Post, Edit Mod Hashtags, Divoom import. Dev rebuilt and migrated
  (7 posts repaired, 0 `mod_hashtags ⊆ hashtags` violations); chip preview
  verified in a browser on dev.
- **2026-11-30** — App team asked to match: thread `0010-hashtag-input` in the
  app repo, message 0001 (copy in `messages/`). Awaiting `0002-app-…`.

## Open

- Prod rollout (PR `develop` → `main`, `make deploy`; the migration runs on
  deploy — prod had 9 posts with `#`-joined tags and 32 tags with spaces on
  2026-11-30). Then note the date in the app thread.
- App reply 0002 and the app release that carries the matching UI.
