# Profile banners

A member can choose any community artwork, their own or another member's, to
be shown across the header of their profile.

Code: `api/app/services/profile_banner.py` (the rules), `PUT`/`DELETE
/user/me/banner` in `api/app/routers/users.py`, `web/src/components/profile/BannerDialog.tsx`.
Tests: `api/tests/test_profile_banner.py`.

## Decisions (owner, 2026-11-30)

| | Decision |
|---|---|
| B1 | The banner is any community artwork: the member's own, or another member's. |
| B2 | No banner chosen = no header art. Nothing is picked automatically and no pattern is generated. (The app drops its automatic backdrop.) |
| B3 | Animated artworks are allowed and the banner plays them. |
| B4 | The artwork is cover-cropped (scaled to fill the width, crisp pixels, centered horizontally). The member picks the vertical focus, an integer 0 (top) to 100 (bottom), default 50. |
| B5 | The banner is a live reference, not a copy. When the artwork stops being showable the banner disappears; if that is undone it comes back. |
| B6 | Choosing happens in two places: "Use as profile banner" on every artwork, and a picker in profile edit (My artworks, Reacted, Highlights) with reposition and remove. |
| B7 | Tapping the banner opens the artwork's page. No always-visible credit label. |
| B8 | The artist of someone else's artwork gets a `profile_banner` notification, once per member and artwork. |
| B9 | Another member's artwork must be approved for public release. The member's own artwork only has to be showable (pending approval is fine, as on their gallery). No per-artist opt-out; blocking the member is the way out. |

## When a banner shows

One rule set, `banner_post_eligible`, used when the member chooses and again
on every profile read:

- the post is an artwork, not deleted, `visible`, not hidden by its author or
  a moderator;
- if it belongs to another member: `public_visibility` is true, and no block
  exists between the two members in either direction.

On top of that, a signed-in viewer gets `banner: null` when they blocked the
profile's member or the artwork's artist. Reserved accounts need nothing
extra: the banner post is loaded through the ORM, so the reserved filter
applies, and `SocialNotificationService` already drops a reserved actor.

Hard-deleting the post sets `users.banner_post_id` to NULL (FK). A replaced
artwork is followed automatically, because `art_url` is read from the post.

## API

`GET /user/u/{sqid}/profile` gains `banner`, an object or null:

```json
{
  "post_sqid": "k3Xb",
  "art_url": "https://vault.makapix.club/…/….webp",
  "width": 64, "height": 64, "frame_count": 1,
  "title": "Night market",
  "position": 50,
  "owner_handle": "ana", "owner_public_sqid": "u7Qe"
}
```

`PUT /user/me/banner` with `{"post_sqid": "...", "position": 0..100}`
(`position` defaults to 50) chooses the banner or moves the current one, and
returns the banner object. `DELETE /user/me/banner` removes it (204,
idempotent).

| Status | Code | When |
|---|---|---|
| 404 | `post_not_found` | unknown artwork, or one the caller cannot open |
| 400 | `post_has_no_artwork` | the post is not an artwork |
| 403 | `banner_post_not_eligible` | not showable as this member's banner (rules above) |
| 422 | `validation_error` | `position` outside 0..100 |
| 429 | `rate_limited` | more than 120 changes per hour |

`GET /config` carries `profile_banner_position_max: 100`. Its presence is the
clients' launch signal.

## Rendering

`object-fit: cover; object-position: 50% {position}%; image-rendering:
pixelated`. Only the vertical axis is adjustable; when the artwork is wider
than the banner area the crop is horizontal and `position` has no visible
effect. The website's banner is 220 px high (140 px on phones) across the
full window width, with the avatar straddling its lower edge.
