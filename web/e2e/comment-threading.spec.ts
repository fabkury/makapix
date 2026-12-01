/**
 * Comment threading rules (web/src/lib/comments.ts): which comment a reply is
 * posted under, and what the reply box starts with. The server side of the
 * same rule is api/tests/test_comment_depth.py.
 *
 * Pure-function spec: no page/browser fixture, no network.
 */
import { test, expect } from '@playwright/test';
import {
  MAX_COMMENT_DEPTH,
  isAtMaxDepth,
  replyParentId,
  replyPrefill,
  type ThreadComment,
} from '../src/lib/comments';

const A: ThreadComment = { id: 'a', parent_id: null, depth: 0, author_id: 1, author_handle: 'ana', author_public_sqid: 'A1' };
const B: ThreadComment = { id: 'b', parent_id: 'a', depth: 1, author_id: 2, author_handle: 'bob', author_public_sqid: 'B2' };
const C: ThreadComment = { id: 'c', parent_id: 'b', depth: 2, author_id: 3, author_handle: 'cy', author_public_sqid: 'C3' };

test('the deepest level is depth 2', () => {
  expect(MAX_COMMENT_DEPTH).toBe(2);
  expect([A, B, C].map((c) => isAtMaxDepth(c))).toEqual([false, false, true]);
});

test('a reply goes under the comment, except at the deepest level', () => {
  expect(replyParentId(A)).toBe('a');
  expect(replyParentId(B)).toBe('b');
  // C cannot take children: its reply is a sibling, under B.
  expect(replyParentId(C)).toBe('b');
});

test('only a sibling reply is prefilled, with a mention of the author', () => {
  const opts = { currentUserId: '9', linkMention: true };
  expect(replyPrefill(A, opts)).toEqual({ text: '', picks: [] });
  expect(replyPrefill(B, opts)).toEqual({ text: '', picks: [] });
  expect(replyPrefill(C, opts)).toEqual({
    text: '@cy ',
    picks: [{ handle: 'cy', sqid: 'C3' }],
  });
});

test('without linkMention the prefill is plain text', () => {
  expect(replyPrefill(C, { linkMention: false })).toEqual({ text: '@cy ', picks: [] });
});

test('no prefill for own comments, guests or deleted users', () => {
  expect(replyPrefill(C, { currentUserId: '3', linkMention: true }).text).toBe('');
  const guest = { ...C, author_id: null, author_handle: 'Guest_ab12cd', author_public_sqid: null };
  expect(replyPrefill(guest, { currentUserId: '9', linkMention: true }).text).toBe('');
});
