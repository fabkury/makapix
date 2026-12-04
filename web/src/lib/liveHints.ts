import { useEffect, useRef } from 'react';

/**
 * Live hints: the server says *what* changed (never the data) over the
 * notifications SSE stream, and whatever is on screen refetches itself.
 * Contract: docs/live-updates-push/README.md §1. Signed-in members only —
 * the stream needs a session.
 */
export interface LiveHint {
  topic: string;
  post?: string; // artwork sqid
  author?: string; // member sqid
}

/** Sent to every listener when the stream comes back after a gap. */
export const RESYNC_TOPIC = '_resync';

type Listener = (hint: LiveHint) => void;
const listeners = new Set<Listener>();

export function emitLiveHint(hint: LiveHint): void {
  listeners.forEach((listener) => {
    try {
      listener(hint);
    } catch (e) {
      console.error('[LiveHints] listener failed:', e);
    }
  });
}

const MAX_JITTER_MS = 2000;

/**
 * Run `onHint` shortly after a hint that `matches` — and, unless `resync`
 * is off, after the stream reconnects (hints sent meanwhile were missed).
 *
 * The contract's client rules live here: a random 0–2 s wait so every open
 * tab does not refetch in the same instant, one run for a burst of hints,
 * and nothing while the tab is hidden (it runs once when the tab is shown
 * again).
 */
export function useLiveHint(
  matches: (hint: LiveHint) => boolean,
  onHint: () => void,
  { enabled = true, resync = true }: { enabled?: boolean; resync?: boolean } = {},
): void {
  const ref = useRef({ matches, onHint });
  ref.current = { matches, onHint };

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let owed = false;

    const run = () => {
      timer = null;
      if (document.hidden) {
        owed = true;
        return;
      }
      ref.current.onHint();
    };
    const listener: Listener = (hint) => {
      if (hint.topic === RESYNC_TOPIC ? !resync : !ref.current.matches(hint)) return;
      if (timer === null) timer = setTimeout(run, Math.random() * MAX_JITTER_MS);
    };
    const onVisible = () => {
      if (!document.hidden && owed) {
        owed = false;
        ref.current.onHint();
      }
    };

    listeners.add(listener);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      listeners.delete(listener);
      document.removeEventListener('visibilitychange', onVisible);
      if (timer !== null) clearTimeout(timer);
    };
  }, [enabled, resync]);
}
