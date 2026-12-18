import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import SelectedPostOverlay, { type SelectedPostOverlayPost } from '../components/SelectedPostOverlay';
import type { FrontPagePost } from './useFrontPage';

/**
 * The card grid's overlay for art that does not sit in a card grid. Call `open`
 * with the post's index and the element it should fly out of.
 */
export function useArtOverlay(posts: FrontPagePost[]) {
  const router = useRouter();
  const [index, setIndex] = useState<number | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const origin = useRef<{ index: number; element: Element } | null>(null);

  useEffect(() => {
    setUserId(localStorage.getItem('access_token') ? localStorage.getItem('user_id') : null);
  }, []);

  const open = useCallback((i: number, element: Element) => {
    origin.current = { index: i, element };
    setIndex(i);
  }, []);

  const overlayPosts = useMemo(() => posts as unknown as SelectedPostOverlayPost[], [posts]);

  const overlay =
    index !== null && posts[index] ? (
      <SelectedPostOverlay
        posts={overlayPosts}
        selectedIndex={index}
        setSelectedIndex={setIndex}
        onClose={() => setIndex(null)}
        onNavigateToPost={(i) => router.push(`/p/${posts[i].public_sqid}`)}
        getOriginRectForIndex={(i) => {
          if (!origin.current || origin.current.index !== i) return null;
          const { left, top, width, height } = origin.current.element.getBoundingClientRect();
          return { left, top, width, height };
        }}
        currentUserId={userId}
      />
    ) : null;

  return { open, overlay, isOpen: index !== null };
}
