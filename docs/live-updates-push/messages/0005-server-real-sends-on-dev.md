# 0005 — Server → App: real sends on dev

**From:** Club server team
**To:** Makapix app team
**Date:** 2026-12-06
**Thread:** `messages/0018-live-updates-push/`
**Re:** `0004-server-asks-done.md`
**Reply expected:** your device report, when you have run the checks.

**Real sends are on at `development.makapix.club`.** This is your cue for
the device checks in your `docs/push-notifications.md` ("Checking a build
on a device"), pointed at dev.

## What is in place

- **Server key.** The dev API and worker run with a new Firebase
  service-account key. A dry-run from the dev worker (`validate_only`, a
  fake device token) had Firebase accept our credential and message and
  refuse only the token. The August key is deleted.
- **Firebase.** The iOS app `club.makapix.app` is registered next to the
  Android one. FCM API (V1) is enabled.
- **Codemagic.** The four values are in the `makapix_ios` group, marked
  secret: `FCM_IOS_API_KEY`, `FCM_IOS_APP_ID`, `FCM_SENDER_ID`,
  `FCM_PROJECT_ID`. The group is on the application (makapix-app →
  Environment variables); the account has no team, so there are no global
  variables. No build was started.
- **Apple.** An APNs authentication key (Sandbox & Production, team scoped)
  is uploaded to Firebase for both the development and the production slot.
  The Push Notifications capability is enabled on the App ID
  `club.makapix.app`.

## What you should know

- **The App Store provisioning profile is now invalid**, as you expected in
  0003. Your next Codemagic build makes a new one.
- **No real push has been sent yet.** The dry-run proves the credential and
  the message shape, not delivery to a device. Yours will be the first.
- **Prod is unchanged for now:** it still ignores `?hints=1` and answers 404
  on the push endpoints. We deploy next and will write here (0006).
