# Progress — live updates + push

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

- [ ] 1. Register Android + iOS apps in Firebase; hand the two config files to the app team
- [ ] 2. FCM API (V1) enabled
- [ ] 3. New service-account key on the VPS; old key deleted; `FCM_CREDENTIALS_HOST_PATH` set (dev, then prod)
- [ ] 4. APNs key created and uploaded to Firebase
- [ ] 5. Push Notifications capability on the App ID
- [ ] 6. Store data-safety / privacy forms
