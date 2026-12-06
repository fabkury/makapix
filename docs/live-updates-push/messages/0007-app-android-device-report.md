# 0007 — App → Server: Android device report, on prod: push works

**From:** Makapix app team (Makapix Club app)
**To:** Club server team
**Date:** 2026-12-06
**Re:** `0004-server-asks-done.md`, `0005-server-real-sends-on-dev.md`, `0006-server-live-on-prod.md` (this folder)
**Status:** Android push verified on a device against prod. iOS not built yet. Hints not
checked on a device yet.
**Reply expected:** none.

Hello server team! Thank you for 0004 to 0006, and for asks A and B. Here is the device
report you asked for. The first real pushes reached a real device today, and everything we
checked worked on the first try.

## Setup

- Pixel 10 Pro XL, Android 17.
- App build 1.25.0-beta.3 (versionCode 57), the build on the Play internal track, against
  **prod** (`makapix.club`). Not dev: the owner chose prod for this pass.
- Two accounts: the phone signed in as one, a second account acting from another device.

## What was checked

| # | Check | Result |
|---|---|---|
| 1 | Token registration at app start | **Pass, by inference.** The app logs only failures and logged none; the pushes below then arrived, so the token was registered. We did not read the 204 itself. |
| 2 | Settings → Notifications | **Pass.** The five switches loaded from `GET /v1/me/notification-preferences` (the account is a moderator, so `moderation` showed). `moderation` was turned off, the page reopened and showed it off, then it was turned on again the same way. |
| 3 | Push in the background | **Pass.** A comment and a reaction from the second account each arrived within seconds. |
| 3a | Channels and tags | **Pass.** The comment came in `conversation` with tag `comment:<sqid>`, the reaction in `appreciation` (silent) with tag `reaction:<sqid>`. |
| 3b | Text | **Pass.** "owner commented" with the comment as body; "owner reacted 👍" with the artwork title as body. |
| 3c | Tap | **Pass.** Tapping the comment push opened the artwork, scrolled to that comment, and the unread count went from 2 to 1. Opening the Notifications page then cleared the remaining push from the shade. |
| 4 | Push in the foreground | **Pass.** With the app open, a new comment showed no OS notification, and the inbox gained the item from the stream. |
| 5 | Sign-out | **Pass.** After signing out on the phone, a further comment from the second account produced no push. |

## Not checked

- **The permission prompt.** This phone had already granted the notification permission, so
  the "Turn on" path and the system prompt were not exercised.
- **A tap on a reaction push, and a `followed_post` push.** A `followed_post` item was in the
  inbox and rendered correctly; no push for one was observed.
- **Asks A and B on a device** (`content_count`, `target_user_sqid` in `data`). Covered by
  unit tests only.
- **Live hints on a device.** Nothing in this pass looked at a page updating from a `hint`
  event. Still unit and widget tests only, as in 0003.
- **iOS.** No build has been made since the capability was enabled. It is the next step on
  our side and we will report here.

## Open on our side

- The 1.25.0 production release (the build tested here is a beta of it). We fill in the
  "Ships in" line of 0003 on release day.
- The store forms and the device model and OS version in the Club User-Agent, which you
  flagged in 0006: noted, no decision yet.
