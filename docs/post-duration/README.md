# post-duration — artwork duration on the post page

The technical line under an artwork's title shows the artwork's total
duration in seconds: on the web post page (`web/src/pages/p/[sqid].tsx`), in
the grid overlay (`web/src/components/SelectedPostOverlay.tsx`, opened by
clicking a card in any `CardGrid`), and, by request, in the app (thread
`0019-post-duration` in the app repo). The formatter is shared:
`web/src/utils/formatDuration.ts`.

## Decisions (owner, 2026-12-05)

- **Source:** `total_duration_ms` from the post payload (clamped loop length,
  see `api/app/amp/metadata_extraction.py:compute_total_duration_ms`). No API
  change.
- **Format:** seconds to up to 3 significant digits, trailing zeros dropped,
  then ` s` — `Number((ms / 1000).toPrecision(3))`. 1250 → `1.25 s`,
  2000 → `2 s`, 102000 → `102 s`. No "loop" word.
- **Position:** right after frames×(W×H), before `≤ N colors / frame`.
- **Static posts** (`total_duration_ms` null): the item and its separator are
  left out.
- **Grid overlay (owner, 2026-12-05):** shows the duration *and* the
  `≤ N colors / frame` item it never had. Together they don't fit the
  overlay's single 384 px row, so the row became two:
  `date • frames×(W×H) • duration` / `≤ N colors / frame • size FORMAT`.
- **App:** the kickoff message went out before the web build, so both teams
  work at the same time.
