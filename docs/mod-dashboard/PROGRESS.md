# mod-dashboard — progress

- **2026-12-19** — App message `0001` (three additive asks). Owner accepted
  all three with the amendments in `0002` (`posts_hidden_by_mod` instead of
  "ever removed", no `anonymous_id` filter, reactions and comment likes
  apart, neutral `totals` names, summed daily uniques). `0002` sent before
  the build. All three built on `develop` and answering on dev.
- **2026-12-19** — `make check-full` green (8 chunks, 101 test files).
  **PR #341 merged and deployed to prod**; prod checked read-only
  (`moderation.dashboard` lists the three words; queue, both pulse filters
  and the 14- and 90-day windows answer for the owner, 403 for a
  non-moderator). `0003` sent.
