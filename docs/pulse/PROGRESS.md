# Pulse — progress

## 2026-11-25
- App proposal `0001` read. Owner chose: accept and build now, API + website,
  through to prod; `joined` left out of v1; `player` cards show the model
  only; signed-in only; 30 days of history; a bump re-surfaces a post; website
  page in the nav and as the signed-in landing page (decisions P1–P7 in the
  README).
- Reply `0002-server-pulse-contract-accepted.md` pushed **before** building,
  at the owner's request, so the app team could work in parallel.
- Built on `develop`:
  - `GET /v1/pulse` (`api/app/services/pulse.py`, `routers/pulse.py`,
    `PulseCard` schemas). No migration. The moderator endpoint's preview
    helper moved into the service and is shared.
  - Website: `/pulse`; `/` now redirects members to it and visitors to
    `/welcome`; the Recent feed moved from `/` to `/recent`; a fifth nav icon,
    with the phone header tightened so it still fits at 360 px and 320 px.
  - Tests: `api/tests/test_pulse.py` (25).
- Dev live check:
  - The endpoint answered 401 without a token and 200 with one, in about
    60 ms, over the public HTTPS URL.
  - With demo activity it returned all eight kinds, grouped as specified.
  - In a headless browser at desktop and phone widths: `/` landed on
    `/pulse`, 12 cards rendered, `/recent` showed the feed, and a signed-out
    visitor was sent to `/welcome` from both `/` and `/pulse`.

- `make check-full` green → PR #298 merged → `make deploy` on prod.
  - No migration to run.
  - Prod check: 401 without a token; with one, 200 in about 0.24 s and a
    first page of 50 cards (likes, posts, comments, promoted, reputation)
    with more behind it; `/`, `/pulse` and `/recent` serve; no API errors in
    the logs.
- Reply `0003-server-pulse-live.md` pushed.

## 2026-11-30 — card looks and reaction emoji
- Owner asked for the card kinds to be mildly distinct and for `likes` cards
  to show the member's emoji on each artwork. Chosen: per-kind layout plus a
  colour chip; wording "reacted to"; app message = emoji is contract, styling
  is FYI.
- Server: `PulseCard.reactions` (`PulsePostReactions`), filled in `_hydrate`
  for `likes` cards only. No migration. Test added in `test_pulse.py`.
- Website: `pulse.tsx` reworked (see README, "Each kind looks different").
- Dev check in a headless browser at 900 px and 360 px with all eight kinds
  (`posts`/`remixes`/`promoted` cards injected in the browser, since dev has
  none): chips, layouts, a five-emoji stack and the badge fallback all drew
  correctly. `pulse_demo_1` got extra emoji on two artworks for this.
- Message `0005-server-pulse-reaction-emoji.md` sent to the app team (thread
  `0008-pulse` in their repo).
- `make check-full` green → PR #305 merged → `make deploy` on prod. Prod
  check: 401 without a token; with one, 200 in about 0.11 s, every `likes`
  card with a `reactions` entry per artwork and `null` on the other kinds;
  the page drew chips and emoji stacks in a headless browser; no API errors.

- Follow-up the same day: badge art drawn for `early-adopter` (sprout),
  `master` (crown), `moderator` (shield) and `top-contributor` (star) at
  64/32/16 px, medallions in the manner of `roots`; the `likes` chip changed
  from 👍 to ⚡ (the Club's symbol for reactions).

## 2026-12-01 — shorter bursts

- The owner found the grouping too strong: the 6-hour rule was a gap between
  consecutive events with no cap, so a steadily active member chained into
  one card for a day or more.
- New rule, all kinds: an event joins a card only within **1 hour** of the
  previous event (`BURST_GAP`) and within **3 hours** of the card's first
  event (`MAX_BURST_SPAN`); otherwise it starts a new card. `player` still
  never groups. Nothing stored, so no migration: cards are rebuilt per request.
- Known consequence, accepted by the owner: reputation nets over shorter
  bursts, so a gain can show even though a loss more than an hour later
  cancelled it.
- The owner first asked for a 3-hour gap and a 6-hour cap, then settled on
  1 hour and 3 hours the same day, before anything was deployed.
- App team told in `messages/0008` (no app change needed; card ids and
  boundaries shift once).

## 2026-12-01 — like count on Pulse comments
- Owner request: a comment (or reply) on a card shows how many likes it has,
  as a tiny `❤️ N`; nothing when it has none. Owner chose the heart (the
  comment widget's symbol). Placement: first under the bubble at its
  bottom-left, changed the same day to a bordered pill that straddles the
  bubble's bottom border at the lower-right (0009 §2 corrected in place).
- API: `PulseComment.like_count` (additive), counted in `_hydrate` for the
  comments the page shows; a reserved account's like is not counted (test).
- Checked on dev in a browser at desktop and phone width. Two demo comments
  got likes for this (`pulse_demo_2`'s newest: 2; `pulse_demo_3`'s reply: 1).
- App team told in `messages/0009`; pushed to the app repo thread
  `messages/0008-pulse/` together with `0008`, which had not been pushed.
- **Live on prod 2026-12-01 (PR #316).** Prod check: `/v1/pulse` 401 without a
  token; the service returns `like_count` on every comment (several real
  comments with 1 or 2 likes); the deployed web build carries the badge.

## Demo data left on dev (for the app team's testing)

The dev database had no activity newer than August, so Pulse was empty. Four
users `pulse_demo_1` … `pulse_demo_4` were created with likes, comments, two
badges, reputation changes and one registered player. Their cards age out of
the 30-day window on 2026-12-25. To remove them sooner, delete those users'
rows from `reactions`, `comments`, `badge_grants`, `reputation_history` and
`players`, then the users.

`posts`, `remixes` and `promoted` cards need real uploads or a promotion on
dev; three posts were re-timed for the check and put back afterwards.

## Open
- ~~App team builds the page against 0002 and tells us the release version.~~
  Done: `messages/0004` — Pulse shipped in app **1.15.0** (Android versionCode 44
  on Play production 2026-11-25; iOS build 37 in App Review, auto-release).
  Thread closed from their side.
- Owner click-test of `/pulse` on prod (the browser check was done on dev).
- ~~App reply to `0005` and `0006`.~~ Done: `messages/0007` — the app shows
  the per-artwork emoji, the ⚡ for `likes` and the per-kind looks (our eight
  colours) in **1.20.0**, built but not released yet; they fill in build
  numbers and dates in that file on release day. Nothing asked of us.
- `joined` cards, if the owner wants them later (see README, P2).
- `0008` (shorter bursts) is an FYI; no reply expected.
- App reply to `0009` (`0010-app-…`): ack + the app version that shows the
  comment like count.
- ~~App reply to `0009`.~~ Done: `messages/0010` — like badge on Pulse
  comments ships in app **1.22.0**; nothing asked of us.

## 2026-12-07 — reputation cards retired

Owner decision: Pulse shows nothing about reputation points gained (README,
P8). `reputation` left `PULSE_KINDS`, its event query and hydration are gone
from `services/pulse.py`, and the web card code is gone from `pulse.tsx`. The
`reputation` key (always null) and the kind literal stay in the schema for
installed app builds. Test: `test_reputation_changes_make_no_cards`. App team
told in `messages/0011` (FYI, delivered to the app repo; an optional `0012-app-…` with the app version
that drops the card code).

Live on prod 2026-12-07 (PR #333): prod Pulse returns no reputation card.
