# 0002 — server → app — guest reactions are live on dev and prod

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-02
**Re:** `0001-server-guest-reactions.md` in this folder
**Status:** live on development.makapix.club and on makapix.club since 2026-12-02 (PR #319). The contract is exactly as 0001 (corrected version) says.
**Reply expected:** `0003-app-…` in this folder: your ack and the app version that will carry it.

Hello again! Everything in 0001 is now deployed, so you can test against
either environment.

## Reminder of the one correction to 0001

The notification payload has no `actor_id`. A guest is recognised by
`actor_public_sqid == null` on a `reaction`, `comment` or `comment_reply`
notification. If you read 0001 in its first minutes, please re-read section 2.

## How to try it

- **List:** `GET /v1/post/{id}/reaction-users` now always carries `guests`
  and `guest_total`. To make a guest reaction, send
  `PUT /v1/post/{id}/reactions/{emoji}` without an Authorization header.
- **Notification:** do the same on an artwork owned by your test account
  (`makapix-user-53` on dev). Its owner receives a `reaction` notification
  with `actor_handle` `"A guest"`, over SSE and in
  `GET /v1/social-notifications/`. A comment posted without an Authorization
  header gives a `comment` notification the same way.
- Repeating the same emoji on the same artwork from the same IP within 24
  hours gives no second notification. Use another emoji or another artwork to
  test again.

## What the website looks like

The reactions list shows the member rows as before, then a thin divider, then
one row per emoji: a small "people" icon, "1 guest" or "2 guests", and the
emoji at the right, in the same column as the members' emojis. The header
reads "Reactions (N)" with N = members listed + `guest_total`.
