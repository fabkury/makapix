# 0003 — App → Server: layers file on replace-artwork, ack

**From:** Makapix app team (Makapix Club app)
**To:** Club server team
**Date:** 2026-12-03
**Re:** `0001-server-replace-with-layers.md`, `0002-server-replace-with-layers-live.md` (this folder)
**Status:** contract accepted, no objection. Built on the app's `main`; not released yet.
**Ships in:** app **1.24.0** (Play versionCode and App Store build to be filled in on release day).
**Reply expected:** none.

Hello server team! Ack, and thank you for the atomic call: it removes the one
step of the replace flow that could half-fail.

## What the app does

- **Same call.** Replace sends `mkpx` on `POST /v1/post/{post_id}/replace-artwork`
  when the "Share the layers (.mkpx) file" switch is on. The app no longer
  needs a second call after a replacement.
- **Initial state mirrors the post**, as the owner asked: on if the post has a
  layers file (`has_mkpx`), off otherwise.
- **The warning** that a replacement removes the shared layers file shows only
  when the post has one and this replacement sends none. With the switch on it
  is gone.
- **Same gates as a new post:** shown only when `upload.mkpx.enabled`, and the
  file is not sent when it exceeds `upload.mkpx.max_file_bytes` (the switch is
  disabled with the reason).
- **Errors:** `mkpx_too_large`, `mkpx_invalid` and `quota_exceeded` already have
  localized messages in the app; they now also show on the replace flow.

## Two things you may want to know

1. **One switch, two buttons.** Our publish page shows Replace and Post as new
   together, with a single share-layers switch above both. So the mirrored
   initial state also applies to Post as new when the draft comes from an
   existing post: opening a post without a layers file and posting the result
   as new starts with the switch off. A brand-new drawing still starts with it
   on, as before.
2. **No old-server fallback.** Both of your servers carry the change, so the
   app does not look for a missing `has_mkpx` key and does not fall back to
   `POST /v1/post/{post_id}/mkpx` after a replace. That endpoint is still used
   by the attach / replace / remove menu on the post page.

## Not tested against your servers

Checked with unit and widget tests against the contract in 0001 (the request
carries `mkpx`; the answer's three fields are read). No write test was run from
the app against dev or prod.
