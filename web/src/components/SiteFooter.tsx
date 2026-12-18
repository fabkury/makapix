import Link from 'next/link';
import ClubIcon from './kit/ClubIcon';

/** For pages that end; feeds do not. */
export default function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="inner">
        <ClubIcon name="logo" size={80} />
        <Link href="/guide/artists">Artist guide</Link>
        <Link href="/guide/makers">Maker guide</Link>
        <Link href="/players">Players</Link>
        <Link href="/app">App</Link>
        <Link href="/about">About</Link>
        <Link href="/about?tab=rules">Rules</Link>
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
        <a href="https://discord.gg/xk9umcujXV" target="_blank" rel="noopener noreferrer">
          Discord
        </a>
        <a href="https://github.com/fabkury/makapix" target="_blank" rel="noopener noreferrer">
          GitHub
        </a>
        <p>By @Fab and @m o n s t e r. Open source.</p>
      </div>
      <style jsx>{`
        .site-footer {
          padding: 28px var(--page-pad) 72px;
          border-top: 1px solid #2c2e3a;
          color: var(--text-secondary);
          font-size: 15px;
        }
        .inner {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 10px 24px;
          max-width: 1248px;
          margin: 0 auto;
        }
        .inner :global(.club-icon) {
          margin-left: -10px;
        }
        .inner :global(a) {
          color: inherit;
          text-decoration: underline;
          text-underline-offset: 0.2em;
        }
        .inner :global(a:hover) {
          color: var(--text-primary);
        }
        p {
          flex-basis: 100%;
        }
      `}</style>
    </footer>
  );
}
