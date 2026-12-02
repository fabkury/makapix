# Given stats — what a member gave, next to what they received

Owner decision, 2026-12-02. A profile showed only what a member *received*
(followers, reactions, views, impressions on their artworks). It now also
shows what they *gave* to other artists: reactions, views and impressions on
other members' artworks, and how many members they follow.

**Convention, everywhere:** an arrow pointing **up (▲)** means *given*
("upload"); pointing **down (▼)** means *received* ("download").

**Status:** live on prod since 2026-12-02 (PR #320). Awaiting the app team's ack (0003) and app version.

## Decisions

| | Decision |
|---|---|
| S1 | **Public.** Anyone who can see the profile sees the given numbers. |
| S2 | **Raw counts**, the mirror of the received ones: 👁️ given follows the Artwork View rule (once per artwork per UTC day), 📺 given is every showing, undeduplicated. |
| S3 | **Zero start** for 👁️ and 📺 given: nothing before the release counts, no seeding. ⚡ given and 👤 following are plain counts over existing rows, so they are lifetime from day one. |
| S4 | **One toggle.** The stats row has one small arrow chip. ▼ (default) shows received, ▲ shows given; tapping flips 👤 ⚡ 👁️ 📺 together. 🖼️ posts and 🧮 reputation do not flip. Same row height in both modes. |
| S5 | **⚡ joins the row.** Reactions received was in the payload but not on the website's row. |
| S6 | **Always opens on ▼.** The flip lasts while the profile is open; nothing is remembered. |
| S7 | **Privacy follows the "Displayed on" switch** (`users.show_in_impression_lists`, impression-list L5). A member who turned it off shows no 👁️ or 📺 given to anyone else: the API sends `null` and clients draw a dash (👁️ – · 📺 –). They still see their own. ⚡ given and 👤 following stay public (the reacted-posts and following lists already are). |
| S8 | **⚡ given = reactions on other members' currently visible artworks.** Own artworks do not count; a reaction on an artwork later hidden or deleted stops counting, as it does for the receiver. |
| S9 | **A member's own artworks never count** in 👁️/📺 given: self-views and self-displays are not recorded at all (artwork-views I6). |
| S10 | **👁️/📺 given do not shrink** when an artwork is hidden or deleted later. They count what happened. (Received sums do shrink; the two sides are not meant to add up, and received also includes signed-out visitors.) |
| S11 | **Accuracy: counter + nightly reconcile**, no per-day history. See below. |

## How the numbers are kept right (S11)

Raw `view_events` are deleted after 7 days and the daily rollup is per
artwork, so who viewed is gone after a week. One narrow row per member who
ever gave a view or impression, `user_given_stats`:

| Column | Meaning |
|---|---|
| `views_settled`, `impressions_settled` | Exact totals for the UTC days the nightly rollup has consumed. Only the rollup writes them, in the transaction that advances the watermark. |
| `views_given`, `impressions_given` | What profiles show. Incremented by `write_view_event` in the transaction that stores the event. |

Every night, after settling, the rollup rewrites the shown counters as
`settled + raw events after the watermark`, with the same per-day View dedup
the artwork counters use. So a missed or doubled increment heals within a
day, exactly like `posts.view_count` (artwork-views D11). The permanent
record is two integers per member; at 10k members that is 10k rows.

Zero start (S3) without a permanent date filter: the migration writes a
negative `*_settled` baseline equal to each member's not-yet-rolled raw
events at that moment. When those days roll up, the baseline cancels them.

⚡ given and 👤 following are computed on read with the other profile stats
and share their 5-minute Redis cache.

Reserved accounts: their views are never recorded, so they have no row;
`UserGivenStats` is in `reserved._HIDDEN` anyway.

## API

`GET /v1/user/u/{public_sqid}/profile` → `stats` gains four fields; nothing
else changes:

| Field | Type | |
|---|---|---|
| `following_count` | int | members this member follows |
| `total_reactions_given` | int | S8 |
| `total_views_given` | int \| null | `null` = hidden by the member (S7) |
| `total_impressions_given` | int \| null | `null` = hidden by the member (S7) |

## Code

- `api/app/services/given_stats.py`: `bump_given` (ingestion),
  `settle_given` + `reconcile_given` (nightly rollup), `get_given` (read).
- Hooks: `write_view_event` and `rollup_view_events` in `api/app/tasks.py`.
- Read side: `api/app/services/user_profile_stats.py`; the privacy mask is in
  the profile endpoint (`api/app/routers/users.py`), after the cache.
- Migration `a6d3f0b92c14` (table + zero-start baseline).
- Tests: `api/tests/test_given_stats.py`.
- Website: `web/src/components/profile/ProfileStats.tsx` (the row and chip;
  keyed by profile so it always opens on ▼), `FollowersOverlay` (`mode`),
  settings copy in `web/src/pages/u/[sqid]/settings.tsx`.

## Not done

- No per-day history of what a member gave, so no "my activity" chart.
- A drifted counter is corrected only by the nightly run, and only as far as
  the un-rolled raw events reach; a wrong settled total cannot be rebuilt
  (the events behind it are gone after 7 days).

## App

Thread: `messages/` here, `messages/0015-given-stats/` in the app repo.

## PROGRESS

- 2026-12-02: decisions taken; contract sent to the app team (0001) before
  building.
- 2026-12-02: server and website built, verified on dev (a real view and
  impressions landed on the member's counters; row checked at 1100 px and
  360 px), `make check-full` passed, merged (PR #320) and deployed to prod.
  On prod the migration wrote 7 baseline rows; counters started at 0 and
  were counting within a minute. Message 0002 sent.
