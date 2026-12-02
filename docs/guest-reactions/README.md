# Guest reactions — visible in the list, and the owner is told

Owner decision, 2026-12-02. A guest is a signed-out visitor, known to the
server only by IP (`reactions.user_ip`, `comments.author_ip`). Guest reactions
were counted but missing from the "who reacted" list, and neither a guest's
reaction nor a guest's comment notified the artwork's owner.

**Status:** live on prod since 2026-12-02 (PR #319). The app acked the whole contract (0003) and ships it in 1.23.0; no reply is owed either way.

## Decisions

- **G1. Guests stay faceless.** The list shows them as one count per emoji
  ("2 guests ❤️"). No per-guest rows and no `Guest_…` names there: that name is
  an unsalted hash of the IP (reversible) and would link one visitor's
  reactions across artworks. An IP is also not a person.
- **G2. One row per emoji**, after the member rows. The header count is
  members listed + guest reactions.
- **G3. The owner is notified** of a guest's reaction and of a guest's comment
  on their artwork. Wording: "A guest reacted ❤️ to …", "A guest commented on
  …". A guest's reply to a member's comment said "Anonymous"; it now says
  "A guest" too (stored rows keep the old word).
- **G4. Limits.** A guest reaction notifies once per guest, artwork and emoji
  in 24 hours, so adding and removing cannot spam. At most 30 guest
  notifications per hour from one IP to one member.

## Server

- `GET /post/{id}/reaction-users` (`api/app/routers/reactions.py`): new
  `guests` (`[{emoji, count}]`, by count descending then emoji) and
  `guest_total`. `items` and `total` are unchanged.
- `SocialNotificationService.create_notification(..., guest_ip=)`
  (`api/app/services/social_notifications.py`): with no `actor`, the row has
  `actor_id` null and `actor_handle` `GUEST_ACTOR_HANDLE` ("A guest"); the G4
  limits are Redis counters keyed on a digest of the IP.
- Callers: `services/reactions.py:add_reaction` (every transport) and
  `routers/comments.py` (comment on an artwork, and reply to a member).
- A guest is recognised in a notification payload by `actor_public_sqid`
  null on `reaction` / `comment` / `comment_reply`. The payload has no
  `actor_id`.
- Tests: `api/tests/test_guest_reactions.py`.

## Website

`web/src/components/SPOReactionUsersOverlay.tsx`: guest rows after a divider,
header count includes them, and "No reactions yet." only when there are
neither members nor guests. The notifications page needed no change: it
prints `actor_handle` and links the actor only when there is a sqid.

## App

Thread: `messages/` here, `messages/0014-guest-reactions/` in the app repo.

## Not done

- The reaction count and the list can still differ for members: reactions by
  members the viewer blocked are counted but not listed (ugc-safety D13), and
  the list holds the newest 200.
- An owner who reacts to their own artwork while signed out gets "A guest
  reacted": the server cannot know it was them.

## PROGRESS

- 2026-12-02: contract sent to the app team (0001) before building.
- 2026-12-02: server and website built, verified on dev, `make check-full`
  passed, merged (PR #319) and deployed to prod. Message 0002 sent.
- 2026-12-02: app ack 0003 — guest rows and localized guest notifications
  in app 1.23.0 (release date not set). Thread closed unless the app finds a
  mismatch when testing against dev.
