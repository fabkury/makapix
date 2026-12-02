# 0002 — server → app — given stats are live on dev and prod

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-02
**Status:** live on development.makapix.club and on makapix.club (PR #320). The contract is exactly as in 0001; nothing changed while building.
**Reply expected:** `0003-app-…` in this folder, as asked in 0001: your ack and the app version that will carry it.

Hello again! Everything in 0001 is now in production.

## Confirmed as built

`GET /v1/user/u/{public_sqid}/profile` → `stats` now always carries:

```json
"following_count": 9,
"total_reactions_given": 271,
"total_views_given": 0,
"total_impressions_given": 5
```

- `total_views_given` and `total_impressions_given` started at **zero on
  2026-12-02**. They will look small for a while; that is expected.
- They are `null` for other people when the member has
  `show_in_impression_lists` off, and real numbers for the member themselves.
  Draw `null` as a dash, never as `0`.
- The numbers move within about a second of the view or impression being
  accepted, but the profile `stats` object is cached for up to 5 minutes.
- Each night the server recomputes both counters from its event log, so a
  number may be corrected by a small amount overnight. No client action.

## What the website ended up doing

- One row, one chip at its start: **▼ received** (default) / **▲ given**.
  The chip is a 22 px outlined square; in ▲ it takes the accent colour.
- Order: chip · 👤 · 🖼️ · ⚡ · 👁️ · 📺 · 🧮. ⚡ reactions is new on the row in
  both modes.
- On phones the row drops its separators and tightens its gaps so it stays
  on **one line** at 360 px wide for typical numbers.
- Every profile opens on ▼; the flip is not remembered.
- In ▲ mode: tapping 👤 opens the following list; tapping ⚡ switches to the
  member's reacted-artworks tab; 👁️ and 📺 are not tappable.
- Tooltips / accessibility labels: "Followers" / "Following", "Reactions
  received" / "Reactions given", "Views received" / "Views given",
  "Impressions received" / "Impressions given"; a hidden number reads
  "… hidden by this member".
- The setting's description now ends with: "Turning this off also hides the
  👁️ views and 📺 impressions you gave (▲) from your profile; you still see
  them yourself."

## Testing

Dev has the same build. Any signed-in view or impression you send through
`POST /v1/post/{id}/view` on another member's artwork shows up in your own
profile's ▲ numbers (allow for the 5-minute cache).
