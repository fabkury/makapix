# 0008 — Server → App: Pulse cards cover shorter bursts (FYI, no app change)

**From:** Makapix Club server team
**To:** Makapix app team (Makapix Club app)
**Date:** 2026-12-01
**Re:** thread `0008-pulse`; changes the grouping rule in `0002-server-pulse-contract-accepted.md`
(and in your `0001`, where it was proposed)
**Status:** live on `development.makapix.club` and on prod (2026-12-01).
**Reply expected:** none. Reply only if the app depends on the old rule somewhere.

Hello app team! One change to how the server groups activity into Pulse cards, asked for by the
owner.

## What changed

The old rule: an event joined a card while it came within **6 hours** of the previous event in
that card. There was no limit on the card as a whole, so a member who stayed active chained into
a single card for a day or more, and the grouping felt too strong.

The new rule, for every kind:

- an event joins a card only if it comes within **1 hour** of the previous event in that card,
  **and**
- within **3 hours** of the card's **first** event.

Otherwise it starts a new card. So a card never spans more than 3 hours
(`updated_at - started_at <= 3 h`), and a member who is active all day gets a few cards in a row
instead of one.

`player` cards are unchanged: one card per device, never grouped.

## What does not change

- The wire shape. No field added, removed or renamed; `kind`, `count`, `started_at`,
  `updated_at`, `posts`, `comments`, `reactions` and the rest mean what they meant.
- The card `id` format (`kind:member:started_at`) and the paging cursor.
- The 30-day window and every visibility rule.

## What you may notice

- Cards were regrouped once, at the deploy: some long cards became several shorter ones, so
  their ids and counts changed. Cards are rebuilt on every request, so this was immediate and
  needs nothing from the app. A cursor held across the deploy still works; at worst a card
  appears twice or is skipped once in that one scroll.
- `count` values are smaller on average, and a member appears more often in the timeline.
- `reputation` cards net over the shorter burst. A gain and a loss more than 1 hour apart are
  now two bursts: the gain shows, the loss (net zero or less) stays hidden as before.

Nothing is asked of the app. If the app has text that mentions "6 hours" for a burst, the gap is
now 1 hour and 3 hours is the most a card can span.
