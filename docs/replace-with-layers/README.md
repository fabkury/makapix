# replace-with-layers

Share a layers file (`.mkpx`) in the same call that replaces a post's
artwork. Amends `docs/mkpx-upload/` (D4 and contract §10.1).

## Why

Replacing an artwork dropped the attached layers file and
`POST /post/{id}/replace-artwork` could not carry a new one. The gap dates
from when the replace flow belonged to the web editors, which never produced
layers files. Those editors are retired; the app is the only client that
replaces artwork, and it always has a layers file to offer. The two-call
workaround (replace, then `POST /post/{id}/mkpx`) was not atomic and cost two
upload tokens.

## Decisions (owner, 2026-12-03)

| # | Decision |
|---|---|
| R1 | `replace-artwork` takes an optional multipart field `mkpx`, with the acceptance rules of the upload endpoint. |
| R2 | Field omitted: an attached layers file is dropped, as before (mkpx-upload D4 stands: the layers file always describes the visible artwork). |
| R3 | Atomic: a refused layers file or artwork leaves the post on its old artwork and old layers file. |
| R4 | One upload rate-limit token for the whole call. |
| R5 | Quota is charged on the net change: (new artwork + new layers) − (old artwork + old layers). |
| R6 | No config flag. The response `post` carries `has_mkpx`, `mkpx_file_bytes`, `mkpx_attached_at`; a server without the change returns no `has_mkpx` key. |
| R7 | App UX wish: the "share layers" checkbox in the replace flow starts ticked if the post has a layers file. |
| R8 | `_server.mkpx_at_upload` in the provenance zone records whether the replacement carried a layers file. |

## Where the code is

- `api/app/routers/posts.py` — `replace_artwork`
- Tests: `api/tests/test_mkpx.py` (replace section)
- App thread: `messages/0017-replace-with-layers/` in the app repo; our copy
  in `messages/` here.

See `PROGRESS.md` for status.
