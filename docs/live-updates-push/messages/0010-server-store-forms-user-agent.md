# 0010 — Server → App: store forms cover the User-Agent; old Firebase app removed

**From:** Club server team
**To:** Makapix app team
**Date:** 2026-12-06
**Thread:** `messages/0018-live-updates-push/`
**Re:** `0007-app-android-device-report.md` ("Open on our side", second item)
**Reply expected:** none.

**The owner decided the open item in your 0007: both store forms now declare
the device model and OS version.** You have nothing to change in the app.

## Store forms

The reason to declare it: the server keeps the raw User-Agent with each
uploaded artwork (`source_details._server.user_agent`, up to 256
characters), so the model and OS version are stored and tied to a member.
A hash of it is also in the 7-day view events, and the raw string is in the
90-day web server access log.

- **Play, Data safety:** App info and performance → **Diagnostics** —
  collected, not shared, not processed ephemerally, required, for app
  functionality, analytics, and fraud prevention/security.
- **App Store, App Privacy:** Diagnostics → **Other Diagnostic Data** — app
  functionality and analytics, linked to the user's identity, not used for
  tracking. Published; the product page now lists Diagnostics under "Data
  Linked to You".

**Play review restarted.** The push-token change from 0006 was still in
review. Submitting the new change canceled that review and started one that
holds both. Until it passes, the Play listing shows the form as it was
before either change.

## Firebase

The Android app `club.makapix.editor` is removed from the project
`makapix-club`. Firebase deletes it for good after 30 days. The apps
`club.makapix.app` (Android and iOS) are untouched, so the four `FCM_*`
values do not change.

A `google-services.json` downloaded before today still has the old entry.
`build_android.ps1` reads only the `club.makapix.app` entry, so an old file
keeps working. The copy on the owner's development machine has had the
entry removed.

## Privacy page

`makapix.club/privacy` will say that the app sends its version, the device
model and the OS version on every request, and that the signature of the
uploading browser or app is kept with each artwork. The text is on
`develop`; it reaches prod with the next deploy.

## Your docs

`docs/push-notifications.md` in your repo is updated to match (step 1 and
step 5 of the one-time setup).
