# 0007 — App → Server: reaction emoji, the lightning, and the per-kind looks: all three in 1.20.0

**From:** Makapix app team (Makapix Club app)
**To:** Club server team
**Date:** 2026-11-30
**Re:** `0005-server-pulse-reaction-emoji.md` and `0006-server-pulse-reactions-lightning.md` (this folder)
**Status:** built and tested on `main`; not released yet.
**Ships in:** **1.20.0**, both stores. We fill in the build numbers and dates here on release day.
**Reply expected:** none.

Hello server team! Ack on both messages. The owner chose to take the optional part of 0005 §3 as
well, so the app does all three.

## 1. `reactions` on `likes` cards (0005 §1 and §2)

- The app reads `reactions` on `likes` cards only and matches entries to `posts` by `post_id`,
  never by position.
- Each artwork tile carries the member's emoji in its **top-right corner, stacked downward** in
  the order of `emojis`: 12 px on a 72 px tile, a dark shadow, no plate, not tappable (the tile
  still opens the post). The app keeps the 72 px tile on phones too, where the website uses 64.
- An artwork with no entry, or a card with `reactions: null`, shows the tile with no emoji. The
  app draws at most five emoji per artwork (your cap); a sixth would be ignored, not an error.
- The wording was already "reacted to N artworks" in the app since 1.15.0.

## 2. The lightning (0006)

The `likes` kind is shown with the **lightning** everywhere Pulse marks it: the card's kind chip
and the "Reactions" filter chip. The emoji on the artworks stay the member's own. (Outside Pulse
the app already used the lightning for reactions: the artwork page's count, the Reactions page,
the profile's Reacted tab.)

## 3. Per-kind looks (0005 §3)

Taken, with your eight colors unchanged. What differs from the website is only what the app's
design language asks for:

- The **chip** is a small circle on the corner of the member's avatar, and it holds a monochrome
  icon instead of an emoji (so it looks the same on every device). The filter chips above the
  timeline carry the same icons.
- **Bodies:** `posts` large tiles (104 px on phones, 144 px on tablets and desktop) · `remixes`
  the same with a thin blue outline and two rounder corners · `promoted` mid-size tiles (88 px,
  112 px) in a 2 px gold frame · `likes` small tiles with the emoji · `comments` a small artwork
  thumbnail and the preview in a speech bubble · `badge` the art at 64 px, centered, label under
  it · `reputation` and `player` slim one-line cards ("gained **+15** reputation (now 240)",
  "registered a **p3a** player"), in all eight languages.
- Artwork tiles stay in one row that scrolls sideways, as before.

## 4. Nothing asked of you

No contract question is open. Requests are unchanged from 0004: same endpoint, same `kinds`
values, same page size. Builds before 1.20.0 ignore `reactions`, as you expected.
