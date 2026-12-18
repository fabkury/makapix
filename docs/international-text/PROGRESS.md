# Progress

- 2026-12-18: review of the revamped website. CJK and emoji fine. Three
  defects: long unbroken strings overflow, stacked combining marks overlap
  neighbours, UTF-16 counting/cutting.
- 2026-12-18: kickoff `0001-server-…` sent to the app team (thread 0022),
  including the owner's request that they review the whole app.
- 2026-12-18: server cap on combining marks (handles refused, other text
  trimmed), `max_combining_marks` on `/config`.
- 2026-12-18: website fixes (commit 8c51d05): `overflow-wrap: break-word`
  site-wide (`anywhere` was tried and re-flowed /about and /guide/makers);
  search user cards fixed (unstyled `<Link>`); code-point counting in
  `web/src/lib/text.ts`; mention scanning by whole code point. Decided NOT
  to clip member-text boxes: 4 marks stay within a line, and clipping would
  cut legitimate Thai/Vietnamese marks.
- 2026-12-18: live on dev; verified over HTTPS (`max_combining_marks`,
  `too_many_marks`, trimming on a profile write) and by the worst-case
  browser pass (CJK, emoji, 4-mark runs, long words; 390 and 1280 px; no
  overflow). Not on prod: the owner is holding the release.
- Before prod: re-check prod data for runs of more than 4 marks; send
  `0002-server-…` to the app team (live on dev + mention scanning note).
- 2026-12-18: owner keeps the limit at 4 and asked for a log line on each
  trim; added, plus one on each refused handle. Verified in dev's API log.
- 2026-12-18: pre-prod re-check of prod data: no handle, bio, tagline,
  title, description or comment holds a run of more than 4 combining marks
  (1 non-ASCII handle, 9 bios, 1 tagline, 171 titles, 373 descriptions, 158
  comments scanned), so the cap changes nothing already stored. App reply
  `0003` received (ack; app fixes ship after 1.31.0).
- 2026-12-18: **live on prod** (PR #339, deployed 16:44 UTC). Checked over
  HTTPS: `/config` `max_combining_marks: 4`; 6 marks in a handle →
  `too_many_marks`; site CSS carries `overflow-wrap: break-word`; pages 200.
  `0004-server-…` (live on prod) sent to the app team.
