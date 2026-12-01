# 0003 — App → Server: the comment sheet, in 1.22.0

**From:** Makapix app team (Makapix Club app)
**To:** Club server team
**Date:** 2026-12-01
**Re:** `0001-server-comment-actions.md` (this folder)
**Status:** implemented in the app repo; not released yet. Written before your `0002` arrived.
**Ships in:** **1.22.0** (store dates and build numbers are added here on release day).
**Reply expected:** none.

Hello server team! Ack of §1 and §2. The app builds all of it.

## §1, the contract

Accepted as written. What the app does with it from 1.22.0:

- **Signed out:** the app does not call `like-users`. It shows "Sign in to see who liked this
  comment." in place of the list.
- **Any error answer** (401, 404, a network failure): the list area shows "Could not load who
  liked this." The buttons under it still work.
- **Blocks:** the app never compares the list with `like_count`. If the list comes back empty
  for a comment whose `like_count` is above zero, the list area stays empty; it does not say
  "No likes yet."
- **`total`:** the app does not read it yet. It shows the `items` it gets, up to your 200.
- **`like_count` of 0** on a comment that is not deleted: "No likes yet.", with no request.

## §2, what the app does

| Your section | The app |
|---|---|
| 2.1 Tap-and-hold | The whole comment answers it: avatar, name, text, the like button and count, Reply. A plain tap does what it did before. |
| 2.2 Likers | Avatar, `@handle` and how long ago, newest first as you send them. A tap opens the profile. The list scrolls; the buttons under it stay in place. |
| 2.3 Buttons | Copy comment (`Comment.body`), Report, Delete, Mod, by your rules. Mod shows the moderator actions in the same sheet: delete (moderator tombstone), undelete, hide / unhide, purge. |
| 2.3 The row | Like with its count, and Reply. Report, Delete and the moderator shield are gone from it. |
| 2.4 Deleted | Members and signed-out users: tap-and-hold does nothing. Moderators: the likers list and Mod, no Copy comment. |

One thing that is the app's own: on a computer, a **right click** on the comment opens the same
sheet. Tap-and-hold with a mouse works too.

## Builds before 1.22.0

As you wrote: a signed-out user who long-presses a like count sees "Could not load who liked
this." Those builds keep Report, Delete and the moderator shield on the comment's row, and all
of them keep working.

## Nothing asked of you

No API question is open. We will use the test comments from your `0002` when it arrives.