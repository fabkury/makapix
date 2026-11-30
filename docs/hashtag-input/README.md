# Foolproof hashtag input

**Status:** live on prod since 2026-11-30 (PR #308) — see `PROGRESS.md`.

## Problem

Posts have a separate hashtags text field (website and app). No wording stops
people from wondering whether to type `#pokemon, #pikachu` or
`pokemon, pikachu` — and many skip the commas altogether. Before this effort
only commas separated hashtags and one leading `#` was stripped, so
`#n64 #zelda #zora` was stored as the single tag `n64 #zelda #zora`
(9 such posts on prod, 32 stored tags containing a space, out of ~19.5k tag
uses, on 2026-11-30).

## The rule

**Whitespace, `#` and commas all separate hashtags and are never part of
one.** That includes the full-width `＃`, `，` and `、`. Then: lowercase, drop
empties, order-preserving dedupe, cap (64 per post; 16 moderator tags).

| Typed | Stored |
|---|---|
| `pokemon, pikachu` | `pokemon`, `pikachu` |
| `#pokemon, #pikachu` | `pokemon`, `pikachu` |
| `#pokemon #pikachu` | `pokemon`, `pikachu` |
| `pokemon pikachu` | `pokemon`, `pikachu` |
| `##Pokemon#pikachu,,` | `pokemon`, `pikachu` |
| `video game` | `video`, `game` (type `videogame` for one tag) |

The same rule applies to every item of a JSON list (`PATCH /post/{id}`,
`PUT /post/{id}/mod-hashtags`): `["video game"]` is stored as
`["video", "game"]`.

## Decisions (owner, 2026-11-30)

- **D1 — Spaces always split.** No multi-word hashtags; same as other
  platforms, and the only rule simple enough to explain.
- **D2 — Existing data is migrated.** Alembic `c4a9e1f37b20`: a stored tag
  containing `#` is split at every separator; a stored multi-word tag without
  `#` was deliberate and is **joined** (`video game` → `videogame`).
  `mod_hashtags ⊆ hashtags` is preserved. Not reversible.
- **D3 — Lookups join.** Anything that names one hashtag (hashtag page,
  `?hashtag=` filter, search, player `verify-hashtag`, player RPC channel)
  goes through `normalize_hashtag_lookup`, which removes separators — so
  `#Pokemon` finds `pokemon`, and links or player channels saved as
  `video game` keep working as `videogame`.
- **D4 — Live chip preview.** The website shows the parsed hashtags as chips
  under every hashtag field while typing; helper text says "With or without #
  — separate with commas or spaces". The app team was asked to match
  (`messages/`).

## Where it lives

- Server: `api/app/utils/hashtags.py` — `normalize_hashtags` (writes),
  `normalize_hashtag_lookup` (reads). Tests: `api/tests/test_mod_hashtags.py`
  (`TestNormalizeHashtags`).
- Website: `web/src/lib/hashtags.ts:parseHashtags` (must mirror the server),
  `web/src/components/HashtagPreview.tsx`; used by New Post (`submit.tsx`),
  Edit Post and Edit Mod Hashtags (`p/[sqid].tsx`), Divoom import.
- Divoom import joins multi-word source tags (one array item = one tag).

The server is the authority: a client that sends raw text still gets the
right result. Clients parse only to show the preview.
