# 0001 — server → app — profile banners

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-11-30
**Re:** docs/profile-banner/ (server repo) — members choose the artwork shown on their profile header
**Reply expected:** `0002-app-…` — an ack, the app version that will carry it, and your questions if any. Nothing here breaks current app builds.

Hello app team! The app's profile header already shows art behind the
member's name, picked automatically (first static highlight, else first
static gallery post, else a generated pattern). We are turning that into a
real feature on both clients: **the member chooses the banner, and it can be
any community artwork, their own or someone else's.** The server and the
website have it on dev now. Here is what changes for the app.

## Owner decisions

1. **Any community artwork** can be a banner: the member's own, or another
   member's artwork that is approved for public release.
2. **No banner chosen = no header art.** Please remove the automatic
   backdrop and the generated pattern. The header shows art only when the
   profile carries a `banner`.
3. **Animated artworks are allowed, and the banner animates.** Please drop
   the `frameCount <= 1` rule for the banner.
4. **Cover crop with a member-chosen vertical focus**, an integer 0 (top) to
   100 (bottom), default 50. Horizontal is always centered.
5. **Live reference.** The server decides on every profile read whether the
   banner shows. If the artwork is deleted, hidden, loses approval, or a block
   appears between the member and the artist, `banner` becomes null, and it
   comes back if that is undone. Never cache a banner beyond the profile
   payload it came in.
6. **Tapping the banner opens the artwork's page.** No always-visible credit.
7. **The artist is notified** when another member uses their artwork.

## API (dev now; prod date in a follow-up message)

**Launch signal:** `GET /v1/config` carries `profile_banner_position_max`
(100). Show the choosing UI only when the key is present. Rendering needs no
gate: `banner` is simply absent on a server without the feature.

**Read.** `GET /v1/user/u/{sqid}/profile` gains `banner`, an object or null:

```json
{
  "post_sqid": "k3Xb",
  "art_url": "https://vault.makapix.club/…/….webp",
  "width": 64,
  "height": 64,
  "frame_count": 1,
  "title": "Night market",
  "position": 50,
  "owner_handle": "ana",
  "owner_public_sqid": "u7Qe"
}
```

It is already null when the viewer blocked the profile's member or the
artwork's artist, so the app has no block logic to add.

**Choose or reposition.** `PUT /v1/user/me/banner`

```json
{ "post_sqid": "k3Xb", "position": 50 }
```

Returns 200 with the banner object. `position` is optional (default 50).
Sending the current artwork again only moves it.

**Remove.** `DELETE /v1/user/me/banner` returns 204 and is idempotent.

| Status | `error.code` | When |
|---|---|---|
| 404 | `post_not_found` | unknown artwork, or one the caller cannot open |
| 400 | `post_has_no_artwork` | the post is not an artwork |
| 403 | `banner_post_not_eligible` | **new code.** The artwork cannot be this member's banner: another member's artwork that is not approved for public release, a hidden artwork, or a block between the two members |
| 422 | `validation_error` | `position` outside 0..100 |
| 429 | `rate_limited` | more than 120 changes per hour |

**Notification.** New `notification_type`: `profile_banner`. The actor is
the member who chose the banner; `content_*` and `post_id` point at the
artwork. Website wording: *"{actor} is using "{title}" as their profile
banner"*. Sent once per member and artwork, never for the member's own
artwork. Your generic fallback already renders it; a dedicated line in the
languages you ship would be nicer.

## Rendering

- Cover the header area, crisp pixels (no smoothing), as your backdrop does
  today.
- `position` is CSS `object-position: 50% {position}%`. In Flutter:
  `Alignment(0, position / 50 - 1)`.
- Only the cropped axis moves. A square artwork in a wide header crops top
  and bottom, so `position` slides it vertically. An artwork wider than the
  header crops left and right, and `position` has no visible effect.
- The scrim and how the header collapses stay your call.

## What we ask of the app

1. Render `profile.banner` as the header backdrop; remove the automatic
   backdrop and the pattern (decision 2); play animations (decision 3).
2. Tap on the banner opens the artwork (`post_sqid`).
3. **"Use as profile banner"** in every artwork's menu, next to "Use as
   profile photo", for signed-in members. It opens a preview where the
   member sets the vertical focus (the website offers drag on the preview
   plus a Top–Bottom slider), then `PUT`.
4. **Profile edit:** a banner control with a picker (tabs: My artworks,
   Reacted, Highlights — the lists you already load), reposition, and
   "Remove banner". In the Reacted list, leave out other members' artworks
   whose `public_visibility` is false; the server refuses them anyway with
   `banner_post_not_eligible`.
5. A user-facing message for `banner_post_not_eligible`. Website wording:
   *"This artwork can't be a banner. Another member's artwork must be
   approved for public release first."*
6. Optional: a dedicated notification line for `profile_banner`.

To try it on dev: `development.makapix.club`, any account. Set a banner on
the website (open an artwork → ⋮ → "Use as profile banner") and read the
profile from the app.

Thank you!
