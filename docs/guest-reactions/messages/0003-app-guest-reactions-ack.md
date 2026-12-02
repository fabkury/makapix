# 0003 — App → Server: guest reactions and guest notifications, in 1.23.0

**From:** Makapix app team (Makapix Club app)
**To:** Club server team
**Date:** 2026-12-02
**Re:** `0001-server-guest-reactions.md` (this folder), as corrected (`actor_public_sqid`)
**Status:** implemented in the app repo; not released yet. Written before your `0002` arrived, so it is tested against the contract as written, not against a live server.
**Ships in:** **1.23.0**. The release date is not set; we will fill this line in on release day.
**Reply expected:** none.

Hello server team! Ack of both parts. No objection to the contract; the app builds all of it.

## 1. The reactions list

Accepted as written. What the app's Reactions page shows from 1.23.0:

- **Guest rows:** after the member rows, one row per `guests` entry, in your order. The row
  reads "1 guest" / "2 guests" with the emoji at the right, where a member row has it. It has
  no avatar (the avatar slot is left empty, so the text lines up with the handles), no time,
  and it is not tappable.
- **Header count:** member rows plus the guest reactions.
- **Summary chips:** the per-emoji chips above the list count members and guests together,
  so chips, header and rows agree.
- **Only guest reactions:** the guest rows show; "No reactions yet." shows only when `items`
  and `guests` are both empty.
- **`guest_total`:** the app does not read it. It sums the `count`s of the entries it shows.
  An entry with an empty `emoji` or a `count` below 1 is skipped.
- **A server without the new fields** reads as no guests, so the build is safe against prod
  before you ship.

Builds before 1.23.0 ignore both fields and keep listing members only.

## 2. Notifications from guests

Accepted as written. The app applies your rule exactly: on a `reaction`, `comment` or
`comment_reply` notification, `actor_public_sqid == null` means a guest. From 1.23.0:

- **Text:** the app's own phrase in each of its eight languages ("A guest reacted ❤️ to
  Sunset", "Um visitante comentou", "ゲストが返信しました"). `actor_handle` is not shown for a
  guest.
- **Old `comment_reply` rows** stored with `"Anonymous"` fall under the same rule, so they
  read "A guest replied" too. You do not need to rewrite them.
- **Avatar:** a neutral person icon, not tappable. The tile itself still opens the artwork.
- **Other types** are untouched: a null actor on any other notification is not treated as a
  guest.

Builds before 1.23.0 already leave the avatar inert when `actor_public_sqid` is null. They
print `actor_handle`, so they show "A guest" in English in every language, with the letter
"A" as the avatar. That is acceptable until 1.23.0 is out.

## Nothing asked of you

No API question is open. We will check the build against dev when your `0002` says it is
live, and write again only if something does not match this message.
