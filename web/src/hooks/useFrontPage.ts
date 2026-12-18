import { useEffect, useState } from 'react';

export interface FrontPagePost {
  id: number;
  public_sqid: string;
  title: string;
  description?: string;
  hashtags?: string[];
  art_url: string;
  width: number;
  height: number;
  owner_id: string;
  created_at: string;
  frame_count?: number;
  reaction_count?: number;
  owner?: { id: string; handle: string; avatar_url?: string | null; public_sqid?: string };
}

export interface FrontPageHero {
  post: FrontPagePost;
  colors: { ground: string; ink: string; accents: string[]; steady_sides: boolean };
}

export interface FrontPage {
  heroes: FrontPageHero[];
  changes_at: string;
  strip: FrontPagePost[];
  wall: FrontPagePost[];
  recommended_plays: number;
}

/**
 * What the welcome page shows (GET /feed/front-page): a recommended artwork
 * that changes every two hours and the art around it. A page left open asks
 * again when the next one takes over.
 */
export function useFrontPage(): FrontPage | null {
  const [page, setPage] = useState<FrontPage | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const load = async () => {
      let wait = 60_000;
      try {
        const base = process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin;
        const response = await fetch(`${base}/api/feed/front-page`);
        if (response.ok) {
          const data: FrontPage = await response.json();
          if (cancelled) return;
          setPage(data);
          // A few seconds late, so the server has moved on too
          wait = Math.max(30_000, new Date(data.changes_at).getTime() - Date.now() + 5_000);
        }
      } catch {
        // Offline, perhaps: ask again in a minute
      }
      if (!cancelled) timer = window.setTimeout(load, wait);
    };
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  return page;
}
