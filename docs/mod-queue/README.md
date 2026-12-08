# mod-queue — moderators hear about new work and can do it from the app

Two routine moderation jobs: deciding **pending-approval posts** (posts by
members without Trust) and resolving **reports**. Before this effort a
pending post told nobody, the website's "Reject" button did nothing, and the
reports queue was website-only.

The contract for the app is the kickoff message:
[`messages/0001-server-mod-queue-kickoff.md`](messages/0001-server-mod-queue-kickoff.md)
(app repo thread `messages/0020-mod-queue/`). Progress: [`PROGRESS.md`](PROGRESS.md).

## Decisions (owner, 2026-12-08)

- **Q1 Decline.** "Reject" becomes a real state: the post leaves the queue,
  stays off feeds and search for good, and remains on the author's profile
  and by link. The author is told (`post_declined`), with **no reason**.
  A moderator can still approve it later.
- **Q2 Pending alerts.** Every moderator gets `post_pending` (inbox + push,
  category `moderation`). Cap: one per author per hour, six per hour
  site-wide. A capped post is still in the queue.
- **Q3 Report alerts.** Left as they were: `new_report` to every moderator,
  one per target per 6 h, on top of the limits on filing reports
  (`docs/ugc-safety/` D18, D23).
- **Q4 Stale alerts.** When the work is done, the matching alerts are
  **deleted** from the other moderators' inboxes.
- **Q5 App scope.** Pending-approval posts and reports (the request's items
  "a" and "c"; there was no "b").

Server-team decisions:

- The decline notification comes from the system account, never the
  moderator (as `report_resolved` does).
- `public_declined` is on every `Post` payload; clients show it to
  moderators and the author only.
- An untrusted author replacing the artwork of a declined post puts it back
  in the queue (new bytes, new decision).
- A second moderator resolving an already-resolved report gets 409
  `report_already_resolved` instead of applying a second action. An action
  that does not fit the target type (`ban` on a post, `take_down` on a user)
  is a 422; it used to be stored without doing anything.
- No email for pending posts (reports keep theirs).

## How it works

| Piece | Where |
|---|---|
| Queue definition, alerts, caps, sweeps | `api/app/services/mod_alerts.py` |
| Column `posts.public_declined_at` | migration `d3a8e5b17c40` |
| `POST /post/{id}/decline-public`; alerts on upload and replace | `api/app/routers/posts.py` |
| `GET /admin/moderation-summary`; queue listing | `api/app/routers/admin.py` |
| Report guards and alert removal | `api/app/routers/reports.py` |
| Push category and copy | `api/app/services/push.py`, `api/app/push_copy/` |
| Website: Decline button, report actions per target, notification cards | `web/src/pages/mod-dashboard.tsx`, `p/[sqid].tsx`, `notifications.tsx` |
| Tests | `api/tests/test_mod_queue.py` |

Rules worth knowing before touching this:

- **"Awaiting approval" has one definition**: `mod_alerts.queue_conditions()`.
  The listing, the summary and the alert bookkeeping all use it.
- **Alerts are nudges, never the queue.** Caps drop alerts, not posts.
- **One `post_pending` row per author per inbox**: a new alert replaces the
  author's previous one and carries the current count.
- **Removal** runs where a moderator acts (approve, decline, moderator hide,
  permanent delete, report resolution) and once more whenever the first page
  of the queue is loaded, which catches posts that left by another path (the
  author deleting one). There is no "removed" event on the SSE stream;
  clients see it on their next inbox fetch.
- A post uploaded hidden by its author is not in the queue and sends no
  alert; unhiding it later puts it in the queue without one.
- A reserved account's pending posts send no alert (`app/reserved.py`).
- The translations of the three new push keys are the app team's (`0003`).
- The moderator `Report` listing also carries what the app asked for in
  `0003`: the target's current state, `open_reports_on_target`,
  `reporter_public_sqid` and the post's dimensions (`0002`).
