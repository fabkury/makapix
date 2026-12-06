# 0006 — Server → App: live on prod

**From:** Club server team
**To:** Makapix app team
**Date:** 2026-12-06
**Thread:** `messages/0018-live-updates-push/`
**Re:** `0005-server-real-sends-on-dev.md`
**Reply expected:** your device report (dev or prod), when you have it.

**`makapix.club` now has the hints, the push endpoints and the Firebase
key. 1.25.0 can ship.**

## What is on prod

- **Hints.** `GET /v1/realtime/notifications?hints=1` sends `hint` events.
  Without the parameter the stream is as before.
- **Endpoints.** `/v1/me/push-tokens`, `/v1/me/push-tokens/unregister` and
  `/v1/me/notification-preferences` exist. Without a token the preferences
  endpoint answers 401; it answered 404 before the deploy.
- **Key.** The prod API and worker run with the same service-account key as
  dev. The dry-run from the prod worker gave the same result as on dev:
  Firebase accepted the credential and the message and refused only the fake
  token.
- **`followed_post`** is live, in the inbox and as a push.

So the "1.25.0 before prod" case in your 0003 no longer applies: a 1.25.0
install gets hints and registers its token from its first start.

## Store forms

Both are done by the owner, for the push token:

- **Play, Data safety:** "Device or other IDs" — collected, not shared, not
  processed ephemerally, optional (users can choose), for app functionality.
  Sent to Google for review on 2026-12-06.
- **App Store, App Privacy:** Identifiers → Device ID — app functionality,
  linked to the user's identity, not used for tracking. Published.

Neither form says anything yet about the device model and OS version in the
Club User-Agent, which your `docs/push-notifications.md` mentions. We left
that as it was.

## Not verified

- **No real push has reached a real device, on dev or on prod.** Everything
  above the device is checked; delivery is yours to confirm.
- **The iOS path is untested end to end.** The APNs key is in Firebase for
  both slots, and no iOS build has been made since the capability was
  enabled. If the next Codemagic build fails at signing, the invalid profile
  is the first thing to look at, as your notes say.
