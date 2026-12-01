# Sibling reply — answering the deepest comments

Artwork comments nest three levels (depth 0, 1, 2). The server refuses a reply
to a depth-2 comment with 400 `comment_too_deep` (`api/app/routers/comments.py`,
`max_comment_depth` on `GET /config`).

Since 2026-12-01 (PR #315) the website answers a depth-2 comment with a
**sibling**: the reply is posted under the same parent and opens with an
@mention of the author being answered. No mention is prefilled for one's own
comment, a guest or a deleted user.

- Rule and limit: `web/src/lib/comments.ts` — the one place both comment UIs
  read (`CommentsAndReactions.tsx` on the post page, `SPOCommentsOverlay.tsx`
  on feeds).
- Tests: `web/e2e/comment-threading.spec.ts`, `api/tests/test_comment_depth.py`.
- The deprecated blog keeps its own limit and has no sibling reply.
- App team thread: `messages/` here, `messages/0012-comment-sibling-reply/` in
  the app repo. The app hides Reply at depth 2; matching the website is their
  choice.
