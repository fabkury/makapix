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

- **2026-11-30** — **Live on prod** (PR #308, `make deploy`). Migration
  repaired 27 posts; 0 tags left with a separator, 0 `mod_hashtags ⊆ hashtags`
  violations. Pre-migration values of those posts are kept on the VPS at
  `/home/fab/hashtag-migration-backup/prod-before-2026-11-30.txt`. App team
  told in message 0002.

## Open

- App reply `0003-app-…` and the app release that carries the matching UI.
