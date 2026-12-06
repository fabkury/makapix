import { useState } from 'react';
import { LiveHint, useLiveHint } from '../lib/liveHints';

interface LiveRefreshPillProps {
  /** Which hints mean "this list has something new". */
  matches: (hint: LiveHint) => boolean;
  label: string;
  /** Reload the list from its first page. */
  onRefresh: () => void;
}

/**
 * "There is something new" control for a feed. A live hint makes it appear;
 * the reader decides when the list reloads, so nothing moves under them.
 */
export default function LiveRefreshPill({ matches, label, onRefresh }: LiveRefreshPillProps) {
  const [show, setShow] = useState(false);
  // A reconnect alone is not news: only real hints raise the pill.
  useLiveHint(matches, () => setShow(true), { resync: false });

  if (!show) return null;
  return (
    <button
      type="button"
      className="live-pill"
      onClick={() => {
        setShow(false);
        window.scrollTo({ top: 0 });
        onRefresh();
      }}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 19V5M5 12l7-7 7 7" />
      </svg>
      {label}
      <style jsx>{`
        .live-pill {
          position: fixed;
          /* --header-offset is set by Layout: header + announcement bar + tab row */
          top: calc(var(--header-offset, 56px) + 12px);
          left: 50%;
          transform: translateX(-50%);
          z-index: 50;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 8px 16px;
          border-radius: 999px;
          border: 1px solid var(--accent-cyan);
          background: var(--bg-secondary);
          color: var(--accent-cyan);
          font-size: 0.9rem;
          font-weight: 600;
          cursor: pointer;
          box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
          transition: filter var(--transition-fast);
        }
        .live-pill:hover {
          filter: brightness(1.15);
        }
      `}</style>
    </button>
  );
}
