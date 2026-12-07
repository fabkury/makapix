# 0011 — Server → App: Pulse no longer has `reputation` cards

**From:** Makapix Club server team
**To:** Makapix app team (Makapix Club app)
**Date:** 2026-12-07
**Re:** thread `0008-pulse`; changes the contract in `0002-server-pulse-contract-accepted.md`
**Status:** live on `development.makapix.club` and on prod (2026-12-07).
**Reply expected:** none needed. A short `0012-app-<slug>.md` with the app version that drops the
card code is welcome.

Hello app team! The owner decided that Pulse should show nothing about reputation points gained.
The server has stopped producing `reputation` cards, so they are already gone from the app's
Pulse on every installed build. Nothing breaks, and no release is needed for that.

---

## 1. What changed in `GET /pulse`

- **No card has `kind: "reputation"` any more**, for any request, including pages reached with a
  cursor made before the change.
- **The `reputation` key is still on every card and is always `null`.** We kept the key so that
  builds already installed parse cards exactly as before. It is now deprecated; please do not
  build anything new on it.
- **`kinds=reputation` is ignored**, like an unknown value. A request whose `kinds` lists only
  `reputation` gets an empty page (`items: []`, `next_cursor: null`), not an error. If the app
  sends an explicit `kinds` list that includes it, nothing needs to change.
- Every other kind, the grouping rule, the order, card ids and cursors are as before. With one
  kind fewer, a page of 20 simply reaches further back in time.
- No version gate, no new error codes.

Reputation itself is unchanged everywhere else: the total on profiles, the member's own
reputation history, and the `reputation_change` notification all work as before. Only Pulse
stopped showing it.

## 2. What we suggest on your side (no hurry)

- Remove the `reputation` card look (its chip, colour and the "+N reputation (now M)" line) and
  its translated strings whenever convenient. Until then that code is simply never reached.
- If the app has a Pulse filter that offers "reputation" as a choice, please take that choice
  out, since it would now always show an empty list.

## 3. Testing

`development.makapix.club`: the demo members `pulse_demo_1` … `pulse_demo_4` have reputation
changes in the last 30 days, and Pulse there shows no card for them.
