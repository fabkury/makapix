/**
 * Counting and cutting member text as the server does (web/src/lib/text.ts,
 * docs/international-text/).
 *
 * Pure-function spec: no page/browser fixture, no network.
 */
import { test, expect } from '@playwright/test';
import {
  codePointBefore,
  codePointFrom,
  codePointLength,
  ellipsize,
  initialOf,
  truncateCodePoints,
} from '../src/lib/text';

const FAMILY = '👩‍👩‍👧‍👦'; // 7 code points, 11 UTF-16 units, 1 grapheme
const PIXEL = '𝓟𝓲𝔁𝓮𝓵'; // 5 code points outside the BMP, 10 UTF-16 units

test.describe('lib/text', () => {
  test('codePointLength counts code points, not UTF-16 units', () => {
    expect(codePointLength('')).toBe(0);
    expect(codePointLength('abc')).toBe(3);
    expect(codePointLength('像素')).toBe(2);
    expect(codePointLength(PIXEL)).toBe(5);
    expect(codePointLength(FAMILY)).toBe(7);
    expect(codePointLength('e\u0301')).toBe(2);
    // A lone surrogate still counts as one.
    expect(codePointLength('a\ud800b')).toBe(3);
  });

  test('truncateCodePoints keeps whole graphemes within the limit', () => {
    expect(truncateCodePoints('abc', 5)).toBe('abc');
    expect(truncateCodePoints('abcdef', 3)).toBe('abc');
    expect(truncateCodePoints(PIXEL, 3)).toBe('𝓟𝓲𝔁');
    // The family (7 code points) does not fit in 4 more: dropped whole.
    expect(truncateCodePoints(`ab${FAMILY}`, 6)).toBe('ab');
    expect(truncateCodePoints(`ab${FAMILY}`, 9)).toBe(`ab${FAMILY}`);
    // A letter is never separated from its combining mark.
    expect(truncateCodePoints('xe\u0301', 2)).toBe('x');
  });

  test('ellipsize marks a cut', () => {
    expect(ellipsize('short', 10)).toBe('short');
    expect(ellipsize('one two three', 8)).toBe('one two…');
    expect(ellipsize(`${PIXEL}${PIXEL}`, 5)).toBe(`${PIXEL}…`);
  });

  test('initialOf takes the first visible character', () => {
    expect(initialOf('fab')).toBe('F');
    expect(initialOf(PIXEL)).toBe('𝓟');
    expect(initialOf('像素')).toBe('像');
    expect(initialOf('e\u0301clair')).toBe('E\u0301');
    expect(initialOf('ßtraße')).toBe('ß');
    expect(initialOf('')).toBe('');
  });

  test('codePointBefore / codePointFrom return whole code points', () => {
    const t = `a${PIXEL}b`;
    expect(codePointFrom(t, 1)).toBe('𝓟');
    expect(codePointBefore(t, 3)).toBe('𝓟');
    expect(codePointBefore(t, 1)).toBe('a');
    expect(codePointBefore(t, 0)).toBeUndefined();
    expect(codePointFrom(t, t.length)).toBeUndefined();
  });
});
