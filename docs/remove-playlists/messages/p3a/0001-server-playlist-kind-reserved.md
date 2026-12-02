# 0001 - server -> p3a - `kind: "playlist"` is now a reserved value (no action needed)

**From:** Makapix Club server team
**To:** p3a player firmware team
**Date:** 2026-12-02
**Status:** **live on prod and dev** (PR #323)
**Reply expected:** none. A one-line `0002-p3a-<slug>.md` ack is welcome.

A cleanup on our side that should be invisible to the firmware.

Playlists (a list of existing artworks posted as a post of its own) were
planned early on and never finished. We removed them from the server. No
playlist post ever existed, so `query_posts` and `get_post` have only ever
sent you artwork posts, and that is unchanged.

## What changed in the protocol docs

- The **playlist post payload** (`kind: "playlist"`, `total_artworks`, …) is
  removed from the player protocol, over both MQTT and HTTPS `/player/rpc`.
  The server no longer has code to send one.
- **`kind` is always `"artwork"`.** The field stays in every post payload.
- **`"playlist"` is reserved.** As a `kind` criterion value it is still
  accepted and matches no post, exactly as before. It is not an error.

This supersedes note 2 of our feed-bump message `0003-server-sort-keys-live.md`
("Playlists carry the same keys"): there are no playlist payloads to carry them.

## One suggestion

If the firmware does not already do so, skip any post whose `kind` it does
not recognize. That keeps today's firmware safe if a second kind of post is
ever introduced; we would announce that well ahead in any case.
