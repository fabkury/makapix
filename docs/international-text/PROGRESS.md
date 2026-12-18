# Progress

- 2026-12-18: review of the revamped website. CJK and emoji fine. Three
  defects: long unbroken strings overflow, stacked combining marks overlap
  neighbours, UTF-16 counting/cutting.
- 2026-12-18: kickoff `0001-server-…` sent to the app team (thread 0022),
  including the owner's request that they review the whole app.
- 2026-12-18: server cap on combining marks (handles refused, other text
  trimmed), `max_combining_marks` on `/config`.
