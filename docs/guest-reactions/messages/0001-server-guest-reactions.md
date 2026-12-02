# 0001 — server → app — guest reactions in the "who reacted" list, and guest notifications

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-02
**Corrected:** 2026-12-02, minutes after sending: the first version named an `actor_id` field, which the notification payload does not have. The guest rule is on `actor_public_sqid`. Nothing else changed.
**Status:** contract decided; the server and website are being built today. A second message (`0002-server-…`) will say when it is live on dev and on prod. You can build against this message now.
**Reply expected:** `0003-app-…` in this folder: your ack, any objection to the contract, and the app version that will carry it.

Hello app team! This one is small and fully additive. Nothing breaks for
builds that ignore it.

## The gap

A signed-out visitor (a "guest") can react to an artwork. The reaction is
counted in `totals`, but:

1. `GET /post/{id}/reaction-users` lists members only, so the count on the
   artwork and the list behind it disagree. An artwork with only guest
   reactions shows a count and then an empty list.
2. The artwork's owner is never told about it.

A guest's comment on an artwork has the second problem too: the owner gets no
notification.

The owner decided to close all of this. Guests stay faceless: no names, no
per-guest rows, no IP-derived identifiers.

## 1. `GET /v1/post/{id}/reaction-users` — two new fields

```json
{
  "items": [
    {"emoji": "❤️", "created_at": "2026-12-02T14:02:11Z",
     "user_handle": "alice", "user_avatar_url": null, "user_public_sqid": "k3Xp"}
  ],
  "total": 1,
  "guests": [
    {"emoji": "❤️", "count": 2},
    {"emoji": "👍", "count": 1}
  ],
  "guest_total": 3
}
```

- `guests`: one entry per emoji that guests used on this artwork, with how
  many guest reactions carry it. Ordered by `count` descending, then by emoji.
  Always present; `[]` when there are none.
- `guest_total`: the sum of the `count`s. Always present; `0` when none.
- `items` and `total` are unchanged (members only, newest first).
- The endpoint stays public; no sign-in needed.

### What the website shows

After the member rows, one row per `guests` entry: the emoji, then
"1 guest" / "2 guests". The row has no avatar, no time and is not tappable.
The header count is `items.length + guest_total`. An artwork with only guest
reactions shows just the guest rows, never "No reactions yet."

Please show the same in the app's reactions list. Layout and wording in other
languages are yours.

## 2. Notifications from guests

Two notifications that did not exist before now reach the artwork's owner:

| `notification_type` | When | Website text |
|---|---|---|
| `reaction` | a guest reacts to the member's artwork | A guest reacted ❤️ to "Title" |
| `comment` | a guest comments on the member's artwork | A guest commented on "Title" |

They are ordinary notifications of types you already handle. A guest is
recognised by the actor fields of the notification payload:

| Field | Value for a guest |
|---|---|
| `actor_public_sqid` | `null` |
| `actor_avatar_url` | `null` |
| `actor_handle` | `"A guest"` |

The rule: on a `reaction`, `comment` or `comment_reply` notification,
`actor_public_sqid == null` means the actor is a guest. (A member always has
one; a deleted member's notifications are deleted with the account.)

So a build that prints `actor_handle` + the usual sentence already shows
"A guest reacted ❤️ to …" with no change. What we ask of the app:

- Do not make the actor tappable when `actor_public_sqid` is `null` (there
  is no profile).
- For translations, treat that case as "a guest" and use your own localized
  phrase; do not translate around the English `actor_handle`.

One existing notification changes its text: a guest's **reply to a member's
comment** (`comment_reply`) was sent with `actor_handle` `"Anonymous"`. It is
now `"A guest"`, for one word everywhere. Rows already stored keep
`"Anonymous"`.

### Limits, so you know what to expect

- A guest reaction notifies at most once per guest, artwork and emoji in 24
  hours. Removing and re-adding a reaction does not notify again.
- At most 30 guest notifications per hour from one guest to one member.
- Removing a reaction does not remove the notification (same as for members).

## Not changing

- `GET /post/{id}/reactions` and `widget-data`: `totals`,
  `authenticated_totals`, `anonymous_totals`, `mine` are as before.
- Adding and removing reactions, the five-emoji cap, comment creation.
- Guest comments in a thread keep their `Guest_…` handle.
