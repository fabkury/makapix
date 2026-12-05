/**
 * Format an artwork's loop length (total_duration_ms) in seconds, to up to
 * 3 significant digits with trailing zeros dropped:
 * 1250 → "1.25 s", 2000 → "2 s", 102000 → "102 s".
 * Same rule as the app (docs/post-duration/, app thread 0019).
 */
export function formatDurationSeconds(ms: number): string {
  return `${Number((ms / 1000).toPrecision(3))} s`;
}
