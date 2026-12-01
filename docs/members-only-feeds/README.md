# Members-only feeds

The Recent feed and the hashtag feeds are for signed-in members. The website
always sent logged-out visitors away from those pages, but until 2026-12-01
the API behind them answered anyone. Now the API enforces it too.

## The rule

A logged-out caller gets `401` (`code: unauthorized`, the same error Pulse and
search return) from:

| Endpoint | Notes |
|---|---|
| `GET /post/recent` | the Recent feed |
| `GET /post` with no scope | the same feed through the generic listing — what the web `/recent` page actually calls; includes `sort=random`, `promoted=false` and every filter-only request |
| `GET /post?hashtag=…` | a hashtag feed, also with `promoted=true` |
| `GET /hashtags/{tag}/posts` | a hashtag feed |

The same applies under `/v1`.

Three scoped listings on `GET /post` still answer logged-out callers, because
public pages need them:

| Scope | Used by |
|---|---|
| `owner_id=` | the artwork grid on public profiles (`/u/{sqid}`) |
| `reacted_by=` | the reactions tab on public profiles |
| `promoted=true` (no `hashtag`) | the Web Player on the public Recommended page |

`GET /feed/promoted`, single-post routes, profiles and the hashtag *list*
(`GET /hashtags`, `/hashtags/top`, `/hashtags/stats`) are unchanged.

## Where it lives

- `api/app/routers/posts.py` — `list_posts` (the scope check at the top) and
  `list_recent_posts` (`get_current_user`)
- `api/app/routers/search.py` — `list_hashtag_posts` (`get_current_user`)
- `api/tests/test_members_only_feeds.py`

## If you add a feed

A new site-wide or discovery listing should depend on `get_current_user`
unless a logged-out page needs it. A new filter on `GET /post` is members-only
by default: only the three scopes above open the listing to logged-out callers.

## Not covered

Physical players read feeds over MQTT and the frozen `/player/…` lookups, not
these routes. Rate limits and the wider anti-harvesting work are
`docs/protect-artworks/`.
