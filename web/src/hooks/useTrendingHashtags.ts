import { useEffect, useState } from 'react';
import { authenticatedFetch } from '../lib/api';
import { MONITORED_HASHTAG_SET } from '../lib/constants';

// One answer per visit is enough: the server picks these every two hours
let trending: string[] | null = null;

/** Trending hashtags. Members only: hashtag pages are not open to visitors. */
export function useTrendingHashtags(): string[] {
  const [tags, setTags] = useState<string[]>(trending ?? []);

  useEffect(() => {
    if (trending || !localStorage.getItem('access_token')) return;
    let cancelled = false;
    (async () => {
      try {
        const base = process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin;
        const response = await authenticatedFetch(`${base}/api/hashtags/top`);
        if (!response.ok) return;
        const data: { hashtags?: string[] } = await response.json();
        // The API leaves monitored hashtags out; this is the safety net
        trending = (data.hashtags ?? []).filter((tag) => !MONITORED_HASHTAG_SET.has(tag));
        if (!cancelled) setTags(trending);
      } catch {
        // No trending row, then
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return tags;
}
