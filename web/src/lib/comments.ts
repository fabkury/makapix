/**
 * Comment threading rules shared by every artwork comment UI on the website
 * (the post page widget and the feed overlay).
 *
 * Depth is 0-based: a comment on the artwork is 0, a reply to it is 1, a reply
 * to that is 2 — and 2 is the deepest the server stores. Mirrors the server
 * (`api/app/routers/comments.py`, `max_comment_depth` on GET /config), which
 * refuses a reply to a depth-2 comment with `comment_too_deep`.
 */
import type { PickedMention } from './mentions';

/** Deepest depth an artwork comment may have. */
export const MAX_COMMENT_DEPTH = 2;

/** The comment fields the threading rules need. */
export interface ThreadComment {
  id: string;
  parent_id: string | null;
  depth: number;
  author_id?: string | number | null;
  author_handle?: string;
  author_public_sqid?: string | null;
}

/** True when `comment` already sits at the deepest allowed level. */
export function isAtMaxDepth(
  comment: ThreadComment,
  maxDepth: number = MAX_COMMENT_DEPTH,
): boolean {
  return comment.depth >= maxDepth;
}

/**
 * The `parent_id` to send when replying to `comment`.
 *
 * Normally the comment itself. A comment at the deepest level cannot take
 * children, so its reply is posted as a sibling: under the same parent, where
 * it shows right next to the comment it answers.
 */
export function replyParentId(
  comment: ThreadComment,
  maxDepth: number = MAX_COMMENT_DEPTH,
): string | null {
  return isAtMaxDepth(comment, maxDepth) ? comment.parent_id : comment.id;
}

/**
 * What the reply box starts with when replying to `comment`.
 *
 * Empty for an ordinary reply. A sibling reply (see `replyParentId`) no longer
 * hangs under the comment it answers, so it opens with `@handle ` to say who it
 * is for — a real mention (with its pick) when `linkMention` is set, plain text
 * otherwise. Nothing is prefilled for guests, deleted users, or a reply to
 * one's own comment.
 */
export function replyPrefill(
  comment: ThreadComment,
  opts: { currentUserId?: string | null; linkMention: boolean; maxDepth?: number },
): { text: string; picks: PickedMention[] } {
  const empty = { text: '', picks: [] };
  if (!isAtMaxDepth(comment, opts.maxDepth)) return empty;

  const handle = comment.author_handle;
  const sqid = comment.author_public_sqid;
  if (!handle || !sqid) return empty;
  if (opts.currentUserId && String(comment.author_id) === String(opts.currentUserId)) {
    return empty;
  }

  return {
    text: `@${handle} `,
    picks: opts.linkMention ? [{ handle, sqid }] : [],
  };
}

/**
 * True when `comment` was written by a guest (no account).
 *
 * The server never sends `author_ip` (it would leak the address), so a guest
 * is recognized by the generated `Guest_xxxxxx` handle. A comment with no
 * author that is not a guest's belongs to a deleted account.
 */
export function isGuestAuthor(comment: {
  author_id?: string | number | null;
  author_ip?: string | null;
  author_handle?: string;
}): boolean {
  return (
    !comment.author_id &&
    (!!comment.author_ip || (comment.author_handle ?? '').startsWith('Guest_'))
  );
}
