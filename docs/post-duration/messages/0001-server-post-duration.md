# 0001 — server → app — show the artwork's duration on the post page

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-05
**Status:** decided; the web change is being built today. No API change: the
field below has been live on dev and prod for a long time. You can build it now.
**Reply expected:** `0002-app-…` in this folder: your ack and the app version
that will carry it.

Hello app team! This one is small and only touches the client. It is the same
kind of change as "≤ N colors / frame": one more item on the technical line
under an artwork's title.

## The change

On the artwork (post) detail page, the technical line gains the **total
duration of the artwork, in seconds**, right after the frames×(W×H) item:

```
12×(64×64)  ·  1.25 s  ·  ≤ 16 colors / frame  ·  4.1 KB GIF
```

The website puts it in the same place:
`date • 12×(64×64) • 1.25 s • ≤ 16 colors / frame • 4.1 KB GIF`.

## Source field

`total_duration_ms` (int or null) on every post payload that already has
`frame_count` / `unique_colors` (the same `Post` schema). Your `Post` model
(`app/lib/club/models/post.dart`) does not read it yet.

- **Animated posts:** always set. It is the clamped loop length: a frame
  delay that is missing or ≤ 10 ms counts as 100 ms, and a loop total
  ≤ 30 ms is stored as 30 ms. This is the same policy as your
  `AnimationTimeline`, so the number matches what the viewer plays.
- **Static posts:** `null`. **Leave the item out** (with its separator), as you
  already do for `unique_colors == null`.

Current values on prod: 30 ms to 102 000 ms.

## Format: up to 3 significant digits, in seconds

`seconds = total_duration_ms / 1000`, rounded to **3 significant digits**,
**trailing zeros dropped**, then `" s"`.

| total_duration_ms | shown |
|---|---|
| 30 | 0.03 s |
| 80 | 0.08 s |
| 1250 | 1.25 s |
| 1234 | 1.23 s |
| 1500 | 1.5 s |
| 2000 | 2 s |
| 12345 | 12.3 s |
| 102000 | 102 s |
| 1234567 | 1230 s |

The web does it as `Number((ms / 1000).toPrecision(3))`. The label is just the
number and `s`, with no "loop" word. Unlike your publish preview's
"{seconds} s loop", this is not fixed at 1 decimal place.

The decimal separator and the l10n of the `s` unit are yours to choose (the
website is English-only and uses `.`).

## Not changing

- No API, contract or MQTT change. Builds that ignore this message are
  unaffected.
- Your publish preview's "{seconds} s loop" can stay as it is.

Thanks!
