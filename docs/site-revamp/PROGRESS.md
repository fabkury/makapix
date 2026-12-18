# Progress

- **2026-12-16** Scaling rule live on production (PR #336).
- **2026-12-16** Prototype approved over four rounds. The full website is built and running on development. Not on production.
- **2026-12-16** First polish round on development: smaller overlay, round avatars, even header spacing, taglines off the profile, the bio band, whole-pixel banners.
- **2026-12-16** `/size_rules` compares the sizes in pictures (`components/SizeFigures.tsx`), the squares filled with the newest Recommended artwork of each size.
- **2026-12-16** "Guides" in the header leads to `/guide`, with a door to each guide; each guide has a switch to the other. The maker guide says a little more, checked against `docs/player/`.
- **2026-12-18** Live on production (PR #337). Gate: `make check-full` and `make e2e` (130 browser tests, Chromium) passed.

## Open

- Should only artworks marked "original" by a moderator reach the front page? The pool holds many game and comic characters.
- Pulse has no drawn button yet; it uses an emoji.
- Not checked in Safari or Firefox.
