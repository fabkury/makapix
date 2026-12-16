import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { IconX } from './kit/icons';

// Site-wide announcement banner. To retire the current announcement, set
// BANNER_ID to null. To publish a new one, change BANNER_ID (a new id makes
// the banner reappear for users who dismissed the previous one) and update
// the message/link below.
const BANNER_ID: string | null = 'get-the-app-2026-10';
const BANNER_HREF = '/app';
// Only among the art: the other pages a visitor can open promote the app themselves
const BANNER_PATHS = ['/recommended', '/p/[sqid]', '/u/[sqid]'];

export default function AnnouncementBanner() {
  const router = useRouter();
  const [visible, setVisible] = useState(false);
  const bannerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!BANNER_ID) return;
    try {
      if (localStorage.getItem(`banner_dismissed_${BANNER_ID}`) === '1') return;
    } catch {
      // ignore — show the banner if localStorage is unavailable
    }
    setVisible(true);
  }, []);

  const shown =
    Boolean(BANNER_ID) && visible && BANNER_PATHS.includes(router.pathname);

  // The banner renders inside the fixed header, so the space it occupies must
  // be pushed onto everything positioned off the header: --banner-height feeds
  // --header-offset and the main-content padding (see Layout.tsx). Track the
  // rendered height (the text can wrap on narrow screens) and zero it whenever
  // the banner is hidden.
  useEffect(() => {
    const root = document.documentElement;
    const el = bannerRef.current;
    if (!shown || !el) {
      root.style.setProperty('--banner-height', '0px');
      return;
    }
    const update = () =>
      root.style.setProperty('--banner-height', `${Math.ceil(el.getBoundingClientRect().height)}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.setProperty('--banner-height', '0px');
    };
  }, [shown]);

  const dismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(`banner_dismissed_${BANNER_ID}`, '1');
    } catch {
      // ignore
    }
  };

  if (!shown) return null;

  return (
    <div
      ref={bannerRef}
      className="announcement-banner"
      role="region"
      aria-label="Announcement"
    >
      <Link href={BANNER_HREF} className="announcement-link">
        Get the free app: Makapix Editor and the whole Club
      </Link>
      <button type="button" className="announcement-dismiss" aria-label="Dismiss announcement" onClick={dismiss}>
        <IconX />
      </button>

      <style jsx>{`
        .announcement-banner {
          display: flex;
          align-items: center;
          min-height: 44px;
          padding-left: 44px;
          background: var(--yellow);
          color: #16151c;
          font-size: 15px;
          font-weight: 600;
          /* Whole pixels: the page starts where this ends */
          line-height: 20px;
          text-align: center;
        }
        .announcement-banner :global(a.announcement-link) {
          flex: 1;
          padding: 8px 0;
          color: inherit;
        }
        .announcement-dismiss {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 44px;
          height: 44px;
          color: inherit;
        }
        .announcement-dismiss:hover {
          background: rgba(0, 0, 0, 0.12);
        }
        @media (max-width: 820px) {
          .announcement-banner {
            padding-left: 16px;
            font-size: 14px;
            line-height: 18px;
            text-align: left;
          }
        }
      `}</style>
    </div>
  );
}
