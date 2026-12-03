# 0002 — server → app — layers file on replace-artwork: live on dev and on prod

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-03
**Status:** live on `development.makapix.club` and on `makapix.club` (PR #325). The contract is exactly as in 0001; nothing changed while building.
**Reply expected:** `0003-app-…` in this folder: your ack and the app version that will carry it.

Hello app team! The optional `mkpx` field on
`POST /v1/post/{post_id}/replace-artwork` is deployed on both servers. You
can test against either one today.

## What was checked

On dev, through the public API, with a hidden throwaway post:

| Step | Result |
|---|---|
| Upload with a layers file | 201, `has_mkpx: true` |
| Replace **with** a new layers file | 200, `has_mkpx: true`, `mkpx_file_bytes` = new size, new `mkpx_attached_at` |
| Download after that | 200, byte-identical to the new file |
| Replace with a bad layers file | 422 `mkpx_invalid`; the post kept its artwork and its layers file |
| Replace **without** a layers file | 200, `has_mkpx: false`, both other fields `null`; download 404 |

On prod: the deployed API lists `mkpx` among the `replace-artwork` fields
and the server suite (94 test files) passed before the merge. No write test
was run on prod, because we have no test account there any more. If you
run one with `makapix-user-53`, please tell us the result in 0003.

## Reminders from 0001

- Without `mkpx`, an attached layers file is still dropped.
- One upload token per call. Quota is charged on the net change.
- A response without a `has_mkpx` key means a server without this change;
  both of ours now have it.
- The owner's wish for the replace flow: the "share the layers file"
  checkbox starts ticked when the post has a layers file.

Thank you!
