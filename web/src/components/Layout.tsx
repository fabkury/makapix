import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Head from 'next/head';
import { authenticatedFetch, clearLoggedOutMarker, clearTokens, logout } from '../lib/api';
import SocialNotificationBadge from './SocialNotificationBadge';
import AnnouncementBanner from './AnnouncementBanner';
import ClubIcon, { type ClubIconName } from './kit/ClubIcon';
import { IconBook, IconChevronDown, IconGrid, IconHeart, IconLogOut, IconPhone, IconRemix, IconShield, IconTv, IconUser } from './kit/icons';

interface LayoutProps {
  children: ReactNode;
  title?: string;
  description?: string;
}

interface NavItem {
  href: string;
  icon: ClubIconName;
  label: string;
  matchPaths: string[];
}

// Same sequence as the app: avatar, notifications, [space], then these
const MEMBER_NAV: NavItem[] = [
  { href: '/contribute', icon: 'contribute', label: 'Contribute', matchPaths: ['/contribute', '/submit', '/divoom-import'] },
  { href: '/recommended', icon: 'recommended', label: 'Recommended', matchPaths: ['/recommended'] },
  { href: '/recent', icon: 'recent', label: 'Recent', matchPaths: ['/recent', '/posts'] },
  // The landing page: `/` redirects here (docs/pulse/)
  { href: '/pulse', icon: 'pulse', label: 'Pulse', matchPaths: ['/pulse'] },
  { href: '/search', icon: 'search', label: 'Search', matchPaths: ['/search', '/hashtags'] },
];

// Only what a visitor can open
const VISITOR_NAV: NavItem[] = [
  { href: '/recommended', icon: 'recommended', label: 'Recommended', matchPaths: ['/recommended'] },
  { href: '/players', icon: 'player', label: 'Players', matchPaths: ['/players'] },
  { href: '/guide/artists', icon: 'contribute', label: 'Guides', matchPaths: ['/guide'] },
];

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;
// Layout mounts with every page: remember the answer, so a member's header does
// not start out as a visitor's on each navigation.
let knownMember = false;

export default function Layout({ children, title, description }: LayoutProps) {
  const router = useRouter();
  const [isLoggedIn, setLoggedIn] = useState(knownMember);
  const setIsLoggedIn = (member: boolean) => {
    knownMember = member;
    setLoggedIn(member);
    document.documentElement.toggleAttribute('data-member', member);
  };
  const [userId, setUserId] = useState<string | null>(null);
  const [publicSqid, setPublicSqid] = useState<string | null>(null);
  // Cache moderator status in localStorage to avoid flash on page navigation
  const [isModerator, setIsModerator] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('is_moderator') === 'true';
  });
  // Prevent header avatar "flashing" on navigation: Layout is mounted per-page in this app,
  // so without a synchronous initial value, the avatar briefly renders as the placeholder
  // until `/api/auth/me` completes. Cache it in localStorage and hydrate immediately.
  const [avatarUrl, setAvatarUrl] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem('avatar_url');
  });
  const [isHeaderHidden, setIsHeaderHidden] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const menuPanelRef = useRef<HTMLDivElement>(null);
  // Note: We intentionally do NOT change --header-offset when the header hides.
  // The header uses transform to slide out, but the page layout stays fixed.
  // This prevents scroll jumps when the header shows/hides.

  useIsomorphicLayoutEffect(() => {
    setIsLoggedIn(!!localStorage.getItem('access_token'));
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('access_token');
    const storedUserId = localStorage.getItem('user_id');
    const storedPublicSqid = localStorage.getItem('public_sqid');
    setIsLoggedIn(!!token);
    setUserId(storedUserId);
    setPublicSqid(storedPublicSqid);

    // Fetch user roles and avatar if logged in
    if (token) {
      const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || '';
      authenticatedFetch(`${apiBaseUrl}/api/auth/me`)
        .then(res => {
          if (res.status === 401) {
            // Token refresh failed - clear tokens and redirect to login
            clearTokens();
            setIsLoggedIn(false);
            setIsModerator(false);
            try { localStorage.removeItem('is_moderator'); } catch { /* ignore */ }
            return null;
          }
          return res.ok ? res.json() : null;
        })
        .then(data => {
          if (data?.roles) {
            const roles = data.roles as string[];
            const isMod = roles.includes('moderator') || roles.includes('owner');
            setIsModerator(isMod);
            try {
              if (isMod) localStorage.setItem('is_moderator', 'true');
              else localStorage.removeItem('is_moderator');
            } catch {
              // ignore
            }
          }
          if (data?.user) {
            // Sync localStorage with actual user data from API
            if (data.user.id) {
              const newUserId = String(data.user.id);
              const oldUserId = localStorage.getItem('user_id');
              localStorage.setItem('user_id', newUserId);
              setUserId(newUserId);
              // Dispatch custom event if userId changed (so auth-gated providers re-check)
              if (oldUserId !== newUserId) {
                window.dispatchEvent(new Event('localStorageUpdated'));
              }
            }
            if (data.user.public_sqid) {
              localStorage.setItem('public_sqid', data.user.public_sqid);
              setPublicSqid(data.user.public_sqid);
            }
            if (data.user.avatar_url) {
              setAvatarUrl(data.user.avatar_url);
              try {
                localStorage.setItem('avatar_url', data.user.avatar_url);
              } catch {
                // ignore
              }
            } else {
              setAvatarUrl(null);
              try {
                localStorage.removeItem('avatar_url');
              } catch {
                // ignore
              }
            }
          }
        })
        .catch(() => {
          // Silently ignore errors - user just won't see mod icon
        });
    }
  }, []);

  // Sync header avatar immediately when profile updates within the same tab.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { avatar_url?: string | null } | undefined;
      if (detail && 'avatar_url' in detail) {
        setAvatarUrl(detail.avatar_url ?? null);
        try {
          if (detail.avatar_url) localStorage.setItem('avatar_url', detail.avatar_url);
          else localStorage.removeItem('avatar_url');
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('makapix:user-updated', handler as EventListener);
    return () => window.removeEventListener('makapix:user-updated', handler as EventListener);
  }, []);

  // Delta-based header show/hide: scrolling down 256px hides, scrolling up 256px shows.
  // This allows repeated hide/show cycles anywhere on the page.
  const scrollAnchorRef = useRef(0);
  const lastScrollYRef = useRef(0);

  useEffect(() => {
    let rafId: number | null = null;

    const SCROLL_DELTA = 256; // Trigger hide/show after scrolling this much
    const SHOW_AT_TOP = 64;   // Always show when near the top

    const onScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const y = window.scrollY || 0;
        const lastY = lastScrollYRef.current;
        const scrollingDown = y > lastY;
        const scrollingUp = y < lastY;

        setIsHeaderHidden((prev) => {
          // Always show when near the top
          if (y <= SHOW_AT_TOP) {
            scrollAnchorRef.current = y;
            return false;
          }

          if (scrollingDown && !prev) {
            // Header is visible, scrolling down - check if we've scrolled enough to hide
            const scrolledDown = y - scrollAnchorRef.current;
            if (scrolledDown >= SCROLL_DELTA) {
              scrollAnchorRef.current = y;
              return true; // Hide
            }
          } else if (scrollingUp && prev) {
            // Header is hidden, scrolling up - check if we've scrolled enough to show
            const scrolledUp = scrollAnchorRef.current - y;
            if (scrolledUp >= SCROLL_DELTA) {
              scrollAnchorRef.current = y;
              return false; // Show
            }
          } else if (scrollingDown && prev) {
            // Already hidden, scrolling down - update anchor to track position
            scrollAnchorRef.current = y;
          } else if (scrollingUp && !prev) {
            // Already visible, scrolling up - update anchor to track position
            scrollAnchorRef.current = y;
          }

          return prev;
        });

        lastScrollYRef.current = y;
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  // Listen for OAuth success message from popup
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      // Only trust OAuth results from our own origin. Without this, any page
      // that opened this window could postMessage a forged OAUTH_SUCCESS with
      // attacker-controlled tokens and silently log the victim into the
      // attacker's account (login CSRF / session fixation).
      if (event.origin !== window.location.origin) return;
      if (event.data && event.data.type === 'OAUTH_SUCCESS') {
        const { tokens, redirectUrl } = event.data;
        if (tokens) {
          localStorage.setItem('access_token', tokens.access_token || tokens.token);
          clearLoggedOutMarker();
          // refresh_token is now stored in HttpOnly cookie, not in localStorage
          // Do not store refresh_token even if provided
          localStorage.setItem('user_id', String(tokens.user_id));
          localStorage.setItem('user_key', tokens.user_key || '');
          localStorage.setItem('public_sqid', tokens.public_sqid || '');
          localStorage.setItem('user_handle', tokens.user_handle || '');
          // Dispatch custom event so auth-gated providers (notifications SSE) pick up the new session
          window.dispatchEvent(new Event('localStorageUpdated'));

          // Use redirectUrl from message if provided, otherwise check needs_welcome
          if (redirectUrl) {
            // Extract path from full URL if needed
            const url = new URL(redirectUrl, window.location.origin);
            router.push(url.pathname + url.search);
          } else if (tokens.needs_welcome) {
            // Fallback: redirect to welcome page if needs_welcome is true
            router.push('/new-account-welcome');
          } else {
            // Default: the signed-in landing page (`/` → Pulse)
            router.push('/');
          }
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [router]);

  useEffect(() => {
    if (!menuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        menuPanelRef.current && !menuPanelRef.current.contains(t) &&
        menuTriggerRef.current && !menuTriggerRef.current.contains(t)
      ) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    setMenuOpen(false);
  }, [router.pathname]);

  const handleLogout = async () => {
    setMenuOpen(false);
    await logout();
    router.replace('/welcome');
  };

  const isActive = (item: NavItem): boolean =>
    item.matchPaths.some((path) => router.pathname === path || router.pathname.startsWith(`${path}/`));

  const pageTitle = title ? `${title} - Makapix Club` : 'Makapix Club';

  const closeMenu = () => setMenuOpen(false);

  return (
    <>
      <Head>
        <title>{pageTitle}</title>
        {description && <meta name="description" content={description} key="description" />}
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/logo.png" />
      </Head>

      <div
        className="app-container"
        style={{ '--header-offset': 'calc(var(--header-height) + var(--banner-height, 0px))' } as React.CSSProperties}
      >
        <header className={`header ${isHeaderHidden ? 'header-hidden' : ''} ${isLoggedIn ? 'header-member' : 'header-visitor'}`}>
          <div className="header-top-row">
            <div className="header-left">
              <button
                ref={menuTriggerRef}
                type="button"
                className={`logo-link ${menuOpen ? 'logo-link-open' : ''}`}
                aria-label="Open menu"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
              >
                <ClubIcon name="logo" size={64} className="logo" trim />
                {!isLoggedIn && <IconChevronDown size={14} />}
              </button>

              {isLoggedIn && publicSqid && (
                <Link
                  href={`/u/${publicSqid}`}
                  className={`user-profile-link ${router.pathname === '/u/[sqid]' && router.query.sqid === publicSqid ? 'active' : ''}`}
                  aria-label="My Profile"
                  suppressHydrationWarning
                >
                  {avatarUrl ? (
                    <img
                      src={avatarUrl.startsWith('http') ? avatarUrl : `${typeof window !== 'undefined' ? (process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin) : ''}${avatarUrl}`}
                      alt="Profile"
                      className="user-avatar"
                    />
                  ) : (
                    <IconUser size={20} />
                  )}
                </Link>
              )}

              {isLoggedIn && <SocialNotificationBadge />}

              {isLoggedIn && isModerator && (
                <Link
                  href="/mod-dashboard"
                  className={`mod-dashboard-link ${router.pathname === '/mod-dashboard' ? 'active' : ''}`}
                  aria-label="Moderator Dashboard"
                  title="Moderator Dashboard"
                  suppressHydrationWarning
                >
                  <IconShield size={22} />
                </Link>
              )}
            </div>

            <nav className="nav" aria-label="Main navigation">
              {(isLoggedIn ? MEMBER_NAV : VISITOR_NAV).map((item) => {
                const active = isActive(item);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`nav-item ${active ? 'nav-item-active' : ''}`}
                    aria-label={item.label}
                    aria-current={active ? 'page' : undefined}
                  >
                    <ClubIcon name={item.icon} trim />
                    <span className="nav-label">{item.label}</span>
                  </Link>
                );
              })}
            </nav>

            {!isLoggedIn && (
              <div className="header-join">
                <Link href="/auth" className="log-in">
                  Log in
                </Link>
                <Link href="/auth?mode=register" className="mx-btn primary">
                  Join free
                </Link>
              </div>
            )}

            {menuOpen && (
              <div ref={menuPanelRef} className="menu-panel" role="menu" aria-label="More navigation">
                {isLoggedIn ? (
                  publicSqid && (
                    <>
                      <Link href={`/u/${publicSqid}`} className="menu-item" role="menuitem" onClick={closeMenu}>
                        <IconUser /> My profile
                      </Link>
                      <Link href="/remixes" className="menu-item" role="menuitem" onClick={closeMenu}>
                        <IconRemix /> Remixes of my works
                      </Link>
                      {isModerator && (
                        <Link href="/mod-dashboard" className="menu-item" role="menuitem" onClick={closeMenu}>
                          <IconShield /> Moderator dashboard
                        </Link>
                      )}
                      <div className="menu-divider" role="separator" />
                    </>
                  )
                ) : (
                  <Link href="/welcome" className="menu-item" role="menuitem" onClick={closeMenu}>
                    <IconGrid /> Welcome
                  </Link>
                )}
                <Link href="/app" className="menu-item" role="menuitem" onClick={closeMenu}>
                  <IconPhone /> Get the app
                </Link>
                <Link href="/players" className="menu-item" role="menuitem" onClick={closeMenu}>
                  <IconTv /> Players
                </Link>
                <Link href="/guide/artists" className="menu-item" role="menuitem" onClick={closeMenu}>
                  <IconBook /> Guide for artists
                </Link>
                <Link href="/guide/makers" className="menu-item" role="menuitem" onClick={closeMenu}>
                  <IconBook /> Guide for makers
                </Link>
                <Link href="/about" className="menu-item" role="menuitem" onClick={closeMenu}>
                  <IconHeart /> About
                </Link>
                {isLoggedIn && (
                  <>
                    <div className="menu-divider" role="separator" />
                    <button type="button" className="menu-item" role="menuitem" onClick={handleLogout}>
                      <IconLogOut /> Log out
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          {!isLoggedIn && <AnnouncementBanner />}
        </header>

        <main className="main-content">{children}</main>
      </div>

      <style jsx>{`
        .app-container {
          display: flex;
          flex-direction: column;
        }
        .main-content {
          width: 100%;
          /* The header slides out by transform, so the page never jumps */
          padding-top: calc(var(--header-height) + var(--banner-height, 0px));
        }

        .header {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          z-index: 100;
          background: #000;
          border-bottom: 1px solid #2c2e3a;
          transition: transform 200ms ease-out, opacity 200ms ease-out;
        }
        .header.header-hidden {
          transform: translateY(-100%);
          opacity: 0;
          pointer-events: none;
        }
        .header-top-row {
          position: relative;
          display: flex;
          align-items: center;
          justify-content: space-between;
          /* The border is part of the header's height: the page starts right below it */
          height: calc(var(--header-height) - 1px);
          padding: 0 var(--page-pad);
          /* From one button to the next, on both sides of the header. Half of it
             is padding on each button, so the buttons are easy to hit. */
          --bar-gap: 26px;
          --icon-size: 32px;
        }
        .header-top-row :global(.club-icon:not(.logo)) {
          flex: none;
          width: var(--icon-size) !important;
          height: var(--icon-size) !important;
        }

        .header-left {
          display: flex;
          align-items: center;
          gap: var(--bar-gap);
        }
        .logo-link {
          display: flex;
          align-items: center;
          height: 56px;
          --icon-size: 64px;
          color: var(--text-muted);
        }
        .logo-link:hover,
        .logo-link-open {
          color: var(--text-primary);
        }
        .logo-link :global(svg) {
          margin-left: 5px;
        }
        .header-left :global(a.user-profile-link),
        .header-left :global(a.mod-dashboard-link) {
          display: flex;
          align-items: center;
          justify-content: center;
          width: var(--icon-size);
          height: var(--icon-size);
          color: var(--text-secondary);
        }
        .header-left :global(a.user-profile-link) {
          border-radius: 50%;
          background: var(--bg-tertiary);
        }
        .header-left :global(a.user-profile-link:hover),
        .header-left :global(a.user-profile-link.active) {
          box-shadow: 0 0 0 2px var(--accent-cyan);
        }
        .header-left :global(a.mod-dashboard-link) {
          width: 16px;
        }
        .header-left :global(a.mod-dashboard-link:hover),
        .header-left :global(a.mod-dashboard-link.active) {
          color: var(--accent-cyan);
        }
        .user-avatar {
          width: 100%;
          height: 100%;
          object-fit: cover;
          border-radius: 50%;
        }

        .nav {
          display: flex;
          align-items: center;
          margin-left: auto;
          /* The last button's half gap is not part of the page's margin */
          margin-right: calc(var(--bar-gap) / -2);
        }
        .nav :global(a.nav-item) {
          position: relative;
          display: flex;
          align-items: center;
          gap: 8px;
          height: 46px;
          padding: 0 calc(var(--bar-gap) / 2);
          border-radius: var(--radius);
          color: var(--text-secondary);
          font-size: 15px;
          font-weight: 600;
          text-decoration: none;
          transition: background var(--transition-fast), color var(--transition-fast);
        }
        .nav :global(a.nav-item:hover) {
          background: var(--bg-tertiary);
          color: var(--text-primary);
        }
        .nav :global(a.nav-item-active) {
          color: var(--text-primary);
        }
        .nav :global(a.nav-item-active::after) {
          content: '';
          position: absolute;
          left: calc(var(--bar-gap) / 2);
          right: calc(var(--bar-gap) / 2);
          bottom: -5px;
          height: 3px;
          border-radius: 3px 3px 0 0;
          background: var(--accent-cyan);
        }

        .header-join {
          display: flex;
          align-items: center;
          gap: 4px;
          margin-left: calc(var(--bar-gap) / 2 + 14px);
        }
        .header-join :global(a.log-in) {
          padding: 10px 12px;
          color: var(--text-primary);
          font-size: 15px;
          font-weight: 600;
        }

        .menu-panel {
          position: absolute;
          top: 54px;
          left: calc(var(--page-pad) - 8px);
          z-index: 110;
          min-width: 240px;
          padding: 6px 0;
          overflow: hidden;
          background: #08090c;
          border-radius: var(--radius-lg);
          box-shadow: 0 0 0 2px #2c2e3a, 0 16px 40px rgba(0, 0, 0, 0.65);
        }
        .menu-panel :global(.menu-item) {
          display: flex;
          align-items: center;
          gap: 12px;
          width: 100%;
          min-height: 42px;
          padding: 10px 16px;
          color: var(--text-primary);
          font-size: 15px;
          text-align: left;
          text-decoration: none;
        }
        .menu-panel :global(.menu-item svg) {
          flex: none;
          color: var(--text-muted);
        }
        .menu-panel :global(.menu-item:hover),
        .menu-panel :global(.menu-item:hover svg) {
          color: var(--accent-cyan);
        }
        .menu-panel :global(.menu-item:hover) {
          background: var(--bg-tertiary);
        }
        .menu-divider {
          height: 1px;
          margin: 6px 0;
          background: #2c2e3a;
        }

        @media (max-width: 1060px) {
          .header-top-row {
            --bar-gap: 16px;
            --icon-size: 28px;
          }
          .nav :global(a.nav-item) {
            gap: 6px;
            font-size: 14px;
          }
        }

        @media (max-width: 820px) {
          .header-top-row {
            padding: 0 12px;
            --bar-gap: clamp(8px, 5.6vw - 8px, 20px);
          }
          .logo-link {
            --icon-size: 56px;
          }
          .logo-link :global(.logo) {
            width: 56px;
            height: 56px;
          }
          .menu-panel {
            left: 8px;
          }
          /* Also in the menu; the row is full */
          .header-left :global(a.mod-dashboard-link) {
            display: none;
          }

          /* Members: one row, as in the app */
          .header-member .nav :global(.nav-label) {
            display: none;
          }

          /* Visitors: the names matter more than the height */
          .header-visitor .header-top-row {
            flex-wrap: wrap;
            align-content: flex-start;
          }
          .header-visitor .header-join {
            margin-left: auto;
          }
          .header-visitor .header-join :global(.mx-btn) {
            min-height: 38px;
          }
          .header-visitor .nav {
            order: 1;
            width: calc(100% + 24px);
            height: 48px;
            margin: 0 -12px;
            border-top: 1px solid #2c2e3a;
          }
          .header-visitor .nav :global(a.nav-item) {
            flex: 1;
            flex-direction: column;
            justify-content: center;
            gap: 1px;
            height: 48px;
            padding: 0;
            border-radius: 0;
            font-size: 11px;
            line-height: 1.2;
          }
          .header-visitor .nav :global(a.nav-item-active::after) {
            left: 14px;
            right: 14px;
            bottom: 0;
          }
        }

        /* Until the first effect, the server's HTML shows a visitor's header */
        :global(html[data-member]) .header-visitor .nav,
        :global(html[data-member]) .header-visitor .header-join {
          visibility: hidden;
        }
      `}</style>
    </>
  );
}
