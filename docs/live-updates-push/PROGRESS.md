# Progress — live updates + push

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
