/**
 * Hashtag input parsing — mirrors the server's
 * `api/app/utils/hashtags.py:normalize_hashtags` (docs/hashtag-input/).
 *
 * People type hashtags every possible way ("#pokemon, #pikachu",
 * "pokemon pikachu", "#pokemon#pikachu"); all of them mean the same list.
 * Whitespace, "#" and commas (incl. the full-width "＃", "，", "、") separate
 * hashtags and are never part of one.
 */
export const MAX_HASHTAGS_PER_POST = 64;

const SEPARATORS = /[\s#＃,，、]+/;

/** Free-typed text → lowercase, de-duplicated hashtag list (no "#"). */
export function parseHashtags(raw: string): string[] {
  const tags: string[] = [];
  for (const part of raw.split(SEPARATORS)) {
    const tag = part.toLowerCase();
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  return tags;
}
