import Link from 'next/link';
import { BuildSymbol, DrawSymbol } from './brand/Symbols';

/** The way into each guide. */
export default function GuideDoors() {
  return (
    <section className="doors" aria-label="Guides">
      <Link href="/guide/artists">
        <DrawSymbol />
        <span>
          <h2>I want to draw</h2>
          <p>From first pixel to someone&rsquo;s desk.</p>
        </span>
      </Link>
      <Link href="/guide/makers">
        <BuildSymbol />
        <span>
          <h2>I want to build</h2>
          <p>From bare board to a live display.</p>
        </span>
      </Link>
      <style jsx>{`
        .doors {
          display: grid;
          grid-template-columns: 1fr 1fr;
          border-top: 1px solid #2c2e3a;
        }
        .doors :global(a) {
          display: flex;
          align-items: center;
          gap: clamp(20px, 3vw, 48px);
          padding: clamp(32px, 5vw, 80px) var(--page-pad);
          color: var(--text-primary);
          text-decoration: none;
        }
        .doors :global(a + a) {
          border-left: 1px solid #2c2e3a;
        }
        .doors :global(a:hover) {
          background: var(--bg-secondary);
        }
        .doors :global(.club-symbol) {
          flex: none;
          width: clamp(110px, 13vw, 190px);
          transition: transform 0.25s;
        }
        .doors :global(a:hover .club-symbol) {
          transform: translateY(-6px);
        }
        h2 {
          font-size: clamp(26px, 3.1vw, 46px);
        }
        p {
          margin-top: 10px;
          color: var(--text-secondary);
          font-size: 18px;
        }
        @media (max-width: 820px) {
          .doors {
            grid-template-columns: minmax(0, 1fr);
          }
          .doors :global(a + a) {
            border-top: 1px solid #2c2e3a;
            border-left: 0;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .doors :global(.club-symbol) {
            transition: none;
          }
        }
      `}</style>
    </section>
  );
}
