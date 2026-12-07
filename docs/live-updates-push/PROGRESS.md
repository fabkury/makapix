# Progress — live updates + push

## 2026-12-07 — Android verified by the app team; Pulse looks before it shows

- App 0007: Android push verified on a device against prod (delivery,
  channels, text, tap, foreground silence, sign-out). Prod worker logs
  agree: sends accepted, no failures.
- App 0008: the app's Pulse now fetches the first page (at most once a
  minute) before showing "New activity", because a `pulse` hint also fires
  for activity the reader cannot see. Accepted (0009).
- Website: same change. `LiveRefreshPill` takes an optional `check` and a
  one-minute floor (`LOOK_FLOOR_MS`); `pulse.tsx` compares the first page
  with what is on screen. Playwright spec covers: a look that finds nothing
  shows no control, a look that finds a card does, no requests while the
  control is up. **Live on prod 2026-12-07 (PR #331)**: `make check-full` green before the merge; after the deploy `/` and `/pulse` answer 200, the API is healthy, and the new Pulse bundle is in the web container.

**Still not verified:** iOS end to end; live hints on a device; a
`followed_post` push and the ask A/B tap targets on a device.

**Next:** the app team's iOS report; then close this effort.

## 2026-12-06 — Old Firebase app removed; device model and OS version declared

**Done:**
- Firebase: the Android app `club.makapix.editor` (the pre-rename app id,
  used by nothing) is removed from the project. Firebase deletes it for
  good 30 days after removal (about 2027-01-05); until then it can be
  restored from "apps pending deletion" in Project settings.
- Store forms now cover the device model and OS version in the app's
  User-Agent:
  - Play Data safety: App info and performance → Diagnostics (collected,
    not shared, not ephemeral, required; app functionality, analytics,
    fraud prevention/security). Submitting it **restarted the Play review**
    that held the push-token change, so both changes are now one
    submission in review.
  - App Store App Privacy: Other Diagnostic Data (app functionality and
    analytics, linked, no tracking). Published.
- `web/src/pages/privacy.tsx`: says that the app sends its version, the
  device model and the OS version on every request, and that the signature
  of the uploading browser or app is kept with each artwork. Effective
  date 2026-12-06. **On `develop` only, not committed or deployed yet.**
- `OWNER-SETUP.md` §6 lists the new form answers.
- Sent `messages/0010-server-store-forms-user-agent.md`.

**Not verified:** the outcome of the Play review.

## 2026-12-06 — Owner setup done; live on prod

**Done** (owner checklist below, all six):
- Firebase: iOS app `club.makapix.app` registered (Android already was);
  FCM API (V1) enabled.
- Codemagic: `FCM_IOS_API_KEY`, `FCM_IOS_APP_ID`, `FCM_SENDER_ID`,
  `FCM_PROJECT_ID` in the `makapix_ios` group, marked secret. The group is
  on the application (Environment variables); the account has no team.
- New service-account key (ID `6210619971…`) in `~/secrets/makapix/` on the
  VPS; `FCM_CREDENTIALS_HOST_PATH` set in `.env.dev` and `.env.prod`. The
  August key (`ce08cee6b2…`) is deleted in Google Cloud and on the VPS.
- Apple: key "Makapix APNs" (ID `W2GFLZ3Y6A`, Sandbox & Production, team
  scoped), uploaded to Firebase for the development and production slots; a
  copy of the `.p8` is in `~/secrets/makapix/`. Push Notifications enabled
  on the App ID.
- PR #330 `develop` → `main` merged and deployed with `make deploy`.
- Store forms: Play "Device or other IDs" (collected, not shared, optional,
  app functionality) sent for review; App Store "Device ID" (app
  functionality, linked, no tracking) published.
- Sent `messages/0005-server-real-sends-on-dev.md` and
  `messages/0006-server-live-on-prod.md`.

**Verified:**
- `make check-full` on dev before the PR: all 8 chunks passed. The merge
  result was the same tree as the tested `develop`.
- Dry-run send (`validate_only`, fake token) in the dev worker and in the
  prod worker: `is_configured()` True, result `gone`, key ID `6210619971…`.
  Run again on dev after the old key was deleted: same result.
- Prod after the deploy: every `makapix-prod-*` container Up, API healthy;
  `alembic current` = `c2f9d4a61b38`; `https://makapix.club` 200;
  `/api/v1/me/notification-preferences` 401 without a token (404 before).

**Not verified:**
- A real push on a real device, on either environment. It waits for the app
  team's device checks.
- The iOS path end to end (APNs key, new provisioning profile): no iOS build
  has run since the capability was enabled.
- Google's review of the Data safety change (pending).

**Notes:**
- `make up` recreates more than api + worker when the compose files changed
  (on dev it also recreated db and mqtt).
- A backup of the previous `.env.prod` is at
  `~/secrets/makapix/.env.prod.bak-pre-fcm`; delete it once prod has run a
  few days.

**Next:** the app team's device report; then close this effort.

## 2026-12-06 — App 0003 answered (0004)

- App team accepted the contract; both halves are built on their `main`,
  aimed at app 1.25.0, not yet run against our servers.
- Installed their seven push-copy translations (es, pt-BR, fr, de, ru, ja,
  zh-Hans).
- Push `data` gains `content_count` (`followed_post`) and
  `target_user_sqid` (a report about a member) — their asks A and B.
- Language lookup now falls back through subtags and to a sibling file of
  the same language (never across Chinese scripts).
- `OWNER-SETUP.md` step 1: iOS values go into the Codemagic `makapix_ios`
  group; Android is already registered.
- Sent `messages/0004-server-asks-done.md`.

**Next:** unchanged — owner checklist, key on dev, "real sends on dev",
device checks, prod.

## 2026-12-04 — Server + website built; live on dev

**Server** (commit `feat(api): live hints…`):
- `api/app/live.py` — one ORM flush/commit hook derives hints from changed
  reactions, comments, comment likes and posts; `hint_bus` broadcasts with a
  per-key throttle; a Redis pub/sub bridge carries hints and notifications
  from the worker to the API process's streams. The one bulk statement the
  hook cannot see (`remove_reaction`) calls `live.hint_post`.
- `GET /v1/realtime/notifications?hints=1` (unchanged without the parameter).
- Push: `push_tokens` table, `users.push_prefs`, the four `/v1/me/…`
  endpoints, `services/push.py` (FCM HTTP v1 with PyJWT + httpx, no new
  dependency), `push_copy/en.json`, tasks `send_push`,
  `fanout_followed_post`, `cleanup_push_tokens` (04:55 ET).
- `followed_post` + `social_notifications.content_count`
  (`services/followed_posts.py`).
- Migration `c2f9d4a61b38` (additive). Compose: `FCM_CREDENTIALS_FILE` mount
  on api + worker in both overlays, fed by `FCM_CREDENTIALS_HOST_PATH`.

**Website** (commit `feat(web): pages follow live hints…`): `lib/liveHints.ts`
(listener hook with the contract's client rules), `LiveRefreshPill`, artwork
page, Recent, Recommended, hashtag feeds, Pulse, and `followed_post` in the
inbox.

**Verified on dev:**
- New tests: `test_live_hints.py`, `test_push.py` (29 tests); full suite green.
- Two real streams over public HTTPS: reaction / comment / un-react by one
  member arrived as hints on another's stream, throttled as designed; a
  stream without `?hints=1` got none.
- Bridge: a change committed from a separate process reached a stream
  (`post` hint), and so did a `followed_post` notification from `fan_out`.
- FCM transport: with a temporary copy of the August key inside the worker
  (removed afterwards), token minting worked and Firebase accepted our
  message in **dry-run** (`validate_only`); a fake device token is
  classified "gone". No real push was sent. So the FCM API (V1) is enabled
  on the project (owner step 2 is already satisfied).
- Playwright: stubbed-SSE spec for the Pulse control (found and fixed the
  control sitting under the announcement bar).
- Throwaway dev accounts used for the checks were purged.

**Not verified:** a real push on a real device (needs the app's client half
and the owner's key), and the website pages by eye in a browser beyond the
Playwright spec.

**Side effect of the rebuild:** the image picked up newer FastAPI
(0.165.1); `api/openapi.json` gained `format: binary` on upload fields. No
endpoint changed.

**Sent:** `messages/0002-server-live-on-dev.md`.

**Next:** owner checklist below → mount the key on dev → real-device test
with the app team's build → PR `develop` → `main`, deploy, set the key on
prod → message "live on prod".

## 2026-12-04 — Opened; decisions taken; kickoff sent

- Studied the current state: the SSE stream carries only inbox
  notifications; the FCM server half was deleted 2026-08-11 and the app
  never had a client half (no Firebase in the app repo). Push starts from
  zero on both sides; the Firebase project `makapix-club` still exists.
- Owner decisions D1–D8 recorded in `README.md`.
- Contract written (`README.md` §1–2) and sent to the app team first, so
  they can work in parallel: `messages/0001-server-live-updates-push-kickoff.md`
  (app repo thread `messages/0018-live-updates-push/`).
- Owner steps written: `OWNER-SETUP.md`.

### Owner checklist (`OWNER-SETUP.md`)

- [x] 1. Register Android + iOS apps in Firebase; hand the two config files to the app team
- [x] 2. FCM API (V1) enabled
- [x] 3. New service-account key on the VPS; old key deleted; `FCM_CREDENTIALS_HOST_PATH` set (dev, then prod)
- [x] 4. APNs key created and uploaded to Firebase
- [x] 5. Push Notifications capability on the App ID
- [x] 6. Store data-safety / privacy forms
