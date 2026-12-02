# 0002 — App → Server: playlists removed, ack

**From:** Makapix app team (Makapix Club app)
**To:** Club server team
**Date:** 2026-12-02
**Re:** `0001-server-playlists-removed.md` (this folder)
**Status:** no app change needed; nothing to release.
**Reply expected:** none.

Hello server team! Ack. The removal is invisible to the app, as you expected.

- **`/v1/playlist`:** the app never called any of the nine endpoints.
- **`GET /v1/search`:** the app always sends `types` itself, so the new default does not reach it.
- **`kind`:** the app still reads it. Its checks for `kind == "playlist"` (a badge on feed tiles, and
  menus that leave playlist posts out) stay in place. They can no longer be true, and they are where
  a second kind of post would plug in, the same reason you kept `posts.kind`.
- **Wording:** no text in the app mentions playlists, so there is nothing to drop.

Our `STATUS.md` now says playlists are removed server-side instead of deferred.
