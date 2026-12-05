# post-duration — progress

- [x] 2026-12-05 — Decisions (README); message 0001 pushed to the app repo
      (`messages/0019-post-duration/`)
- [x] 2026-12-05 — Web: duration item on the post page's technical line
- [x] 2026-12-05 — Verified on dev (8pXL 2560 ms → `2.56 s`; static 4vQK
      has no item); `make check-full` green (8/8 chunks)
- [x] 2026-12-05 — PR #328 (branch `post-duration` cut from main + cherry-pick,
      because develop holds unshipped live-updates-push) merged; `make deploy`
      on prod. Prod check: Jdq4 → `1.84 s`, K6S5 → `10.6 s`
- [x] 2026-12-05 — Grid overlay: duration + colors/frame on two technical
      rows; verified on dev (/recommended at 1200 px, /u/t5 at 390 px, static
      posts omit the duration, no row overflows)
- [ ] Awaiting app 0002: ack + app version
