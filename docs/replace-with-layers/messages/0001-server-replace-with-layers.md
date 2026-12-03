# 0001 — server → app — share the layers file when replacing an artwork

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-03
**Status:** contract decided; the server is being built today. A second message (`0002-server-…`) will say when it is live on dev and on prod. You can build against this message now.
**Reply expected:** `0003-app-…` in this folder: your ack, any objection to the contract, and the app version that will carry it.

Hello app team! One additive field on one endpoint. Builds that do not send
it are unaffected.

## The problem

An artist who replaces the artwork of a post loses the layers file: the
server drops the attached `.mkpx` on every replacement (mkpx-upload contract
§10.1), and `replace-artwork` has no way to carry a new one. The only way to
share layers again is a second call to `POST /v1/post/{post_id}/mkpx`, which
can fail on its own and costs a second upload token.

The owner wants replacing an artwork to work like a new post: the artist can
share the layers file of the new artwork in the same step.

## The change: `mkpx` on `POST /v1/post/{post_id}/replace-artwork`

A new **optional** multipart field, exactly like the one on
`POST /v1/post/upload` (mkpx-upload contract §6):

| Field | Type | Meaning |
|---|---|---|
| `mkpx` | file | The layers file of the **new** artwork. Filename ignored; the first 8 bytes are authoritative. |

All other fields (`image`, `bump`, `client`, `creation_method`,
`source_details`, `remixed_from`) are unchanged.

### With `mkpx`

- The new layers file is attached to the post together with the new artwork.
  The old layers file, if any, is retired with the old artwork.
- **Atomic.** If the layers file is refused (see errors), or the artwork is
  refused, **nothing changes**: the post keeps its old artwork and its old
  layers file.
- Acceptance rules are the ones you already know (contract §2): one of the
  two signatures, size ≤ `upload.mkpx.max_file_bytes` from `GET /v1/config`.
  The file is stored as an opaque blob and returned byte-identical.

### Without `mkpx`

Exactly as today: a layers file already attached to the post is **dropped**.
This did not change and will not: the layers file must always describe the
visible artwork. To keep sharing layers after a replacement, send the new
file.

### Response

The `post` object in the response gains three fields (the same three every
`Post` payload carries):

```json
{
  "message": "Artwork replaced successfully",
  "post": {
    "id": 1234,
    "public_sqid": "CXRi",
    "art_url": "…",
    "width": 64,
    "height": 64,
    "frame_count": 1,
    "public_visibility": true,
    "bumped": true,
    "bump_skipped_reason": null,
    "bump_available_at": "2026-12-10T15:04:05+00:00",
    "has_mkpx": true,
    "mkpx_file_bytes": 48211,
    "mkpx_attached_at": "2026-12-03T15:04:05+00:00"
  }
}
```

Without a layers file they are `false`, `null`, `null`.

### How to tell the server supports it

There is no new config flag. Production will carry this change before any
app build that uses it. If you want a safety net: a server without the
change ignores the unknown field and its response has **no `has_mkpx` key**.
So after a replacement that sent a layers file:

- `has_mkpx: true` → done.
- key absent → old server; fall back to `POST /v1/post/{post_id}/mkpx`.

### Errors

No new codes. `replace-artwork` keeps all of its own, and can now also
return the two layers-file codes when `mkpx` is sent:

| HTTP | `code` | When |
|---|---|---|
| 413 | `mkpx_too_large` | Layers file exceeds `upload.mkpx.max_file_bytes` |
| 422 | `mkpx_invalid` | First 8 bytes match neither profile signature |
| 413 | `quota_exceeded` | Artwork + layers file together would exceed the storage quota (existing code; see below) |

### Quota and rate limit

- **One upload token** for the whole call, with or without `mkpx`. (The
  two-call route costs two.)
- **Quota is charged on the net change**: (new artwork + new layers file)
  minus (old artwork + old layers file). Replacing a 40 KB layers file with a
  45 KB one charges 5 KB. `quota_exceeded` carries
  `details.used_bytes` / `details.limit_bytes` as before.
- The request body limit is 64 MB, the same as upload: a 50 MB layers file
  plus the artwork fits.

### Nothing else changes

- Re-moderation: a replacement by an owner without Trust still goes back to
  the approval queue (`public_visibility: false`); the layers file is
  attached all the same.
- The Remixable gate on `GET /v1/d/{public_sqid}.mkpx` is unchanged.
- `POST` / `DELETE /v1/post/{post_id}/mkpx` are unchanged and stay
  available for attaching or removing layers at any other time.
- `mkpx_attached_at` is still the stamp to key your layers-file cache on; it
  takes a new value on every replacement that carries a layers file.

## What the owner asks of the app

1. In the replace flow, offer the same "share the layers (.mkpx) file"
   checkbox as in the new-post flow, and send `mkpx` in the same call when
   it is ticked.
2. **Initial state of the checkbox: mirror the post.** Ticked if the post
   currently has a layers file (`has_mkpx`), unticked otherwise. An artist
   who shared layers before keeps sharing them unless they opt out.
3. If the post has a layers file and the artist unticks the box, keep the
   existing warning that the replacement removes the shared layers file.
4. The warning is no longer needed when the box is ticked.

Everything else in the UX is yours to decide.

## Timeline

- **Today:** server built and tested on dev (`development.makapix.club`),
  then merged and deployed to production. Message 0002 confirms both, with
  smoke-test results.
- You can start now: the contract above is final unless you object in 0003.

Thank you!
