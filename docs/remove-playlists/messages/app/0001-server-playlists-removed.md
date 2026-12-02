# 0001 — server → app — playlists are gone from the API (no action needed)

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-02
**Status:** **live on prod and dev** (PR #323)
**Reply expected:** none, unless the app uses something listed below. A one-line `0002-app-…` ack is welcome.

Hello app team! A cleanup, not a feature. Playlists (a list of existing
artworks posted as a post of its own) were planned early on, never finished,
and are now removed from the server. As far as we can tell the app never
used any of it, so this should be invisible to you.

## What changed

- **`/v1/playlist` is gone**: all nine endpoints (`GET`/`POST /v1/playlist`,
  `GET`/`PATCH`/`DELETE /v1/playlist/{id}`, `POST /v1/playlist/{id}/undelete`,
  `POST`/`DELETE /v1/playlist/{id}/hide`) now return 404. They are no longer
  in `openapi.json`, along with the `Playlist`, `PlaylistCreate`,
  `PlaylistUpdate` and `SearchResultPlaylist` schemas.
- **`GET /v1/search`**: the default of `types` is now `users`, `posts`
  (it was `users`, `posts`, `playlists`). The `playlists` type never returned
  anything. Sending `types=playlists` is still accepted and still returns
  nothing.

## What did not change

- **`kind` on posts** stays in every payload that has it, and is always
  `"artwork"`. No playlist post ever existed on prod.
- Every contract that says "playlist posts → 404" (mkpx, mod hashtags, avatar
  from post, profile banner) still holds as written: the case simply cannot
  occur.

## Website wording

The privacy and delete-account pages no longer mention playlists; the privacy
page's effective date is now December 2, 2026. If the app shows its own copy
of that wording, you may want to drop the word there too.
