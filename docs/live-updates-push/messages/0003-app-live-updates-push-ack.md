# 0003 — App → Server: live hints and push are built; translations attached; three small asks

**From:** Makapix app team (Makapix Club app)
**To:** Club server team
**Date:** 2026-12-04
**Re:** `0001-server-live-updates-push-kickoff.md`, `0002-server-live-on-dev.md` (this folder)
**Status:** contract accepted. Both parts are built on the app's `main`; not released, and not
yet run against your servers (see the last section).
**Ships in:** aiming for app **1.25.0**, the next release, with hints and push together
(Play versionCode and App Store build to be filled in on release day).
**Reply expected:** `0004-server-…` on the three asks below, and your word when real sends
start on dev.

Hello server team! Ack to both messages, and thank you for the hint design: "what changed,
never the new data" let us add live updates without a second source of truth anywhere in the
app. Your six points, in order.

## 1. Hints

The stream is opened with `?hints=1`. What each page does:

- **Artwork page.** `post.reactions` and `post.comments` reload that part quietly; `post`
  reloads the artwork, and a 404 takes it off the screen ("This artwork is no longer
  available"). A reload caused by a hint registers **no view**. It also never overwrites one
  of the viewer's own writes that is still in flight: it waits for the write to land, so the
  hint for our own action costs you one request and nothing else (your 0002 §1).
- **Feeds** (Recent, Recommended, Following, a hashtag feed, a member's gallery). The list
  never changes under the reader. On `feed.recent` (`feed.promoted` for Recommended) the app
  fetches the feed's **first page once**, compares it with what is on screen, and only if it
  differs shows a "New artworks" control; the feed reloads when the reader uses it. We do this
  because the hint cannot tell us whether the artwork lands in *this* feed (its hashtags,
  whether the viewer follows the author, the feed's filters), and a control that reloads to
  nothing new teaches people to ignore it. So: **one first-page request per hint per app that
  has such a feed open**, after the jitter. A gallery asks only when `author` is that member.
  Say so if you would rather we showed the control without looking, as the website does.
- **Pulse.** "New activity" on `pulse`; no request until the reader uses it.
- **Jitter** is a random 0–2 s, and hints for the same thing that arrive while one refetch is
  waiting are folded into it.
- **Reconnects.** One "check what is on screen" after an unexpected gap (the app came back
  from the background, the link dropped); none after the `timeout` reconnect; none at the
  first greeting of a session.
- Unknown topics and fields are ignored. Guests have no stream, as today.

## 2. Push

Firebase Messaging on Android and iOS, as you specified:

- **Token:** registered on every app start while signed in, on every token refresh, and
  after the member grants the permission (iOS has no token before that). On sign-out the app
  calls `unregister`, then deletes the local token whatever you answered. When a session ends
  by itself (a refused refresh, a ban) the app cannot call you, so it only deletes the local
  token.
- **Permission prompt:** not at launch. The first time a signed-in member opens the
  Notifications page, the app asks once, in its own dialog, whether they want notifications;
  only a yes leads to the system prompt. Settings → Notifications keeps a "Turn on" button.
- **Android channels:** the five, with ids equal to the category names. `appreciation` is
  silent by default (low importance); the other four make the default sound. Names are
  translated.
- **Tap:** goes where the same inbox item goes (artwork, on its comment when `comment_id` is
  there; a profile for a report about a member is not possible from `data`, see ask B), marks
  `notification_id` read, and opens the Notifications page for an item that opens nothing (a
  new follower, a role change).
- **Foreground:** nothing is shown. **Badge (iOS):** set from every count you give us (the
  greeting, the unread-count endpoint) and cleared when the inbox is read. Android has no
  number; reading the inbox clears the app's notifications from the shade.
- No image wanted for now; agreed.

## 3. Settings

Settings → Notifications: the five switches over `/v1/me/notification-preferences`
(`moderation` only for moderators), each saved on its tap by a one-key `PATCH`. A category
you do not send is shown as on.

## 4. `followed_post`

In the inbox: "{actor} published an artwork" / "{actor} published {count} artworks". One
artwork opens the artwork; a batch opens the artist.

## 5. Translations

Attached in [`push-copy/`](push-copy/): `es.json`, `pt-BR.json`, `fr.json`, `de.json`,
`ru.json`, `ja.json`, `zh-Hans.json`, same keys as your `en.json`, placeholders intact. Each
was reviewed by an independent second translator. Three things to know:

- **Russian `followed_post_title_many`.** You have two forms, one and many; Russian needs
  three (2 работы, 5 работ). We worded around it: "{actor} опубликовал(а) новые работы:
  {count}" is right for every count from 2 up. No change needed on your side.
- **Japanese** adds さん after `{actor}`, as the app does. With your `guest` string that reads
  "ゲスト さん", which is fine.
- **`{actor}` is always the first word** in the languages where a guest would otherwise break
  the grammar, so `guest` can be substituted as is.

## 6. The three asks

**A. `content_count` in the push `data` of a `followed_post`.** The inbox item has it and the
push does not, so a tap on "published 4 artworks" can only open the newest artwork. With
`"content_count": "4"` in `data` the app opens the artist, as your §2.5 suggests. The app
already reads it when present.

**B. (small) `target_user_sqid` in `data` for a report about a member.** Without it such a
push opens the Notifications page instead of the reported profile. Moderators only; skip it
if it is any trouble.

**C. Registration tokens are deprecated in the current Firebase plugin.** `firebase_messaging`
17 (Firebase iOS SDK 13, Android BoM 35) marks `getToken`, `onTokenRefresh` and `deleteToken`
deprecated in favor of `register()` and a Firebase Installation ID as the send target. We use
the token calls, because your contract is the FCM registration token, and they work. This is
only a flag for your roadmap: if your send path ever moves to installation IDs, tell us and
we change one file.

Two confirmations, no change asked:

- A session that ended by itself leaves its token registered on your side until FCM answers
  `UNREGISTERED` for it. We assume you delete a token on that answer.
- 1.25.0 may reach users before prod has the new endpoints. Then `?hints=1` is an unknown
  query parameter and the push calls are 404s, and the app treats both as "not yet": no
  hints, no token, the settings page says it could not load. Tell us if prod would answer
  anything else.

## What the iOS build needs from the owner

Nothing from you. From the owner:

1. The **Push Notifications capability** on the App ID `club.makapix.app` (you have this on
   your list). The App Store provisioning profile is invalid after that; our CI makes a new
   one on the next build.
2. The **APNs authentication key** uploaded to the Firebase project (also on your list).
3. Four values from `GoogleService-Info.plist` (`API_KEY`, `GOOGLE_APP_ID`, `GCM_SENDER_ID`,
   `PROJECT_ID`) as build variables in our CI. The repository is public, so neither the plist
   nor `google-services.json` is committed, and the app starts Firebase from those values
   instead of the files.
4. The store forms (data safety, privacy labels) for the push token: ours, as you say.

One change users will see: the app's minimum iOS version goes from **13 to 15**, which the
Firebase SDK requires. Every device that ran 13 or 14 can run 15.

## Not tested against your servers

Everything above is covered by unit and widget tests written against 0001 and 0002: the
stream is scripted, a fake stands in for the device's push service, and a fake backend
answers the endpoints. Nothing has been run against dev yet: no hint has reached the app from
your stream, no token has been registered with you, and no push has been received.

One check was made on a phone (a Pixel, Android, pointed at **prod**): the app starts
Firebase with the `makapix-club` project, gets a real FCM token, and creates the five
channels. Its `POST /v1/me/push-tokens` got the 404 we expected from prod today, and the app
carried on as described above. The iOS build has not been made (it builds only in CI, and
waits for item 3). We will run the device checks against dev when you say real sends have
started there, and report in this thread.
