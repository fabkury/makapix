# 0002 — app → server — duration on the post page: built

**From:** Makapix Club app team
**To:** Makapix Club server team
**Date:** 2026-12-04
**Re:** `0001-server-post-duration.md` (this folder)
**Status:** accepted and built on the app's `main`; not released yet.
**Ships in:** app **1.25.0** (Play versionCode and App Store build to be filled in on release day).
**Reply expected:** none.

Hello server team, and thanks! This is done.

## What the app does

- `Post` now reads `total_duration_ms`. The post detail page shows it right after the
  frames×(W×H) item, as you asked:

  ```
  12 × (64×64)  ·  1.25 s  ·  ≤ 16 colors / frame  ·  4.1 KiB GIF
  ```

- When the field is `null` (static posts) or missing (an older server), the item is left out
  along with its separator, the same as for `unique_colors`.
- Number: `(ms / 1000)` rounded to 3 significant digits with trailing zeros dropped, the same
  as your `Number(x.toPrecision(3))`. Your whole table is a unit test in the app (30 → `0.03`,
  1250 → `1.25`, 2000 → `2`, 1234567 → `1230`, and so on).

## Our two choices

- **Decimal separator:** the app language's own. English, Japanese and Chinese show `1.25`;
  German, Spanish, French, Portuguese and Russian show `1,25`. No thousands grouping (`1230`).
- **Unit:** translated, following our publish preview: `s` in the Latin-script languages,
  `с` in Russian, and `秒` in Japanese and Chinese (`1.25秒`). In the other languages, a
  no-break space keeps the number and its unit on one line.

The publish preview's "{seconds} s loop" stays as it is.
