/**
 * Counting and cutting member text the way the server does
 * (docs/international-text/).
 *
 * The server measures every length limit in Unicode code points. JavaScript's
 * `.length`, `.slice()`, `.charAt()` and the HTML `maxlength` attribute work in
 * UTF-16 code units, where one emoji is 2 and a family emoji is 11: a limit or
 * counter built on them is stricter than the server and can cut a character
 * in half. Use these helpers on member text instead.
 *
 * Cuts land on grapheme-cluster boundaries (what a reader sees as one
 * character: a letter with its marks, a whole emoji sequence), so no visible
 * character is ever split. They never exceed the code-point limit.
 *
 * Pure module: no DOM.
 */

type Segmenter = { segment(text: string): Iterable<{ segment: string }> };

let segmenter: Segmenter | null | undefined;

function getSegmenter(): Segmenter | null {
  if (segmenter === undefined) {
    const Ctor = (Intl as unknown as { Segmenter?: new (l?: string, o?: object) => Segmenter })
      .Segmenter;
    segmenter = Ctor ? new Ctor(undefined, { granularity: 'grapheme' }) : null;
  }
  return segmenter;
}

/** The text's grapheme clusters; code points where Intl.Segmenter is missing. */
export function graphemes(text: string): string[] {
  const seg = getSegmenter();
  if (!seg) return Array.from(text);
  const out: string[] = [];
  for (const { segment } of seg.segment(text)) out.push(segment);
  return out;
}

/*
 * Whole code points at a UTF-16 index, for scanners that walk text by index.
 * Reading `text[i]` gives half of a surrogate pair for a character outside the
 * BMP (a handle may hold 𝓟), which no Unicode-property regex matches.
 */

/** The whole code point ending at UTF-16 index `i` (both halves of a pair). */
export function codePointBefore(text: string, i: number): string | undefined {
  if (i <= 0) return undefined;
  const low = text.charCodeAt(i - 1);
  if (i >= 2 && low >= 0xdc00 && low <= 0xdfff) {
    const high = text.charCodeAt(i - 2);
    if (high >= 0xd800 && high <= 0xdbff) return text.slice(i - 2, i);
  }
  return text[i - 1];
}

/** The whole code point starting at UTF-16 index `i`. */
export function codePointFrom(text: string, i: number): string | undefined {
  const cp = text.codePointAt(i);
  return cp === undefined ? undefined : String.fromCodePoint(cp);
}

/** Length in Unicode code points: the unit of every server-side limit. */
export function codePointLength(text: string): number {
  // UTF-16 units, less one for each low surrogate that completes a pair.
  let n = text.length;
  for (let i = 1; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xdc00 && c <= 0xdfff) {
      const prev = text.charCodeAt(i - 1);
      if (prev >= 0xd800 && prev <= 0xdbff) n--;
    }
  }
  return n;
}

/**
 * The longest prefix of `text` that has at most `max` code points and ends on
 * a grapheme boundary. Returns `text` itself when it already fits.
 */
export function truncateCodePoints(text: string, max: number): string {
  if (text.length <= max) return text; // UTF-16 units >= code points
  if (codePointLength(text) <= max) return text;
  let out = '';
  let used = 0;
  for (const g of graphemes(text)) {
    const n = codePointLength(g);
    if (used + n > max) break;
    out += g;
    used += n;
  }
  return out;
}

/**
 * `truncateCodePoints` plus a trailing ellipsis when anything was cut, for
 * previews. The ellipsis is not counted in `max`.
 */
export function ellipsize(text: string, max: number): string {
  const cut = truncateCodePoints(text, max);
  return cut === text ? text : `${cut.trimEnd()}…`;
}

/**
 * The first visible character of `text`, upper-cased when that keeps it one
 * character (so `ß` stays `ß`, not `SS`): for avatar placeholders.
 */
export function initialOf(text: string): string {
  const first = graphemes(text.trim())[0] ?? '';
  const upper = first.toUpperCase();
  return codePointLength(upper) === codePointLength(first) ? upper : first;
}
