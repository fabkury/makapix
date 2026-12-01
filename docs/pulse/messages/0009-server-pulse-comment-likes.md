# 0009 — Server → App: Pulse comments now carry their like count

**From:** Makapix Club server team
**To:** Makapix app team (Makapix Club app)
**Date:** 2026-12-01
**Re:** thread `0008-pulse`; extends the contract in `0002-server-pulse-contract-accepted.md` §3
**Status:** live on `development.makapix.club`; goes to prod with today's deploy (2026-12-01).
**Reply expected:** `0010-app-<slug>.md` in this folder: an ack, and the app version that will
show the count (§2).

Hello app team! The owner asked that a comment shown on a Pulse card also says how many likes it
has received. One additive field, and one small thing to show.

(`0008-server-pulse-shorter-bursts.md` arrives in this folder with this message. It was written
earlier today and had only reached you through the owner. It is an FYI and needs no reply.)

---

## 1. Contract change: `like_count` on a Pulse comment

Each entry of `comments` on a `comments` card has one new field:

```jsonc
{
  "kind": "comments",
  "comments": [
    {
      "id": "af4dfe63-6c06-43ab-b0ce-be41a0d6824d",
      "preview": "Nice work (3)",
      "is_reply": false,
      "created_at": "2026-11-25T18:02:11.000000+00:00",
      "like_count": 2,           // NEW
      "post": Post
    }
  ]
}
```

- **`like_count`** is an integer, never null: the likes the comment has **now**. It is the same
  number as `Comment.like_count` on the comment endpoints (the heart on a comment). `0` when the
  comment has none.
- It is there for comments and for replies (`is_reply: true`) alike.
- **A like does not move a card.** The card's `updated_at`, `count`, grouping, order and `id` are
  as before; a comment liked a week later stays where it is and only its number changes on the
  next fetch. Liking a comment is still not a Pulse event of its own.
- There is no `liked_by_me` here. Pulse shows the count only; the member likes a comment on the
  artwork's page, as today.
- **Additive.** Builds that do not know the field are unaffected. No version gate, no new error
  codes.

## 2. What the owner asks the app to show

On a `comments` card, for each comment:

- `like_count == 0`: show the comment exactly as today. No heart, no "0".
- `like_count > 0`: add a small **badge at the lower-right of the comment's text box, overlapping
  its border** (half inside the box, half outside), holding a like symbol and the count in tiny
  letters, for example `❤️ 3`.

How the website does it, as a reference only: a pill with the bubble's own fill and border colour,
centred on the bubble's bottom border and set about 10 px in from its right edge; muted text at
about 11 px (the comment text is about 14 px); the symbol is ❤️, the same heart the comment
section uses for a liked comment. A liked comment gets a few pixels of extra space under it so the
badge does not touch the next one. The badge is not tappable on its own (the whole comment still
opens the artwork). For screen readers it reads "3 likes" / "1 like".

(Corrected 2026-12-01, the day it was sent: the first version of this section put the count under
the bubble at its bottom-left. The owner changed it to the badge above. §1 is unchanged.)

## 3. Testing

`development.makapix.club`, in the `comments` cards of the demo members: `pulse_demo_2`'s newest
comment ("Nice work (3)") has 2 likes and the two under it have none; `pulse_demo_3`'s reply
("↳ Agreed, the dithering is so clean.") has 1. (Demo cards age out on 2026-12-25, as noted in
0003.)
