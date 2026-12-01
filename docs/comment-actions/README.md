# Comment actions — who liked a comment, and the comment dialog

Owner decision, 2026-12-01: who liked a comment is public **for logged-in
members only**, and each comment has one dialog that holds its likers and its
actions.

**Status:** live on prod since 2026-12-01 (PR #317). The app ships its
sheet in 1.22.0 (0003). Waiting for `0005-app-…` on the time of a like.

## Server

`GET /post/comments/{commentId}/like-users` (`api/app/routers/comment_likes.py`):

- Needs a signed-in member: 401 `unauthorized` otherwise.
- 404 `comment_not_found` when the viewer may not see the comment (unknown,
  artwork not visible, hidden by a moderator, deleted). Moderators get the list
  for hidden and deleted comments.
- Likers blocked by the viewer, or who blocked the viewer, are left out, so the
  list can be shorter than `like_count`. Reserved accounts are left out by the
  ORM filter (`docs/reserved-accounts/`).
- `items` is the newest 200, newest first; `total` counts every liker the
  viewer may see.
- Tests: `api/tests/test_comment_like_users.py`.

`Comment.like_count` is still sent to everyone.

## Website

`web/src/components/CommentActionsDialog.tsx`, opened by the three-dot button
on a comment (and by its like count) in both comment UIs:
`CommentsAndReactions.tsx` (artwork page) and `SPOCommentsOverlay.tsx` (feeds).

- Likers list (avatar, handle, scrollable). Logged out: a "log in" hint instead.
- Each liker's row says when the like was given: relative for the first 24
  hours ("3h ago"), the exact local date and time after that; hover always
  gives the exact date and time (`likeTimeLabel`). The app shows relative time
  at every age; message 0004 suggests it offer the exact one too.
- Buttons under the list: Copy comment, Report, Delete (own comment), Mod
  (moderators). Report and Delete are no longer inline on the comment's row.
- Mod: delete (moderator tombstone), undelete, hide / unhide, purge preserved
  text. The same endpoints the app uses.
- A deleted comment has a three-dot button for moderators only.
- The deprecated blog keeps its old row and gets no dialog.

## App

Tap-and-hold on a comment opens the same sheet. Thread: `messages/` here,
`messages/0013-comment-actions/` in the app repo.
