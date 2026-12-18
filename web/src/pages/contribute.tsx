import { useState, useEffect } from 'react';
import { useRouter } from 'next/router';
import Link from 'next/link';
import Layout from '../components/Layout';
import LiveImpressions from '../components/LiveImpressions';
import CanvasSizes from '../components/CanvasSizes';
import ClubIcon from '../components/kit/ClubIcon';
import { IconCloud, IconPhone, IconUpload } from '../components/kit/icons';

export default function ContributePage() {
  const router = useRouter();
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem('access_token');
    if (!token) {
      router.push('/auth?redirect=/contribute');
    } else {
      setIsAuthenticated(true);
    }
  }, [router]);

  if (!isAuthenticated) {
    return (
      <Layout title="Contribute" description="Submit your pixel art">
        <div className="contribute-container">
          <div className="loading-state">Loading...</div>
        </div>
        <style jsx>{`
          .contribute-container {
            max-width: 600px;
            margin: 0 auto;
            padding: 24px;
          }
          .loading-state {
            text-align: center;
            padding: 48px;
            color: var(--text-muted);
          }
        `}</style>
      </Layout>
    );
  }

  return (
    <Layout title="Contribute" description="Submit your pixel art">
      <div className="contribute-container">
        <h1 className="mx-title">
          <ClubIcon name="contribute" size={48} /> Contribute
        </h1>

        <div className="ways">
          <Link href="/app" className="way app on-color">
            <h2>Draw in the app</h2>
            <p>Makapix Editor for iPhone, iPad and Android.</p>
            <span className="mx-btn">
              <IconPhone /> Get the app
            </span>
          </Link>
          <Link href="/submit" className="way">
            <h2>Upload</h2>
            <p>PNG, GIF, WebP or BMP.</p>
            <span className="mx-btn primary">
              <IconUpload /> Choose a file
            </span>
          </Link>
          <Link href="/divoom-import" className="way">
            <h2>Import from Divoom</h2>
            <p>On the website only.</p>
            <span className="mx-btn primary">
              <IconCloud /> Start
            </span>
          </Link>
        </div>

        <h2 className="sizes-title">
          Canvas sizes <Link href="/size_rules">All the rules</Link>
        </h2>
        <CanvasSizes />

        <LiveImpressions />
      </div>

      <style jsx>{`
        .contribute-container {
          max-width: calc(1024px + 2 * var(--page-pad));
          margin: 0 auto;
          padding: 26px var(--page-pad) 0;
        }
        .ways {
          display: grid;
          grid-template-columns: 2fr 1fr 1fr;
          gap: 16px;
          margin: 24px 0 40px;
        }
        .ways :global(.way) {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          gap: 10px;
          min-height: 260px;
          padding: 24px;
          border-radius: var(--radius-lg);
          background: var(--bg-secondary);
          color: var(--text-primary);
          text-decoration: none;
        }
        .ways :global(.way:hover) {
          outline: 3px solid var(--accent-cyan);
        }
        .ways :global(.way.app) {
          --ground: var(--yellow);
          --ink: #16151c;
          background: var(--ground);
          color: var(--ink);
        }
        .ways :global(.way.app:hover) {
          outline-color: #fff;
        }
        .ways :global(.mx-btn) {
          margin-top: auto;
        }
        .ways h2 {
          font-size: clamp(22px, 2.2vw, 30px);
        }
        .ways :global(.way:not(.app)) p {
          color: var(--text-secondary);
        }
        .sizes-title {
          font-size: 19px;
        }
        .sizes-title :global(a) {
          margin-left: 10px;
          font-family: 'Noto Sans', sans-serif;
          font-stretch: 100%;
          font-size: 15px;
          font-weight: 600;
          letter-spacing: 0;
        }
        @media (max-width: 1000px) {
          .ways {
            grid-template-columns: 1fr 1fr;
          }
          .ways :global(.way) {
            min-height: 200px;
          }
          .ways :global(.way.app) {
            grid-column: 1 / -1;
          }
        }
        @media (max-width: 600px) {
          .ways {
            grid-template-columns: minmax(0, 1fr);
          }
          .ways :global(.way) {
            min-height: 0;
          }
        }
      `}</style>
    </Layout>
  );
}
