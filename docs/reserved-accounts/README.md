# Reserved accounts

A reserved account is a real login that keeps working while everything it
does stays out of the community. The first one is the test account submitted
to the app stores: reviewers sign in, react and comment on every release, and
none of that may reach members.

Code: `api/app/reserved.py` (read it first; the module docstring is the
design in brief). Tests: `api/tests/test_reserved_accounts.py`.

## What members see

Nothing. For everyone except the account itself:

- its reactions, comments, comment likes and follows are not shown and not
  counted anywhere (artwork pages, feeds, Pulse, profiles, stats, players);
- its profile does not exist (404), and it is absent from search, member
  lists and counts;
- its artworks are never public;
- it causes no notifications, and its views are not recorded.

The account itself sees a normal Club: its own reactions, comments and
follows are there, and counts include them. That is deliberate. A reviewer
who sees their comment vanish would report a broken app.

The web and mobile clients know nothing about any of this. There is no flag
in any payload.

## Decisions

| | Decision |
|---|---|
| R1 | Shadow, not block. Writes succeed and are stored; they are hidden on read. |
| R2 | Server-side and central: one ORM-level filter, not a condition per query. |
| R3 | Identity is locked: handle and email cannot change, the account cannot be deleted, by itself or by a moderator. |
| R4 | No standing: no reputation, badges, roles or auto-approval. |
| R5 | Out of moderators' reach: it cannot be banned, hidden or deactivated, and is absent from moderation lists. |
| R6 | Reports it files still reach the moderation queue, labelled "(reserved account)". Store review tests that flow, and a report is not community-visible. |
| R7 | Its activity stays visible to moderators in one place: Moderator Dashboard → Reserved. |
| R8 | Reserving is an operator action per environment, not a migration. The account is named on the command line, never in this public repository. |
| R9 | When an account is reserved, the notifications it already caused are deleted. Everything else is kept and hidden. |

## How it works

- **`users.reserved`** marks the account.
- **Read filter.** A `do_orm_execute` listener adds a criteria to every ORM
  SELECT: `users` rows that are reserved are dropped, and so is every row of
  the tables in `_HIDDEN` whose member column points at a reserved account.
  It applies inside subqueries, joins, `EXISTS`, aliases and relationship
  loads, so counts and lists are covered without touching them.
- **The account's own requests** run with the filter off: `get_current_user`
  calls `enter_as`, which flags the request's session. Those requests also
  skip the shared Redis cache in both directions.
- **Opt-in for code that must see the account**: `see_reserved(db)` for a
  block, `.execution_options(include_reserved=True)` for one statement. Used
  by sign-in (the whole `/auth` router), the handle-taken check, and the
  moderator feed.
- **Write side.** `SocialNotificationService` creates nothing for a reserved
  actor; view and site events are not recorded.
- **Lock.** A `before_flush` listener refuses changes to the attributes in
  `_LOCKED_ATTRS` and refuses deleting the row (403).
- **Deletes still reach hidden rows.** `ReservedAwareSession.delete()` runs
  ORM delete cascades unfiltered, or deleting an artwork would fail on a
  reserved member's reactions and comments.

## Rules for new code

- A new table that records something a member did: add it to `_HIDDEN`.
- **Raw SQL is not filtered.** A `text()` or Core SELECT over member activity
  needs its own `users.reserved` condition. Bulk UPDATE/DELETE are unfiltered
  on purpose.
- Denormalized counters are not filtered either. Keep reserved accounts out
  at write time, as the view counters do.
- Never expose `reserved` in an API payload.

## Operating

```bash
# inside the api container; --dry-run reports without writing
python /workspace/api/scripts/reserve_account.py --email <address>
python /workspace/api/scripts/reserve_account.py --email <address> --release
```

`--release` makes the account an ordinary member again; its stored activity
reappears, the deleted notifications do not.

## Known limits

- Views the account made before it was reserved stay in the view counters
  (at most a few dozen across all artworks). Raw view events expire after 7
  days, so they cannot be subtracted afterwards.
- A reserved account cannot own a physical player (the device's sign-in
  would not find its owner).
- Cached pages (5–10 minutes) may show the old numbers right after an
  account is reserved.
