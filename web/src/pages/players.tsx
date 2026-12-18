import Link from 'next/link';
import Layout from '../components/Layout';
import PlayersGallery from '../components/PlayersGallery';
import SiteFooter from '../components/SiteFooter';
import { BuildSymbol } from '../components/brand/Symbols';
import ClubIcon from '../components/kit/ClubIcon';

export default function PlayersPage() {
  return (
    <Layout title="Players" description="Displays that play pixel art straight from Makapix Club, and how to build one.">
      <div className="players-page">
        <h1 className="mx-title">
          <ClubIcon name="player" size={48} /> Players
        </h1>
        <PlayersGallery links />
        <Link href="/guide/makers" className="build">
          <BuildSymbol />
          <span>
            <h2>Build your own</h2>
            <p>Start on a laptop, no hardware needed.</p>
          </span>
        </Link>
      </div>
      <SiteFooter />
      <style jsx>{`
        .players-page {
          max-width: 1328px;
          margin: 0 auto;
          padding: 26px var(--page-pad) 72px;
        }
        .players-page > :global(.mx-title) {
          margin-bottom: 24px;
        }
        .players-page :global(.build) {
          display: flex;
          align-items: center;
          gap: 32px;
          margin-top: 72px;
          padding: 28px 32px;
          border-radius: var(--radius-lg);
          background: var(--bg-secondary);
          color: var(--text-primary);
          text-decoration: none;
        }
        .players-page :global(.build:hover) {
          outline: 2px solid var(--accent-cyan);
        }
        .players-page :global(.build .club-symbol) {
          flex: none;
          width: clamp(84px, 10vw, 120px);
        }
        h2 {
          font-size: clamp(24px, 2.8vw, 40px);
        }
        p {
          margin-top: 6px;
          color: var(--text-secondary);
        }
      `}</style>
    </Layout>
  );
}
