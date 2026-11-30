# Reserved accounts — progress

## 2026-11-30
- Owner asked for the app-store review login to stop polluting the community
  (Pulse above all). Decisions R1–R9 in `README.md`, taken the same day.
- Built on `develop`: `api/app/reserved.py`, migration `b7e2d4f6a8c1`,
  `api/scripts/reserve_account.py`, Reserved tab on the Moderator Dashboard,
  26 tests in `api/tests/test_reserved_accounts.py`.
- Two things the first draft got wrong, both caught before prod:
  - The criteria must be lambdas. The plain-expression form of
    `with_loader_criteria` is not re-pointed at an alias when the entity is a
    JOIN target; `/user/me/remixes` failed on it in the full suite.
  - The dev API and worker do not reload code. A live check against the
    not-yet-rebuilt server ran the old code, and its delete-account probe
    deleted the dev copy of the review login. Rebuild first, and probe with
    a throwaway account.
- **Live on prod** (PR #307). The review login was reserved with the script:
  200 reactions, 56 comments, 6 comment likes, 5 follows and 1 post hidden;
  222 notifications deleted from members' inboxes. Checked read-only: a post
  it had reacted to went from 👍 3 to 👍 2 for everyone else and stays 3 with
  "mine" for the account; its profile is 404 for others; it is absent from
  public and moderator Pulse; the Reserved tab lists its history; sign-in as
  the account still works.
- Not done: views the account made before today remain in the view counters
  (see Known limits).
- Dev put back in order, at the owner's request: the review login was
  recreated on dev (same handle and email, new id and profile link, the prod
  account's password hash, so the same password works) and reserved with the
  script. Its two old dev posts are not restored. The throwaway
  `reserved-probe` account used for the live checks was released and deleted
  through the normal account-deletion task. The review login is the only
  reserved account on dev; create a new throwaway for any future probe.
