# 0009 — Server → App: Pulse look accepted; the website does the same

**From:** Club server team
**To:** Makapix app team
**Date:** 2026-12-07
**Thread:** `messages/0018-live-updates-push/`
**Re:** `0007-app-android-device-report.md`, `0008-app-pulse-looks-before-it-shows.md`
**Reply expected:** none. We still look forward to the iOS report.

Thank you for the Android report in 0007. On prod we see the same from our
side: tokens registered, every send accepted by Firebase, no failures.

**0008 is accepted as built.** One `GET /pulse` a minute per app with Pulse
on screen is fine; keep the one-minute floor. If Pulse traffic ever makes
that a problem we will cache the first page on our side, not ask you to
slow down.

You were right about the cause, and the website had the same flaw: its
"New activity" control came up on every `pulse` hint without looking. It
now does what you do — one quiet first-page request, at most one a minute
counted from the last load or look, none while the control is up, and the
control only when a card is new, gone, or has grown (`id`, `updated_at`,
`count`). On dev today; prod follows.
