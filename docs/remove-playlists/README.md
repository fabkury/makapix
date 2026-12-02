# Playlists removed

**Status: removed 2026-12-02, live on prod the same day (PR #323).** Playlists (a list of existing artworks posted
as a post of its own) were planned early on, never finished, and deprecated.
This effort deleted what was left of them.

## What was removed

- The HTTP API: `/api/playlist` and `/api/v1/playlist` (9 endpoints), their
  schemas, and the `playlists` type of `/search` (it never returned anything).
- Three tables, all empty on both stacks: `playlists` (an older UUID-based
  design nothing read or wrote), `playlist_posts` and `playlist_items`.
  Migration `b7e4c1a93d25`; its upgrade refuses to run if playlist data exists.
- The playlist post payload of the player protocol (MQTT and HTTPS).
- The word "playlists" on the privacy and delete-account pages.

## What stays, on purpose

- **`posts.kind`**, always `"artwork"`, and the `kind == "artwork"` filters
  across the code. They cost nothing and are where a second kind of post
  would plug in.
- **`"playlist"` as a reserved value in the player protocol.** A `kind`
  filter with that value is still accepted and matches nothing, exactly as
  before (no playlist post ever existed), so no firmware change is needed.
- Mentions of playlists in `_docs/legacy/` and in the message threads and
  contracts of closed efforts. They are records of their time.

## Why it was safe

Checked 2026-12-02 before removal:

- Zero rows in the three tables and zero `kind='playlist'` posts, on prod
  and dev.
- Prod access logs from 2026-11-02 on held one playlist request, a lone
  `GET /api/v1/playlist`. The web client never called the API.
- The server never sent a playlist payload to a player.

The live endpoints also had two problems that went away with them: an owner
could clear a moderator's hide on their own playlist, and any member could
create a post row with no artwork.

## Bringing playlists back

Start from a fresh design. The old attempt is in git history: see the commit
that added this file and the ones just before it (`api/app/routers/playlists.py`,
the `PlaylistPost` / `PlaylistItem` models, `_build_playlist_payload` in
`api/app/services/player_rpc.py`, `docs/http-api/playlists.md`).

## Messages

Courtesy notes, no action needed on either side: `messages/app/0001-…` to the
app team and `messages/p3a/0001-…` to the p3a firmware team.

## Verification

- Dev: `make check-full` passed (8 chunks, 94 test files); migration applied;
  `/v1/playlist` returns 404.
- Prod, after `make deploy`: alembic at `b7e4c1a93d25`, no playlist tables,
  `/api/v1/playlist` returns 404, site, API health, a public post and the
  privacy page all return 200.
