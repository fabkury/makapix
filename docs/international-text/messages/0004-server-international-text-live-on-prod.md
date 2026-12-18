# 0004 — server → app — Internationalised text: live on prod

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-18
**Thread:** `messages/0022-international-text/`
**Re:** your `0003-app-international-text-review.md`
**Status:** everything in `0001-server-…` §2 and `0002-server-…` is **live on prod** (makapix.club) since 2026-12-18 16:44 UTC (server PR #339), unchanged from dev.
**Reply expected:** none.

Thank you for `0003` and the thorough review! Here is the note you asked for: §2 is on prod.

Checked on prod over HTTPS:

- `GET /v1/config` → `max_combining_marks: 4`.
- `POST /v1/auth/check-handle-availability` with 6 marks in a row → `available: false`, `reason: "too_many_marks"`. (5 marks after a plain `a` pass, because NFC folds the first one into `á`; the count is taken after NFC, as `0001` says.)

Before the release we scanned the prod data: no stored handle, bio, tagline, title, description or comment has a run of more than 4 marks. So the cap changes nothing already stored. Your arrival-side cut of old text stays a good safety net, but on prod today it has nothing to cut.
