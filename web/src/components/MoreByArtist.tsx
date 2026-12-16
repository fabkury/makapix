import { useEffect, useState } from 'react';
import Link from 'next/link';
import CardGrid from './CardGrid';
import { authenticatedFetch } from '../lib/api';

interface MoreByArtistProps {
  artist: { handle: string; public_sqid?: string; user_key?: string };
  exceptId: number;
  apiBaseUrl: string;
}

const COUNT = 16;

/** Two rows of the artist's newest works, below one of them. */
export default function MoreByArtist({ artist, exceptId, apiBaseUrl }: MoreByArtistProps) {
  const [posts, setPosts] = useState<React.ComponentProps<typeof CardGrid>['posts']>([]);

  useEffect(() => {
    if (!artist.user_key) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await authenticatedFetch(
          `${apiBaseUrl}/api/post?owner_id=${artist.user_key}&limit=${COUNT + 1}&sort=created_at&order=desc`,
        );
        if (!response.ok) return;
        const data = await response.json();
        if (!cancelled) setPosts(data.items);
      } catch {
        // The profile link above still leads there
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [artist.user_key, apiBaseUrl]);

  const others = posts.filter((p) => p.id !== exceptId).slice(0, COUNT);
  if (others.length === 0) return null;

  return (
    <section className="more-by">
      <h2>
        More by <Link href={`/u/${artist.public_sqid}`}>{artist.handle}</Link>
      </h2>
      <CardGrid posts={others} API_BASE_URL={apiBaseUrl} source={{ type: 'profile', id: artist.user_key }} />
      <style jsx>{`
        .more-by {
          padding-bottom: 80px;
        }
        h2 {
          margin-bottom: 18px;
          padding: 0 16px;
          font-size: clamp(22px, 2.4vw, 32px);
          text-align: center;
          overflow-wrap: anywhere;
        }
        h2 :global(a) {
          color: inherit;
        }
      `}</style>
    </section>
  );
}
