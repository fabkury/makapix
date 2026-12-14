import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { authenticatedFetch } from '../lib/api';
import { useLiveHint } from '../lib/liveHints';
import { ensureCompatibleArtUrl } from '../utils/imageCompat';

/**
 * "Live on players": the newest showings of artworks on players
 * (docs/live-impressions/). A row names the device model, never the member
 * who owns the device. The `live.impressions` hint says when to refetch.
 */
interface LiveImpression {
  id: string;
  shown_at: string;
  device_model: string | null;
  web_player: boolean;
  post: {
    public_sqid: string;
    title: string;
    art_url: string;
    frame_count?: number;
    owner?: { handle: string } | null;
  };
}

const ROWS = 8;
const TOPIC = 'live.impressions';
/** Safety net for a stream that is down: hints normally arrive far sooner. */
const STALE_MS = 60_000;
const TICK_MS = 20_000;

function deviceLabel(item: LiveImpression): string {
  if (item.web_player) return 'A Web Player';
  if (!item.device_model) return 'A player';
  const article = /^[aeiou]/i.test(item.device_model) ? 'An' : 'A';
  return `${article} ${item.device_model}`;
}

function ageLabel(shownAt: string, now: number): string {
  const minutes = Math.floor((now - new Date(shownAt).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  return `${minutes} min ago`;
}

export default function LiveImpressions() {
  const [items, setItems] = useState<LiveImpression[] | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const lastLoad = useRef(0);
  const loading = useRef(false);
  // Rows present at the first load do not animate in; later arrivals do.
  const seen = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const base = process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin;
      const response = await authenticatedFetch(`${base}/api/v1/live/impressions?limit=${ROWS}`);
      if (!response.ok) return;
      const data: { items: LiveImpression[] } = await response.json();
      if (seen.current === null) seen.current = new Set(data.items.map((i) => i.id));
      lastLoad.current = Date.now();
      setNow(Date.now());
      setItems(data.items);
    } catch {
      // Best effort: the next hint or tick tries again.
    } finally {
      loading.current = false;
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(() => {
      setNow(Date.now());
      if (!document.hidden && Date.now() - lastLoad.current > STALE_MS) load();
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [load]);

  useLiveHint((hint) => hint.topic === TOPIC, load);

  if (items === null) return null;

  return (
    <section className="live" aria-label="Live on players">
      <h2 className="live-title">
        <span className="live-dot" aria-hidden="true" />
        Live on players
      </h2>
      {items.length === 0 ? (
        <p className="live-empty">No player is showing an artwork right now.</p>
      ) : (
        <ul className="live-list">
          {items.map((item) => {
            const fresh = !seen.current?.has(item.id);
            return (
              <li key={item.id} className={fresh ? 'live-row fresh' : 'live-row'}>
                <Link href={`/p/${item.post.public_sqid}`} className="live-link">
                  <img
                    src={ensureCompatibleArtUrl(item.post.art_url, item.post.frame_count)}
                    alt=""
                    className="pixel-art"
                    loading="lazy"
                  />
                  <span className="live-text">
                    <span className="live-sentence">
                      <span className="live-device">{deviceLabel(item)}</span> is showing{' '}
                      <span className="live-art">{item.post.title}</span>
                      {item.post.owner && <> by {item.post.owner.handle}</>}
                    </span>
                    <span className="live-age">{ageLabel(item.shown_at, now)}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      <style jsx>{`
        .live {
          margin-top: 40px;
          padding-bottom: 48px;
        }

        .live-title {
          display: flex;
          align-items: center;
          font-size: 1rem;
          font-weight: 600;
          color: var(--text-secondary);
          margin: 0 0 12px;
        }

        .live-dot {
          width: 8px;
          height: 8px;
          margin-right: 8px;
          border-radius: 50%;
          background: var(--success, #3ddc84);
          animation: live-pulse 1.6s ease-in-out infinite;
        }

        @keyframes live-pulse {
          0%,
          100% {
            opacity: 1;
          }
          50% {
            opacity: 0.3;
          }
        }

        .live-empty {
          margin: 0;
          font-size: 0.9rem;
          color: var(--text-muted);
        }

        .live-list {
          list-style: none;
          margin: 0;
          padding: 0;
          background: var(--bg-secondary);
          border: 1px solid var(--bg-tertiary);
          border-radius: 12px;
          overflow: hidden;
        }

        .live-row + .live-row {
          border-top: 1px solid var(--bg-tertiary);
        }

        .live-row.fresh {
          animation: live-in 0.5s ease;
        }

        @keyframes live-in {
          from {
            opacity: 0;
            transform: translateY(-8px);
            background: rgba(0, 212, 255, 0.12);
          }
          to {
            opacity: 1;
            transform: translateY(0);
            background: transparent;
          }
        }

        .live-row :global(.live-link) {
          display: flex;
          align-items: center;
          padding: 8px 12px;
          text-decoration: none;
          color: var(--text-secondary);
          transition: background var(--transition-fast);
        }

        .live-row :global(.live-link:hover) {
          background: rgba(0, 212, 255, 0.05);
        }

        .live-row :global(img) {
          flex: none;
          width: 40px;
          height: 40px;
          object-fit: contain;
          margin-right: 12px;
          border-radius: 4px;
          background: var(--bg-tertiary);
        }

        .live-text {
          display: flex;
          flex-direction: column;
          min-width: 0;
        }

        .live-sentence {
          font-size: 0.9rem;
          line-height: 1.3;
          overflow-wrap: anywhere;
        }

        .live-device {
          color: var(--accent-cyan);
        }

        .live-art {
          color: var(--text-primary);
          font-weight: 600;
        }

        .live-age {
          font-size: 0.75rem;
          color: var(--text-muted);
          margin-top: 2px;
        }

        @media (prefers-reduced-motion: reduce) {
          .live-dot,
          .live-row.fresh {
            animation: none;
          }
        }
      `}</style>
    </section>
  );
}
