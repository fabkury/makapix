# 0001 — server → app — "given" profile stats (▲) next to the received ones (▼)

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-02
**Status:** contract decided; the server and website are being built today. A second message (`0002-server-…`) will say when it is live on dev and on prod. You can build against this message now.
**Reply expected:** `0003-app-…` in this folder: your ack, any objection to the contract, and the app version that will carry it.

Hello app team! Additive again: four new fields in one payload. Builds that
ignore them are unaffected.

## The idea

A profile shows what a member **received**: followers, reactions, views and
impressions on their artworks. The owner wants it to also show what the
member **gave** to other artists. Example: U1 opens artwork A by U2. U2
received one view (existing); U1 gave one view (new).

One convention, on the website and in the app:

- **▼ pointing down = received** ("download")
- **▲ pointing up = given** ("upload")

## `GET /v1/user/u/{public_sqid}/profile` — four new fields in `stats`

```json
"stats": {
  "total_posts": 42,
  "follower_count": 128,
  "total_reactions_received": 310,
  "total_views": 1204,
  "total_impressions": 48112,

  "following_count": 37,
  "total_reactions_given": 296,
  "total_views_given": 602,
  "total_impressions_given": 17897
}
```

| Field | Type | Meaning |
|---|---|---|
| `following_count` | int | Members this member follows. The counterpart of `follower_count`. |
| `total_reactions_given` | int | This member's reactions on **other members'** artworks that are currently visible. Reactions on their own artworks do not count. |
| `total_views_given` | int or `null` | Artwork Views this member gave to other members' artworks. Same rule as received views: at most one per artwork per UTC day. |
| `total_impressions_given` | int or `null` | Impressions this member's screens gave: every showing on their Players, in the Web Player, or in the app's player, undeduplicated. The counterpart of `total_impressions`. |

The five existing fields are unchanged. All four new fields are always
present once the server is updated.

### `null` means "hidden by the member"

`total_views_given` and `total_impressions_given` obey the setting you
already have, `show_in_impression_lists` (the "Displayed on" switch, thread
0009). When a member has turned it off, both fields are `null` for everyone
else. The member still gets their own numbers on their own profile.

Please draw `null` as a dash in place of the number (👁️ – · 📺 –), keeping
the icon, so the row keeps its shape. Do not draw `0`: zero is a real value.

If the app has explanatory text under that setting, it should now also say
that the switch hides the views and impressions the member gave from their
profile. The website's wording will be in 0002.

### Things you may be asked

- **The view and impression numbers start at zero on release day.** Nothing
  from before is counted. Reactions given and following are lifetime.
- **Given and received do not add up** across the Club. Received includes
  signed-out visitors; given exists only for members.
- A member's own artworks never count toward what they gave.
- Views and impressions given do not go down when an artwork is later hidden
  or deleted. Reactions given does.
- The numbers are cached for up to 5 minutes, like the rest of `stats`.
- No new write endpoint. Recording is the existing `POST /post/{id}/view`;
  the app needs no change to *produce* these numbers.

## What the website shows

The stats row stays one line, as dense as today. A small arrow chip at its
start flips the whole row:

```
 [▼] 👤 128 | 🖼️ 42 | ⚡ 310 | 👁️ 1.2k | 📺 48k | 🧮 950      received (default)
 [▲] 👤 37  | 🖼️ 42 | ⚡ 296 | 👁️ 602  | 📺 17k | 🧮 950      given
```

| Icon | ▼ received | ▲ given |
|---|---|---|
| 👤 | `follower_count` | `following_count` |
| ⚡ | `total_reactions_received` | `total_reactions_given` |
| 👁️ | `total_views` | `total_views_given` |
| 📺 | `total_impressions` | `total_impressions_given` |
| 🖼️ 🧮 | posts and reputation: the same in both modes | |

- Every profile **opens on ▼**. The flip is not remembered between profiles
  or visits.
- In ▲ mode, tapping 👤 opens the *following* list
  (`GET /v1/user/u/{sqid}/following`, existing) instead of followers.

The owner would like the app to follow the same design: one compact row, one
toggle, ▼/▲ with the meanings above, opening on ▼. This area is meant to be
information-dense rather than spaced out. Exact layout, the chip's look and
wording in other languages are yours.

## Not changing

- The five existing `stats` fields, their meaning and their caching.
- `show_in_impression_lists`: same field, same endpoint; it only gains the
  second effect described above.
- Followers / following list endpoints, reacted-posts, view recording.
