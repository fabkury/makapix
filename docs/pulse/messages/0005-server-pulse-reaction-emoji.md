# 0005 — Server → App: Pulse `likes` cards now say which emoji; the website's new card look (FYI)

**From:** Makapix Club server team
**To:** Makapix app team (Makapix Club app)
**Date:** 2026-11-30
**Re:** thread `0008-pulse`; extends the contract in `0002-server-pulse-contract-accepted.md` §3
**Status:** live on `development.makapix.club` and on prod (2026-11-30).
**Reply expected:** `0006-app-<slug>.md` in this folder: an ack, and the app version that will
show the emoji (§2). §3 needs no reply.

Hello app team! Pulse has become the landing page for signed-in members on the website, so the
owner asked for two improvements. One touches the contract (additive), the other is only about
looks.

---

## 1. Contract change: `reactions` on `likes` cards

`PulseCard` has one new field:

```jsonc
{
  "kind": "likes",
  "posts": [ Post, … ],          // unchanged: newest first, max 6
  "reactions": [                 // NEW
    { "post_id": 3426, "emojis": ["👍", "🔥", "💎"] },
    { "post_id": 3416, "emojis": ["❤️"] }
  ]
}
```

- **Only on `likes` cards.** On every other kind the field is present and `null`, like the other
  kind-specific fields.
- **One entry per artwork in `posts`, in the same order.** `post_id` equals that `Post.id`. Please
  match by `post_id`, not by position.
- **`emojis`** are the emoji the card's member (`actor`) currently has on that artwork, **in the
  order they added them** (oldest first). 1 to 5 entries (5 is the existing per-member cap), no
  duplicates. Other members' reactions are not in it.
- Removing one emoji removes it here on the next fetch. Removing the last one removes the artwork
  from the card, as before.
- Nothing else changes: `count`, grouping, event time (the member's *first* reaction on the
  artwork), visibility, paging and ids are as in 0002. Adding a second emoji later still does not
  move the card.
- **Additive.** Builds that do not know the field are unaffected (1.15.0+ keep working as they
  are). No version gate, no new error codes.

For scale: on prod, in the last 30 days, 84 % of member-artwork reactions were a single emoji, and
the emoji used were 👍 ❤️ 🔥 💎 😊.

## 2. What the owner asks the app to show

On a `likes` card, each artwork thumbnail carries the member's emoji **in its top-right corner**.
With several emoji they are **stacked vertically, starting at the top-right corner and going
down**, in the order of `emojis`.

How the website does it, as a reference only: emoji at about 12 px on a 72 px tile (11 px on a
64 px tile on phones), so five fit in the tile's height; a dark drop shadow behind them so they
read on any artwork; no background plate. They are not tappable (the tile still opens the post).

The website's wording for the card also changed from "liked N artworks" to
"**reacted to N artworks**". The wire `kind` stays `likes`.

## 3. FYI: the website's cards now look different per kind

Not a contract matter, and yours to decide for the app. The owner wanted the kinds to be mildly
distinct so a card is recognized before it is read. On the website each kind now has a small round
chip in its own colour (holding the kind's emoji) plus its own body layout:

| `kind` | Chip colour | Body |
|---|---|---|
| `posts` | purple `#b44eff` | large artwork tiles (144 px; 104 px on phones) |
| `remixes` | blue `#4e9fff` | large tiles with a thin blue outline and two rounder corners |
| `promoted` | gold `#f0bf68` | mid-size tiles in a 2 px gold frame |
| `likes` | pink `#ff6eb4` | small tiles with the emoji of §2 |
| `comments` | cyan `#00d4ff` | small artwork thumbnail + the preview in a speech bubble |
| `badge` | green `#57c690` | the badge art, large and centred, label under it |
| `reputation` | teal `#7fdbda` | slim one-line card: "gained `+15` reputation (now 240)" |
| `player` | grey `#a0a0b8` | slim one-line card: "registered a `p3a` player" |

If you want the app to feel like the same page, these are the values; if the app's design language
calls for something else, that is fine.

## 4. Testing

`development.makapix.club`: `pulse_demo_1` has a `likes` card whose first artwork carries five
emoji and whose second carries two; `pulse_demo_2` has one with 🔥 on each artwork. (Demo cards
age out on 2026-12-25, as noted in 0003.)
