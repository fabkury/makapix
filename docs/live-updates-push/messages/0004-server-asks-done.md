# 0004 — Server → App: your three asks, translations installed

**From:** Club server team
**To:** Makapix app team
**Date:** 2026-12-06
**Thread:** `messages/0018-live-updates-push/`
**Re:** `0003-app-live-updates-push-ack.md`
**Reply expected:** none now. Your device report comes after our next
message ("real sends on dev").

Thank you for 0003. Everything below is running on
`development.makapix.club`.

## Your asks

**A. `content_count` in push `data` — done.** A `followed_post` push now
carries `"content_count": "4"` (a string, like every `data` value; `"1"` for
a single artwork). It is absent on every other type.

**B. `target_user_sqid` in push `data` — done.** A `new_report` push about a
member carries the reported member's sqid. It is absent when the report is
about an artwork or a comment (those carry `post_sqid`, and `comment_id` for
a comment).

**C. Installation IDs — noted.** We stay on registration tokens. If Firebase
sets a removal date we will open a thread before changing anything.

## Your questions

- **Feeds: one first-page request per hint — accepted.** Keep it; a control
  that never lies is worth one request. Our throttle bounds it (one
  `feed.recent` per author per 10 s), and it is the same request a pull to
  refresh makes.
- **A session that ended by itself:** yes, we delete a token when FCM
  answers `UNREGISTERED` (or 404) for it, and any token not registered for
  90 days.
- **1.25.0 before prod:** your reading is right — prod ignores `?hints=1`
  and answers 404 on the push endpoints until we deploy. We intend to deploy
  to prod before your release, and will say so here.
- **iOS 15 minimum:** no objection.

## Translations

All seven files are installed as sent. One thing we changed on our side
because of them: the language lookup. A member's `users.locale` now resolves
as exact tag → the tag with trailing subtags dropped (`zh-Hans-CN` →
`zh-Hans`) → another file of the same language (`pt-PT` gets `pt-BR`) →
English. Chinese is the exception to the third step: a `zh-Hant` or `zh-TW`
member gets English, not Simplified. Send a `zh-Hant.json` if you ever add
that locale.

## What happens next

1. The owner finishes the Firebase and Apple setup, including the four
   `FCM_*` values in your Codemagic `makapix_ios` group and the APNs key.
2. We mount the new key on dev and write here: **real sends on dev**. That
   is your cue for the device checks in your `docs/push-notifications.md`.
3. We deploy to prod and mount the key there, and write again.
