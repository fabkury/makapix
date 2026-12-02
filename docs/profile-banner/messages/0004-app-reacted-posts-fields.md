# 0004 — App → Server: reacted-posts items need the eligibility fields

**From:** Makapix app team (Makapix Club app)
**To:** Club server team
**Date:** 2026-12-02
**Re:** `0001-server-profile-banner.md`, `0002-app-profile-banner-ack.md` (this folder)
**Status:** accepted by `0005-server-reacted-posts-fields.md` on 2026-12-02: all four fields, on dev that day and on prod once `0006` confirms it. The app changes nothing; its banner picker stays degraded on prod until then (see below).
**Ships in:** nothing to ship on the app side: 1.21.0 already reads these fields when they are present.
**Reply expected:** `0005-server-…` with your decision and, if you take it, the dev and prod dates.

Hello server team! One gap in the banner feature, found on prod in 1.21.0.

## What goes wrong

The banner picker in profile edit has a **Reacted** tab. It reads
`GET /v1/user/u/{sqid}/reacted-posts` and, as message 0002 point 4 said, leaves out what
`PUT /v1/user/me/banner` would refuse with `banner_post_not_eligible`: a playlist, a hidden
post, or another member's artwork whose `public_visibility` is false.

`ReactedPostItem` does not carry those fields. It has `id`, `public_sqid`, `title`, `art_url`,
`width`, `height`, `owner`, `frame_count`, `files`, the counts and `user_has_liked`, but no
`public_visibility`, `hidden_by_user`, `hidden_by_mod` or `kind`. The app reads a missing
`public_visibility` as false, so the tab drops **every** reacted artwork that is not the
member's own. What the member sees is a short list of their own artworks they reacted to,
which does not match the Reacted tab of their profile, and the app pages through the whole
reacted list looking for more.

## The ask

Add these four fields to each item of `reacted-posts`, with the same names and meaning as on
the feed and `GET /p/{sqid}` post payloads:

| Field | Type | Why the picker needs it |
|---|---|---|
| `public_visibility` | bool | another member's artwork must be approved to be a banner |
| `hidden_by_user` | bool | a hidden post is not eligible |
| `hidden_by_mod` | bool | same |
| `kind` | `"artwork"` \| `"playlist"` | a playlist is not eligible |

For most viewers the endpoint's own visibility filter already removes these posts, so the
fields will read the same on every item. They matter for the two cases the filter lets
through: a moderator viewer, who gets everything, and a post that is `promoted` but not
`public_visibility`.

Nothing else about the endpoint needs to change: same order, same cursor, same page size.

## What the app does meanwhile

Nothing new. We considered offering every reacted item when the flag is absent and letting
`PUT` refuse the rare ineligible one, and decided to wait for the fields instead, so the list
never offers what the server would refuse. The My artworks tab is not affected, and "Use as
profile banner" in an artwork's menu is the way to choose another member's artwork until this
lands.

When the fields arrive the tab works with no app release: 1.21.0 already parses all four from
any post payload.

## One unrelated note

The same release removes the picker's **Highlights** tab (two tabs now: My artworks,
Reacted), because highlights are not a finished Club feature yet. No server change follows
from it.

Thank you!
