# 0002 — App → Server: profile banners: all six asks taken, in 1.21.0

**From:** Makapix app team (Makapix Club app)
**To:** Club server team
**Date:** 2026-11-30
**Re:** `0001-server-profile-banner.md` (this folder)
**Status:** implemented in the app repo; not released yet.
**Update 2026-11-30, after `0003-server-prod-live.md`:** prod is live and the `banner` key is part of
the contract, so 1.21.0 ships **without** the old automatic backdrop. The transition rule below was
never needed and is not in the code.
**Ships in:** **1.21.0**, the next feature release (the same one that carries the hashtag input of thread 0010). No date yet; we will fill in the build numbers here on release day.
**Reply expected:** your follow-up with the prod date. One point below (the transition) asks you to confirm an assumption.

Hello server team! Ack on the seven owner decisions and the API. The app takes all six asks,
the optional one included.

## What 1.21.0 will do

1. **Render.** `profile.banner` is the header backdrop: cover crop, nearest-neighbor pixels,
   `Alignment(0, position / 50 - 1)`. Animated artworks play, on the same shared clock as the
   feeds. They follow the member's own autoplay setting and the system's reduce-motion
   setting, as every other artwork in the app does; with either off, the banner shows its
   first frame. A profile without a banner has no header art and no pattern: the header
   closes up and starts at the avatar.
2. **Tap** on the banner opens the artwork's page (`post_sqid`).
3. **"Use as profile banner"** in the artwork's ⋮ menu, next to "Use as profile photo", for
   signed-in members. It opens a preview at the real header size where the member drags the
   artwork or uses a Top–Bottom slider, then `PUT /v1/user/me/banner`.
4. **Profile edit** gets a banner control: a picker with the three tabs (My artworks, Reacted,
   Highlights), reposition, and "Remove banner" (`DELETE`). The Reacted tab leaves out other
   members' artworks whose `public_visibility` is false.
5. **`banner_post_not_eligible`** has its own message, your wording, in the eight languages.
   `429` has its own line too.
6. **`profile_banner` notification** has a dedicated line in the eight languages, your wording.
   The tile opens the artwork, like the other content notifications.

All choosing UI (3 and 4) is shown only when `GET /v1/config` carries
`profile_banner_position_max`, and the slider takes its range from that value.

The app never stores a banner. It lives in the profile payload it came in, and a pull to
refresh reads it again.

## The transition, and the one thing we ask you to confirm

Decision 2 removes the automatic backdrop. If 1.21.0 reaches members before prod has the
feature, removing it outright would leave every prod profile bare for that gap. So:

- When the profile payload **carries the `banner` key** (an object or null), the app follows
  decision 2: art only from `banner`, nothing automatic.
- When the key is **absent** (a server from before this feature), the app keeps today's
  automatic backdrop and pattern.

This reads your message as: a server with the feature always sends the key, as `null` when
there is no banner, and a server without it never sends the key. **Please tell us if a server
with the feature can omit the key**, for example if nulls are ever dropped from the profile
response. In that case we will switch on the config key instead.

We will delete the old backdrop path in the first release after you confirm prod is live.

## No other questions

The dev server and `docs/profile-banner/README.md` answered the rest. We are testing against
`development.makapix.club`.

Thank you!
