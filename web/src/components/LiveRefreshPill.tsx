import { MutableRefObject, useEffect, useRef, useState } from 'react';
import { LiveHint, useLiveHint } from '../lib/liveHints';

interface LiveRefreshPillProps {
  /** Which hints mean "this list has something new". */
  matches: (hint: LiveHint) => boolean;
  label: string;
  /** Reload the list from its first page. */
  onRefresh: () => void;
  /**
   * Look before showing: resolve true when the list really differs from
   * what is on screen. Use it where a hint also fires for things this
   * reader cannot see (Pulse). Without it every matching hint shows the
   * control.
   */
  check?: () => Promise<boolean>;
  /**
   * With `check`: when the list was last loaded (ms). The control waits
   * `LOOK_FLOOR_MS` after it before looking, and stamps it on each look.
   */
  lastLoadRef?: MutableRefObject<number>;
}

/** At most one look a minute — the lists behind `check` are not cached. */
export const LOOK_FLOOR_MS = 60_000;

/**
 * "There is something new" control for a feed. A live hint makes it appear;
 * the reader decides when the list reloads, so nothing moves under them.
 */
export default function LiveRefreshPill({ matches, label, onRefresh, check, lastLoadRef }: LiveRefreshPillProps) {
  const [show, setShow] = useState(false);
  const state = useRef({ show, check, timer: null as ReturnType<typeof setTimeout> | null, looking: false });
  state.current.show = show;
  state.current.check = check;
  const ownStamp = useRef(0);
  const stamp = lastLoadRef ?? ownStamp;

  const look = async () => {
    const s = state.current;
    s.timer = null;
    if (s.show || s.looking || !s.check) return;
    if (document.hidden) {
      // Not while nobody is reading; the next hint asks again.
      return;
    }
    s.looking = true;
    stamp.current = Date.now();
    try {
      if (await s.check()) setShow(true);
    } catch {
      // A failed look is not news.
    } finally {
      s.looking = false;
    }
  };

  // A reconnect alone is not news: only real hints raise the pill.
  useLiveHint(
    matches,
    () => {
      const s = state.current;
      if (!s.check) {
        setShow(true);
        return;
      }
      // Nothing while the control is up; hints inside the floor share the
      // one look that follows it.
      if (s.show || s.looking || s.timer !== null) return;
      const wait = Math.max(0, stamp.current + LOOK_FLOOR_MS - Date.now());
      s.timer = setTimeout(look, wait);
    },
    { resync: false },
  );

  useEffect(
    () => () => {
      if (state.current.timer !== null) clearTimeout(state.current.timer);
    },
    [],
  );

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
