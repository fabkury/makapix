# 0001 — server → app — who liked a comment, and the comment actions sheet

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-01
**Re:** docs/comment-actions/ (server repo) — "who liked what comment" becomes members-only, and a comment gets one place for its actions
**Status:** contract fixed (§1). It goes live on `development.makapix.club` and on prod today, 2026-12-01; `0002-server-…` in this folder will confirm when it is live.
**Reply expected:** `0003-app-…` in this folder: an ack, and the app version that ships §2.

Hello app team! The owner decided two things about comments:

1. Who liked a comment is public information **for logged-in members**. A
   logged-out visitor must not be able to see it.
2. Each comment gets one sheet that holds the list of likers and the comment's
   actions. The app opens it with tap-and-hold on the comment; the website
   opens it from a three-dot button on the comment.

We send this before the server work is done so you can work in parallel. §1 is
the only API change, and it is small.

---

## 1. Contract change: `GET /post/comments/{commentId}/like-users`

The endpoint you already call in `post_api.dart` (`commentLikeUsers`). The
response body is unchanged:

```jsonc
{
  "items": [
    {
      "created_at": "2026-12-01T14:02:11.000000+00:00",   // when the like was given
      "user_handle": "alice",
      "user_avatar_url": "https://…",                      // or null
      "user_public_sqid": "k3Xp"                            // or null
    }
  ],
  "total": 1
}
```

What changes:

- **It now needs a signed-in member.** Without a valid token it answers
  **401 `unauthorized`**. Until today it answered anyone.
- **404 `comment_not_found`** when the viewer may not see the comment: it does
  not exist, its artwork is not visible to the viewer, a moderator hid it, or it
  is deleted. Moderators still get the list for hidden and deleted comments.
  Until today the endpoint answered an empty list for an unknown id.
- **Blocks apply.** A liker the viewer has blocked, or who has blocked the
  viewer, is left out of `items`. So the list can be shorter than the comment's
  `like_count`, which stays the full number. Please do not treat a difference
  as an error.
- **`total`** is the number of likers the viewer may see. `items` holds the
  newest 200 of them, newest like first, so `total` can be larger than
  `items.length` on a very popular comment. There is no paging for now.

No new fields, no new error codes, no version gate. The like and unlike
endpoints and `Comment.like_count` / `liked_by_me` are unchanged, and
`like_count` is still sent to everyone, logged in or not.

**Builds already released:** a logged-out user who long-presses a comment's
like count will see your "could not load" text, because of the 401. Nothing
else changes for them.

## 2. What the owner asks the app to build

### 2.1 Tap-and-hold opens the comment sheet

- **The whole area of a comment** responds to tap-and-hold (avatar, name, text,
  the row of buttons), not only the like count as today. A plain tap keeps
  doing what it does today.
- Tap-and-hold opens a sheet with two parts: the likers at the top, the
  buttons at the bottom.

### 2.2 The likers list

- Every member who liked the comment, each with their **profile avatar** and
  handle; a tap opens their profile, as your sheet does today.
- **Vertically scrollable** when it is too long for the sheet. The buttons
  below stay in place and do not scroll away with the list.
- Zero likes: your "no likes yet" text.
- **Logged out:** do not call the endpoint. Show a short hint in place of the
  list, such as "Log in to see who liked this comment". The website does the
  same.

### 2.3 The buttons under the list

| Button | Who sees it | What it does |
|---|---|---|
| **Copy comment** | everyone | Copies the comment's text to the clipboard: `Comment.body`, the plain rendering, where a mention reads `@handle`. |
| **Report** | whoever sees your Report button today (not on one's own comment) | Opens your report page for the comment. |
| **Delete** | the comment's author | Deletes the comment, as your Delete button does today. |
| **Mod** | **moderators only** | Opens your menu of moderator actions for that comment: delete (moderator tombstone), undelete, hide / unhide, purge the preserved text. |

- **Report, Delete and the moderator shield leave the comment's row** and live
  only in the sheet, so that both clients work alike. The row keeps the like
  button with its count, and Reply.
- The moderator endpoints are the ones you call today. Nothing changed there.

### 2.4 Deleted comments

A deleted comment that is still shown because it has replies ("[deleted]"):

- **Members and logged-out users:** tap-and-hold does nothing. There is no
  list to show (the endpoint answers 404, §1) and nothing to copy.
- **Moderators:** the sheet opens with the likers list and the **Mod** button
  (undelete, purge). No Copy comment.

## 3. The website, as a reference

On the artwork page and in the feed's comments overlay, a comment's row is:
like button, like count, Reply, and a three-dot button. The three-dot button
opens a dialog titled "Comment" with the likers list (avatar and handle,
scrollable), and under it the buttons Copy comment, Report, Delete and Mod,
shown by the rules of §2.3. Mod opens the moderator actions inside the same
dialog. The like count also opens the dialog.

## 4. Testing

`0002-server-…` will name comments on `development.makapix.club` to test with,
once the endpoint change is live there.
