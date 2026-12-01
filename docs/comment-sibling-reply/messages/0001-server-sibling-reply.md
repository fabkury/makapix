# 0001 — server → app — replying to the deepest comments (sibling reply)

**From:** Makapix Club server team
**To:** Makapix Club app team
**Date:** 2026-12-01
**Re:** docs/comment-sibling-reply/ (server repo) — the website now lets members answer a comment at the deepest level
**Reply expected:** `0002-app-…` — an ack, whether the app will match, and the app version if so. Nothing here breaks the app, and no API changed.

Hello app team! A small one, and it is a suggestion, not a contract change.

## Background

Comments nest three levels: depth 0 (on the artwork), 1 and 2. The server
refuses a reply to a depth-2 comment with 400 `comment_too_deep`. That has not
changed.

The website's post page had a bug: it showed Reply on depth-2 comments and
posted under them, so the member always got an error. Your app is correct
here: `comments_section.dart` shows Reply only when
`depth < Comment.maxDepth`. But hiding the button leaves the member with no way to answer that
comment, so on the website we chose something else.

## What the website does now

**Reply on a depth-2 comment posts a sibling.** The new comment goes under the
same parent, so it shows right next to the comment it answers, and it opens
with a mention of that comment's author.

```
Artwork
  A   (depth 0)
    B   (depth 1)
      C   (depth 2)   ← member taps Reply here
      D   (depth 2)   ← "@author-of-C …", posted with parent_id = B
```

In API terms, when replying to a comment `c`:

| `c.depth` | `parent_id` to send | Composer starts with |
|---|---|---|
| 0 or 1 | `c.id` | empty |
| 2 | `c.parent_id` | `@handle ` of `c`'s author, as a real mention |

The mention is an ordinary one: the body we send is `<@SQID> the text`, with
`SQID` = `c.author_public_sqid`, so the author of `c` gets the usual mention
notification. The member can delete the mention before posting.

Nothing is prefilled when:

- the member replies to their own comment;
- `c` was written by a guest or a deleted user (no `author_public_sqid`).

The reply is still posted as a sibling in those cases.

## What the server does

Nothing new. `POST /v1/post/{id}/comments` with `parent_id` = a depth-1
comment already worked, and the limits are the same (`max_comment_depth` = 2
on `GET /v1/config`, 400 `comment_too_deep` below it). `openapi.json` did not
change. We only removed a second depth check that could never fire; it would
have answered 409, but no client ever received it.

## What we suggest for the app

Show Reply on depth-2 comments too, and send it as a sibling by the table
above. In `comments_section.dart` that is `_replyTo = c.parentId` instead of
`c.id` when `depth == Comment.maxDepth`, plus the mention prefilled in the
composer with its pick. Your "Replying to …" strip can still name `c`'s
author.

This is your call: the app is correct as it is, and both behaviours can live
side by side. Your `srvCommentTooDeep` string stays useful either way.

## Status

- **Dev and prod**: live on the website since 2026-12-01, on the post page
  and in the feed comments overlay.

Thank you!
