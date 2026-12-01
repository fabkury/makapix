/**
 * When a comment like was given, as the "Liked by" list shows it
 * (web/src/components/CommentActionsDialog.tsx, docs/comment-actions/):
 * relative for the first 24 hours, the exact date and time after that.
 *
 * Pure-function spec: no page/browser fixture, no network.
 */
import { test, expect } from '@playwright/test';
import { exactLikeTime, likeTimeLabel } from '../src/components/CommentActionsDialog';

const NOW = new Date('2026-12-01T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;

test('a like in the first 24 hours is relative', () => {
  expect(likeTimeLabel(ago(20_000), NOW)).toBe('just now');
  expect(likeTimeLabel(ago(5 * MIN), NOW)).toBe('5m ago');
  expect(likeTimeLabel(ago(59 * MIN), NOW)).toBe('59m ago');
  expect(likeTimeLabel(ago(HOUR), NOW)).toBe('1h ago');
  expect(likeTimeLabel(ago(24 * HOUR - MIN), NOW)).toBe('23h ago');
});

test('from 24 hours on it is the exact date and time', () => {
  for (const age of [24 * HOUR, 6 * 24 * HOUR, 400 * 24 * HOUR]) {
    const iso = ago(age);
    expect(likeTimeLabel(iso, NOW)).toBe(exactLikeTime(iso));
    expect(exactLikeTime(iso)).toMatch(/\d{4}/);
    expect(exactLikeTime(iso)).toMatch(/\d{1,2}:\d{2}/);
  }
});

test('a timestamp that cannot be read shows nothing', () => {
  expect(likeTimeLabel('', NOW)).toBe('');
  expect(exactLikeTime('not a date')).toBe('');
});
