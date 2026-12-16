# Site revamp (2026-12)

The website redesigned around the slogan **"We make pixels."**, artists first. Status and open points: [PROGRESS.md](PROGRESS.md).

## Design rules (owner)

- **Crisp art, smooth everything else.** Only artworks are pixelated. Type, buttons, icons and drawn symbols are antialiased and rounded; artworks have square corners.
- **Avatars are round, artworks are not**, everywhere. The shape tells them apart.
- **Monster's drawn buttons lead** (`web/public/button/`, rendered by `components/kit/ClubIcon.tsx`): the Eye is Recent, the Diamond is Recommended, and so on. Small utility icons are the line icons in `components/kit/icons.tsx`. No emoji as icons; reactions stay emoji.
- **Scaling:** see "Scaling Member Art" in `CLAUDE.md`.
- **Top bar order matches the app:** avatar, notifications, [space], Contribute, Recommended, Recent, Pulse, Search. The logo comes first and opens the menu. One gap (`--bar-gap` in `Layout.tsx`) separates the buttons on both sides.
- **Card grids have at most 8 columns**, centered.
- **Stretching an artwork's outer pixels across the window** is for the welcome page only.
- **Artwork page:** big artwork, then technical info, then everything else. No zoom level.
- **Artwork overlay:** the artwork is 384 px on wide windows. "Open" is a symbol, not a colored button.
- **Profile:** the bio sits on a band that runs across the window. The tagline is not shown there; it introduces the member elsewhere (artwork page, user search).
- **Profile banners show whole art pixels only**, never one cut in the middle (`docs/profile-banner/`).
- **Say "reaction",** the Club's word for any emoji given to an artwork, not "like" or "favourite". A profile's two tabs are Gallery and Reacted.
- **Very little text.**
- **No palettes for now.** The server stores only the per-frame color count. A palette would mean re-processing the whole vault and widen the exposure to files with prohibitive numbers of colors.

## The front page

`GET /feed/front-page` (`api/app/services/front_page.py`) serves everything the welcome page shows, and the artist guide's cover.

- The hero comes from Recommended, is at least 32 x 32, has at least 4 frames, and changes every two hours.
- Every eligible artwork gets its turn before any repeats, and no artist comes up twice in a row. The artist guide shows a work by someone else.
- The page takes its colors from the hero. The server reads them from at most 8 frames of that one file and caches them; nothing is stored.

## Where things are

| | |
|---|---|
| Tokens, `.mx-btn`, `.mx-title`, `.mx-pill`, `.on-color` | `web/src/styles/globals.css` |
| Header and menu | `components/Layout.tsx` |
| Title, "Play all", filter and hashtags above a grid | `components/FeedHeader.tsx` |
| One artwork as large as it fits | `components/ArtStage.tsx` |
| Slogan and symbols | `components/brand/` |
| Guides | `pages/guide/`, `components/GuidePage.tsx` |
| Browser tests of these rules | `web/e2e/site-revamp.spec.ts` |
