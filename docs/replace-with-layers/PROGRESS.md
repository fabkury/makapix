# replace-with-layers — progress

- [x] 2026-12-03 — Decisions R1–R8 (README); message 0001 pushed to the app
      repo (`messages/0017-replace-with-layers/`)
- [x] 2026-12-03 — `replace_artwork` takes `mkpx`; response carries the three
      layers-file fields; quota on the net change; tests in `test_mkpx.py`
- [x] 2026-12-03 — Docs: `http-api/posts.md`, mkpx-upload PLAN D4 and
      contract §10.1 amended
- [x] 2026-12-03 — `make check-full` green (94 test files); dev smoke through
      the public API: replace with layers (download byte-identical), bad file
      422 with the post untouched, replace without layers drops
- [x] 2026-12-03 — PR #325 merged; `make deploy` on prod. Prod check: the
      running API lists `mkpx` on `replace-artwork`. No write round trip on
      prod (no smoke account exists there)
- [x] 2026-12-03 — Message 0002 (live on dev and prod) pushed to the app repo
- [x] 2026-12-03 — Prod write round trip run on a new reserved smoke account
      (handle `mkpx_smoke`): same five steps as dev, same results; test post
      deleted. Message 0002 edited to say so
- [ ] Awaiting app 0003: ack + app version
