import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Layout from '../components/Layout';
import { authenticatedFetch, clearTokens } from '../lib/api';
import { ensureCompatibleArtUrl } from '../utils/imageCompat';
import LiveRefreshPill from '../components/LiveRefreshPill';
import ClubIcon from '../components/kit/ClubIcon';
import { IconBolt, IconBubble, IconHeart, IconImage, IconRemix, IconStar, IconTv, IconUser } from '../components/kit/icons';
import { useFrontPage, type FrontPagePost } from '../hooks/useFrontPage';
import { useTrendingHashtags } from '../hooks/useTrendingHashtags';

// Contract: docs/pulse/messages/0002-server-pulse-contract-accepted.md
// (+ 0005: the per-artwork emoji on `likes` cards)

interface PulsePost {
  id: number;
  public_sqid: string;
  title: string;
  art_url: string;
  frame_count?: number;
  owner?: { handle: string; public_sqid?: string | null } | null;
}

interface PulseComment {
  id: string;
  preview: string;
  is_reply: boolean;
  created_at: string;
  like_count?: number; // absent from an older API
  post: PulsePost;
}

interface PulseCard {
  id: string;
  kind: string;
  actor: { public_sqid: string; handle: string; avatar_url: string | null };
  started_at: string;
  updated_at: string;
  count: number;
  posts?: PulsePost[] | null;
  comments?: PulseComment[] | null;
  player?: { device_model: string | null } | null;
  badges?: { badge: string; label: string; icon_url_64: string | null }[] | null;
  reactions?: { post_id: number; emojis: string[] }[] | null;
}

interface PageResponse<T> {
  items: T[];
  next_cursor: string | null;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

// What the card says after the member's name. A kind this build does not know
// returns null and the card is skipped, so the server can add kinds freely.
const cardVerb = (card: PulseCard): string | null => {
  const n = card.count;
  switch (card.kind) {
    case 'likes':
      return `reacted to ${n} ${plural(n, 'artwork', 'artworks')}`;
    case 'posts':
      return `posted ${n} ${plural(n, 'artwork', 'artworks')}`;
    case 'remixes':
      return `posted ${n} ${plural(n, 'remix', 'remixes')}`;
    case 'comments':
      return `wrote ${n} ${plural(n, 'comment', 'comments')}`;
    case 'promoted':
      return `had ${n} ${plural(n, 'artwork', 'artworks')} added to Recommended`;
    case 'player':
      return 'registered a player';
    case 'badge':
      return `earned ${n} ${plural(n, 'badge', 'badges')}`;
    default:
      return null;
  }
};

const KIND_ICON: Record<string, JSX.Element> = {
  likes: <IconBolt />,
  posts: <IconImage />,
  remixes: <IconRemix />,
  comments: <IconBubble />,
  promoted: <ClubIcon name="recommended" size={22} />,
  player: <IconTv />,
  badge: <IconStar />,
};

// Each kind has its own chip color and its own body layout, so a card can be
// recognized before it is read. This is Pulse's own small palette (the hues
// come from the metrics chart kit and the site's status tokens); links and
// hover states stay cyan like everywhere else.
const KIND_COLOR: Record<string, string> = {
  likes: '#ff6eb4',
  posts: '#b44eff',
  remixes: '#4e9fff',
  comments: '#00d4ff',
  promoted: '#f0bf68',
  player: '#a0a0b8',
  badge: '#57c690',
};

// Kinds with nothing to show under the headline: drawn as a slim one-liner.
const SLIM_KINDS = new Set(['player']);

const formatRelativeTime = (dateStr: string): string => {
  const date = new Date(dateStr);
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);
  if (diffMins < 1) return 'just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString();
};

/** Beside the timeline, where there is room: the front page, new picks, hashtags. */
function PulseRail() {
  const hero = useFrontPage()?.heroes[0]?.post;
  const tags = useTrendingHashtags();
  const [picks, setPicks] = useState<FrontPagePost[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const base = process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin;
        const response = await authenticatedFetch(
          `${base}/api/feed/promoted?limit=6&fields=id,public_sqid,title,art_url,width,height,frame_count,owner`
        );
        if (!response.ok) return;
        const data: { items: FrontPagePost[] } = await response.json();
        if (!cancelled) setPicks(data.items);
      } catch {
        // The timeline is the page; this is beside it
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const art = (post: FrontPagePost) => (
    <img
      src={ensureCompatibleArtUrl(post.art_url, post.frame_count)}
      alt={post.owner ? `${post.title} by ${post.owner.handle}` : post.title}
      className="pixel-art"
      loading="lazy"
    />
  );

  return (
    <aside className="pulse-rail">
      {hero && (
        <section>
          <h2>On the front page</h2>
          <Link href={`/p/${hero.public_sqid}`} className="rail-hero">
            {art(hero)}
            <b>{hero.title}</b> {hero.owner && <>by {hero.owner.handle}</>}
          </Link>
        </section>
      )}
      {picks.length > 0 && (
        <section>
          <h2>New in Recommended</h2>
          <div className="rail-grid">
            {picks.map((post) => (
              <Link key={post.id} href={`/p/${post.public_sqid}`} title={post.title}>
                {art(post)}
              </Link>
            ))}
          </div>
          <Link href="/recommended" className="rail-more">
            See all
          </Link>
        </section>
      )}
      {tags.length > 0 && (
        <section>
          <h2>Hashtags</h2>
          <div className="rail-tags">
            {tags.map((tag) => (
              <Link key={tag} href={`/hashtags/${encodeURIComponent(tag)}`} className="mx-pill">
                #{tag}
              </Link>
            ))}
          </div>
        </section>
      )}
      <style jsx>{`
        .pulse-rail {
          width: 256px;
          padding-top: 34px;
        }
        section {
          margin-bottom: 34px;
        }
        h2 {
          margin-bottom: 12px;
          font-size: 19px;
        }
        .pulse-rail :global(a) {
          color: var(--text-secondary);
          font-size: 15px;
        }
        .pulse-rail :global(.rail-hero b) {
          color: var(--text-primary);
        }
        .pulse-rail :global(.rail-hero img) {
          width: 256px;
          height: 256px;
          margin-bottom: 10px;
          object-fit: contain;
          background: #000;
        }
        .rail-grid {
          display: grid;
          grid-template-columns: 128px 128px;
          margin-bottom: 12px;
        }
        .rail-grid :global(img) {
          display: block;
          width: 128px;
          height: 128px;
          object-fit: cover;
        }
        .rail-tags {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
        }
        @media (max-width: 1060px) {
          .pulse-rail {
            display: none;
          }
        }
      `}</style>
    </aside>
  );
}

export default function PulsePage() {
  const router = useRouter();
  const [cards, setCards] = useState<PulseCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // Badges whose art failed to load fall back to a medal
  const [brokenBadgeArt, setBrokenBadgeArt] = useState<Set<string>>(new Set());

  const observerTarget = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(false);
  const nextCursorRef = useRef<string | null>(null);
  // For the "New activity" control: what is on screen, and when it was loaded
  const cardsRef = useRef<PulseCard[]>([]);
  cardsRef.current = cards;
  const lastLoadRef = useRef(0);

  const API_BASE_URL = typeof window !== 'undefined'
    ? (process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin)
    : '';

  // Members only: visitors go to the Welcome page
  useEffect(() => {
    if (!localStorage.getItem('access_token')) {
      router.replace('/welcome');
    } else {
      setIsAuthenticated(true);
    }
  }, [router]);

  const loadCards = useCallback(async (cursor: string | null = null) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);

    try {
      const url = `${API_BASE_URL}/api/v1/pulse?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const response = await authenticatedFetch(url);

      if (response.status === 401) {
        clearTokens();
        router.push('/auth');
        return;
      }
      if (!response.ok) {
        throw new Error(`Failed to load Pulse (${response.status})`);
      }

      const data: PageResponse<PulseCard> = await response.json();
      if (!data || !Array.isArray(data.items)) {
        throw new Error('Invalid response format from server');
      }

      if (!cursor) lastLoadRef.current = Date.now();
      setCards(prev => {
        if (!cursor) return data.items;
        // A card that grew between two page fetches can come back: keep one
        const seen = new Set(prev.map(c => c.id));
        return [...prev, ...data.items.filter(c => !seen.has(c.id))];
      });
      nextCursorRef.current = data.next_cursor;
      setHasMore(data.next_cursor !== null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Pulse');
      console.error('Error loading Pulse:', err);
    } finally {
      loadingRef.current = false;
      setLoading(false);
      setLoaded(true);
    }
  }, [API_BASE_URL, router]);

  useEffect(() => {
    if (isAuthenticated) loadCards();
  }, [isAuthenticated, loadCards]);

  // Infinite scroll
  useEffect(() => {
    if (!loaded || !hasMore) return;
    const target = observerTarget.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !loadingRef.current && nextCursorRef.current) {
          loadCards(nextCursorRef.current);
        }
      },
      { threshold: 0.1, root: null }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [loaded, hasMore, cards.length, loadCards]);

  // A `pulse` hint also fires for activity this reader cannot see (a blocked
  // member, a monitored hashtag), so look at the first page before offering
  // a reload: a card is new, gone, or has grown.
  const hasNewActivity = useCallback(async () => {
    const response = await authenticatedFetch(`${API_BASE_URL}/api/v1/pulse?limit=20`);
    if (!response.ok) return false;
    const data: PageResponse<PulseCard> = await response.json();
    if (!data || !Array.isArray(data.items)) return false;
    const mark = (c: PulseCard) => `${c.id}|${c.updated_at}|${c.count}`;
    const fresh = data.items.map(mark);
    const shown = cardsRef.current.slice(0, fresh.length).map(mark);
    // A short first page is the whole timeline: anything more on screen is gone
    const shrunk = fresh.length < 20 && cardsRef.current.length > fresh.length;
    return shrunk || fresh.length !== shown.length || fresh.some((m, i) => m !== shown[i]);
  }, [API_BASE_URL]);

  const visibleCards = cards.filter(card => cardVerb(card) !== null);

  return (
    <Layout title="Pulse" description="What the Makapix Club community is up to">
      <LiveRefreshPill
        matches={(hint) => hint.topic === 'pulse'}
        label="New activity"
        onRefresh={() => loadCards()}
        check={hasNewActivity}
        lastLoadRef={lastLoadRef}
      />
      <div className="pulse-page">
      <div className="pulse-container">
        <h1 className="mx-title pulse-title">
          <ClubIcon name="pulse" size={48} /> Pulse
        </h1>

        {error && (
          <div className="pulse-state">
            <p>{error}</p>
            <button onClick={() => loadCards(cards.length ? nextCursorRef.current : null)} className="retry-button">
              Retry
            </button>
          </div>
        )}

        {visibleCards.length === 0 && (loading || !isAuthenticated) && !error && (
          <div className="pulse-state">
            <div className="loading-spinner"></div>
          </div>
        )}

        {visibleCards.length === 0 && loaded && !loading && !error && (
          <div className="pulse-state">
            <p>It&apos;s quiet right now.</p>
          </div>
        )}

        <ul className="pulse-list">
          {visibleCards.map(card => {
            const posts = card.posts ?? [];
            const comments = card.comments ?? [];
            const shown = posts.length || comments.length;
            const more = shown ? card.count - shown : 0;
            const profileHref = `/u/${card.actor.public_sqid}`;
            const emojisByPost = new Map(
              (card.reactions ?? []).map(r => [r.post_id, r.emojis] as const)
            );
            return (
              <li
                key={card.id}
                className={`pulse-card${SLIM_KINDS.has(card.kind) ? ' pulse-card-slim' : ''}`}
                data-kind={card.kind}
                style={{ '--kind': KIND_COLOR[card.kind] } as React.CSSProperties}
              >
                <div className="pulse-card-head">
                  <span className="pulse-kind-chip" aria-hidden="true">{KIND_ICON[card.kind]}</span>
                  <Link href={profileHref} className="pulse-avatar" aria-label={card.actor.handle}>
                    {card.actor.avatar_url ? (
                      <img src={card.actor.avatar_url} alt="" className="pixel-art" loading="lazy" />
                    ) : (
                      <IconUser />
                    )}
                  </Link>
                  <p className="pulse-summary">
                    <Link href={profileHref} className="pulse-handle">{card.actor.handle}</Link>{' '}
                    {card.kind === 'player' && card.player?.device_model ? (
                      <>
                        registered a <span className="pulse-pill">{card.player.device_model}</span> player
                      </>
                    ) : (
                      cardVerb(card)
                    )}
                  </p>
                  <time className="pulse-time" dateTime={card.updated_at} title={new Date(card.updated_at).toLocaleString()}>
                    {formatRelativeTime(card.updated_at)}
                  </time>
                </div>

                {posts.length > 0 && (
                  <div className={`pulse-posts${posts.length === 1 && card.kind === 'posts' ? ' single' : ''}`}>
                    {posts.map(post => (
                      <Link
                        key={post.id}
                        href={`/p/${post.public_sqid}`}
                        className="pulse-post"
                        title={post.owner ? `${post.title} by ${post.owner.handle}` : post.title}
                      >
                        <img
                          src={ensureCompatibleArtUrl(post.art_url, post.frame_count)}
                          alt={post.title}
                          className="pixel-art"
                          loading="lazy"
                        />
                        {(emojisByPost.get(post.id)?.length ?? 0) > 0 && (
                          <span className="pulse-emojis" aria-label={`Reacted with ${emojisByPost.get(post.id)!.join(' ')}`}>
                            {emojisByPost.get(post.id)!.map(emoji => (
                              <span key={emoji} aria-hidden="true">{emoji}</span>
                            ))}
                          </span>
                        )}
                      </Link>
                    ))}
                    {more > 0 && <span className="pulse-more">+{more} more</span>}
                  </div>
                )}

                {comments.length > 0 && (
                  <ul className="pulse-comments">
                    {comments.map(comment => (
                      <li key={comment.id}>
                        <Link href={`/p/${comment.post.public_sqid}`} className="pulse-comment">
                          <img
                            src={ensureCompatibleArtUrl(comment.post.art_url, comment.post.frame_count)}
                            alt={comment.post.title}
                            className="pixel-art"
                            loading="lazy"
                          />
                          <span className={`pulse-comment-body${(comment.like_count ?? 0) > 0 ? ' liked' : ''}`}>
                            <span className="pulse-comment-text">
                              {comment.is_reply && <span className="pulse-muted">↳ </span>}
                              {comment.preview}
                            </span>
                            {(comment.like_count ?? 0) > 0 && (
                              <span
                                className="pulse-comment-likes"
                                aria-label={`${comment.like_count} ${plural(comment.like_count!, 'like', 'likes')}`}
                              >
                                <IconHeart size={11} /> {comment.like_count}
                              </span>
                            )}
                          </span>
                        </Link>
                      </li>
                    ))}
                    {more > 0 && <li className="pulse-more">+{more} more</li>}
                  </ul>
                )}

                {card.badges && card.badges.length > 0 && (
                  <div className="pulse-badges">
                    {card.badges.map(badge => (
                      <span key={badge.badge} className="pulse-badge">
                        {badge.icon_url_64 && !brokenBadgeArt.has(badge.badge) ? (
                          <img
                            src={badge.icon_url_64}
                            alt=""
                            className="pixel-art"
                            loading="lazy"
                            onError={() => setBrokenBadgeArt(prev => new Set(prev).add(badge.badge))}
                          />
                        ) : (
                          <span className="pulse-badge-fallback"><IconStar size={40} /></span>
                        )}
                        <span>{badge.label}</span>
                      </span>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {visibleCards.length > 0 && (
          <div ref={observerTarget} className="load-more-trigger">
            {loading && <div className="loading-spinner"></div>}
            {!hasMore && <span className="end-message">That is all from the last 30 days</span>}
          </div>
        )}
      </div>
      {isAuthenticated && <PulseRail />}
      </div>

      <style jsx>{`
        .pulse-page {
          display: flex;
          justify-content: center;
          gap: 48px;
          padding: 0 16px;
        }

        .pulse-container {
          flex: 1;
          min-width: 0;
          max-width: 720px;
          padding: 26px 0 120px;
          min-height: calc(100vh - var(--header-offset));
        }

        .pulse-title {
          margin-bottom: 18px;
        }

        .pulse-list {
          list-style: none;
          margin: 0;
          padding: 0;
          display: flex;
          flex-direction: column;
          gap: 10px;
        }

        .pulse-card {
          background: var(--bg-card);
          border-radius: var(--radius-lg);
          padding: 14px 16px;
        }

        .pulse-card-slim {
          padding: 10px 16px;
        }

        .pulse-kind-chip {
          flex: 0 0 34px;
          width: 34px;
          height: 34px;
          color: var(--kind, var(--text-muted));
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 14px;
          line-height: 1;
          background: color-mix(in srgb, var(--kind, var(--text-muted)) 20%, transparent);
          box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--kind, var(--text-muted)) 55%, transparent);
        }

        .pulse-pill {
          display: inline-block;
          padding: 0 7px;
          border-radius: 999px;
          font-size: 0.85rem;
          font-weight: 600;
          color: var(--kind);
          background: color-mix(in srgb, var(--kind) 14%, transparent);
          white-space: nowrap;
        }

        .pulse-card-head {
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .pulse-card :global(a.pulse-avatar) {
          flex: 0 0 32px;
          width: 32px;
          height: 32px;
          color: var(--text-muted);
          overflow: hidden;
          background: var(--bg-tertiary);
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 18px;
          border-radius: 50%;
        }

        .pulse-card :global(a.pulse-avatar img) {
          width: 100%;
          height: 100%;
          object-fit: cover;
        }

        .pulse-summary {
          flex: 1;
          min-width: 0;
          margin: 0;
          color: var(--text-secondary);
          font-size: 0.95rem;
          line-height: 1.35;
          overflow-wrap: anywhere;
        }

        .pulse-card :global(a.pulse-handle) {
          color: var(--text-primary);
          font-weight: 600;
        }

        .pulse-card :global(a.pulse-handle:hover) {
          color: var(--accent-cyan);
        }

        .pulse-muted {
          color: var(--text-muted);
        }

        .pulse-time {
          flex: 0 0 auto;
          color: var(--text-muted);
          font-size: 0.8rem;
          white-space: nowrap;
        }

        .pulse-posts {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px;
          margin-top: 10px;
        }

        .pulse-posts :global(a.pulse-post) {
          position: relative;
          width: 128px;
          height: 128px;
          background: var(--bg-primary);
          overflow: hidden;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .pulse-posts :global(a.pulse-post:hover),
        .pulse-posts :global(a.pulse-post:focus-visible) {
          outline: 3px solid #fff;
        }

        .pulse-posts :global(a.pulse-post img) {
          width: 100%;
          height: 100%;
          object-fit: contain;
        }

        /* Every tile is 64, 128 or 256 px, so a standard canvas keeps even pixels */
        .pulse-posts.single :global(a.pulse-post) {
          width: 256px;
          height: 256px;
        }

        .pulse-card[data-kind='remixes'] .pulse-posts :global(a.pulse-post) {
          box-shadow: 0 0 0 2px color-mix(in srgb, var(--kind) 60%, transparent);
        }

        /* Recommended: in a gold frame */
        .pulse-card[data-kind='promoted'] .pulse-posts {
          gap: 12px;
          padding: 3px;
        }

        .pulse-card[data-kind='promoted'] .pulse-posts :global(a.pulse-post) {
          box-shadow: 0 0 0 3px var(--kind);
        }

        /* Reactions: small tiles, the member's emoji down the top-right corner */
        .pulse-card[data-kind='likes'] .pulse-posts :global(a.pulse-post) {
          width: 64px;
          height: 64px;
        }

        .pulse-emojis {
          position: absolute;
          top: 1px;
          right: 1px;
          display: flex;
          flex-direction: column;
          align-items: center;
          font-size: 12px;
          line-height: 14px;
          filter: drop-shadow(0 0 1px #000) drop-shadow(0 0 2px #000);
          pointer-events: none;
        }

        .pulse-more {
          color: var(--text-muted);
          font-size: 0.85rem;
          padding: 0 6px;
          list-style: none;
        }

        .pulse-comments {
          list-style: none;
          margin: 10px 0 0;
          padding: 0;
          display: flex;
          flex-direction: column;
          gap: 6px;
        }

        .pulse-comments :global(a.pulse-comment) {
          display: flex;
          align-items: flex-start;
          gap: 8px;
          color: var(--text-primary);
          font-size: 0.9rem;
        }

        .pulse-comments :global(a.pulse-comment img) {
          flex: 0 0 64px;
          width: 64px;
          height: 64px;
          object-fit: contain;
          background: var(--bg-primary);
        }

        /* The bubble, and across its bottom border the likes it has (if any) */
        .pulse-comment-body {
          position: relative;
          min-width: 0;
          display: flex;
        }

        .pulse-comment-body.liked {
          margin-bottom: 7px; /* room for the half of the badge that hangs out */
        }

        .pulse-comment-body.liked .pulse-comment-text {
          min-width: 64px; /* a one-word bubble still holds the badge */
        }

        /* A pill straddling the bubble's bottom border, by its lower-right corner */
        .pulse-comment-likes {
          position: absolute;
          right: 10px;
          bottom: 0;
          transform: translateY(50%);
          padding: 2px 6px;
          border-radius: 999px;
          background: var(--bg-secondary);
          border: 1px solid var(--bg-tertiary);
          color: var(--text-muted);
          font-size: 0.7rem;
          line-height: 1;
          white-space: nowrap;
          transition: border-color var(--transition-fast);
        }

        /* A speech bubble, its tail corner pointing at the artwork */
        .pulse-comment-text {
          min-width: 0;
          overflow-wrap: anywhere;
          padding: 8px 12px;
          border-radius: 3px 14px 14px 14px;
          background: var(--bg-secondary);
          border: 1px solid var(--bg-tertiary);
          transition: border-color var(--transition-fast);
        }

        .pulse-comments :global(a.pulse-comment:hover) .pulse-comment-text,
        .pulse-comments :global(a.pulse-comment:focus-visible) .pulse-comment-text,
        .pulse-comments :global(a.pulse-comment:hover) .pulse-comment-likes,
        .pulse-comments :global(a.pulse-comment:focus-visible) .pulse-comment-likes {
          border-color: var(--accent-cyan);
        }

        /* Badges: the badge art, large and centred */
        .pulse-badges {
          display: flex;
          flex-wrap: wrap;
          justify-content: center;
          gap: 16px;
          margin-top: 12px;
          padding: 12px 8px;
          border-radius: 8px;
          background: color-mix(in srgb, var(--kind) 7%, transparent);
        }

        .pulse-badge {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 6px;
          max-width: 120px;
          text-align: center;
          color: var(--text-primary);
          font-size: 0.85rem;
        }

        .pulse-badge-fallback {
          width: 64px;
          height: 64px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 40px;
          line-height: 1;
        }

        .pulse-badge :global(img) {
          width: 64px;
          height: 64px;
        }

        .pulse-state {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 12px;
          padding: 4rem 2rem;
          text-align: center;
          color: var(--text-muted);
        }


        .retry-button {
          padding: 0.75rem 1.5rem;
          background: var(--accent-cyan);
          color: var(--bg-primary);
          border-radius: 8px;
          font-weight: 600;
        }

        .load-more-trigger {
          min-height: 100px;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .loading-spinner {
          width: 32px;
          height: 32px;
          border: 3px solid var(--bg-tertiary);
          border-top-color: var(--accent-cyan);
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
        }

        @keyframes spin {
          to {
            transform: rotate(360deg);
          }
        }

        .end-message {
          color: var(--text-muted);
          font-size: 0.95rem;
        }

        @media (max-width: 480px) {

          .pulse-emojis {
            font-size: 11px;
            line-height: 12.4px;
          }


          .pulse-card-head {
            gap: 8px;
          }
        }
      `}</style>
    </Layout>
  );
}
