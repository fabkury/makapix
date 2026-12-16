import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Layout from '../components/Layout';
import ArtStage from '../components/ArtStage';
import EditorBand from '../components/EditorBand';
import LedCompare from '../components/LedCompare';
import PlayersGallery from '../components/PlayersGallery';
import SiteFooter from '../components/SiteFooter';
import Slogan from '../components/brand/Slogan';
import { BuildSymbol, DrawSymbol } from '../components/brand/Symbols';
import { IconPause, IconPlay } from '../components/kit/icons';
import { useArtOverlay } from '../hooks/useArtOverlay';
import { useFrontPage, type FrontPagePost } from '../hooks/useFrontPage';
import { ensureCompatibleArtUrl } from '../utils/imageCompat';

const NEUTRAL = { ground: '#0e0f13', ink: '#e8e8f0', accents: ['#00d4ff'], steady_sides: false };

/** Double-size tiles in the moving strip, by position. */
const BIG = new Set([0, 5, 11, 16, 22]);

/** Where each work hangs on the wall: column, row and size in units of 16 art
 *  pixels. One unit is the same length for every work, so a small canvas looks
 *  small and a big one looks big. */
const WALL: [number, number, number][] = [
  [0, 0, 8],
  [13, 3, 8],
  [8.5, 0, 4],
  [8.5, 5, 4],
  [0, 9.5, 4],
  [8.5, 10, 4],
  [13, 0, 2],
  [15.5, 0, 2],
  [4.5, 11.5, 2],
  [18, 1, 1],
  [19, 0, 1],
  [20, 1, 1],
  [4.5, 9.5, 1],
  [5.75, 9.5, 1],
  [7, 9.5, 1],
  [7, 12.5, 1],
];

/** Pairs each work with a place of its own size; places without a work stay empty. */
function hang(posts: FrontPagePost[]) {
  const left = [...WALL];
  return posts.flatMap((post) => {
    const i = left.findIndex(([, , size]) => size * 16 === post.width);
    if (i < 0) return [];
    const [place] = left.splice(i, 1);
    return [{ post, place }];
  });
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function MovingStrip({ posts }: { posts: FrontPagePost[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [moving, setMoving] = useState(false);
  const held = useRef(false);
  const { open, overlay, isOpen } = useArtOverlay(posts);

  useEffect(() => setMoving(!reducedMotion()), []);

  useEffect(() => {
    const strip = ref.current;
    if (!strip || !moving || isOpen) return;
    let frame = 0;
    let last = 0;
    let position = strip.scrollLeft;
    const step = (now: number) => {
      const elapsed = Math.min(50, now - (last || now));
      last = now;
      if (held.current) {
        position = strip.scrollLeft;
      } else {
        const loop = (strip.firstElementChild as HTMLElement | null)?.offsetWidth || 1;
        position = (position + elapsed * 0.026) % loop;
        strip.scrollLeft = position;
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [moving, isOpen, posts.length]);

  const hold = () => {
    held.current = true;
  };
  const release = () => {
    held.current = false;
  };

  return (
    <section aria-label="Recommended artworks">
      <div
        className="strip"
        ref={ref}
        onPointerEnter={hold}
        onPointerLeave={release}
        onFocus={hold}
        onBlur={release}
        onTouchStart={hold}
        onTouchEnd={release}
      >
        {[0, 1, 2].map((copy) => (
          <div className="block" key={copy} aria-hidden={copy > 0}>
            {posts.map((post, i) => (
              <Link
                key={post.id}
                href={`/p/${post.public_sqid}`}
                className={BIG.has(i) ? 'big' : undefined}
                title={post.owner ? `${post.title} by ${post.owner.handle}` : post.title}
                tabIndex={copy ? -1 : undefined}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.preventDefault();
                  open(i, e.currentTarget);
                }}
              >
                <img
                  src={ensureCompatibleArtUrl(post.art_url, post.frame_count)}
                  alt={post.title}
                  className="pixel-art"
                  loading="lazy"
                  draggable={false}
                />
              </Link>
            ))}
          </div>
        ))}
      </div>
      <div className="bar">
        <Link href="/recommended">See all recommended</Link>
        <button type="button" onClick={() => setMoving((v) => !v)}>
          {moving ? <IconPause /> : <IconPlay />} {moving ? 'Pause' : 'Play'}
        </button>
      </div>
      {overlay}
      <style jsx>{`
        .strip {
          display: flex;
          overflow-x: auto;
          scrollbar-width: none;
          background: #000;
        }
        .strip::-webkit-scrollbar {
          display: none;
        }
        .block {
          flex: none;
          display: grid;
          grid-auto-flow: column dense;
          grid-template-rows: 128px 128px;
          grid-auto-columns: 128px;
        }
        .block :global(a) {
          display: block;
          overflow: hidden;
        }
        .block :global(a.big) {
          grid-column: span 2;
          grid-row: span 2;
        }
        .block :global(a:focus-visible) {
          outline-offset: -4px;
        }
        .block :global(img) {
          display: block;
          width: 100%;
          height: 100%;
          object-fit: cover;
        }
        .bar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 8px var(--page-pad) 14px;
          font-size: 15px;
          font-weight: 700;
        }
        .bar :global(a) {
          color: inherit;
          text-decoration: underline;
          text-underline-offset: 0.2em;
        }
        .bar button {
          display: flex;
          align-items: center;
          gap: 9px;
          min-height: 44px;
          color: inherit;
          font-size: inherit;
          font-weight: 700;
        }
      `}</style>
    </section>
  );
}

function Wall({ posts }: { posts: FrontPagePost[] }) {
  const hung = useMemo(() => hang(posts), [posts]);
  const shown = useMemo(() => hung.map((h) => h.post), [hung]);
  const { open, overlay } = useArtOverlay(shown);

  return (
    <div className="wall">
      {hung.map(({ post, place: [column, row, size] }, i) => (
        <figure
          key={post.id}
          style={{ '--c': column, '--r': row, '--s': size } as React.CSSProperties}
          className={size > 1 ? 'named' : undefined}
        >
          <Link
            href={`/p/${post.public_sqid}`}
            title={post.owner ? `${post.title} by ${post.owner.handle}` : post.title}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              open(i, e.currentTarget);
            }}
          >
            <img
              src={ensureCompatibleArtUrl(post.art_url, post.frame_count)}
              alt={post.title}
              className="pixel-art"
              loading="lazy"
              draggable={false}
            />
          </Link>
          {size > 1 && <figcaption>{post.owner?.handle}</figcaption>}
        </figure>
      ))}
      {overlay}
      <style jsx>{`
        /* 4 screen pixels per art pixel, 3 on smaller windows, 2 on phones */
        .wall {
          --u: 64px;
          position: relative;
          width: calc(var(--u) * 21);
          height: calc(var(--u) * 14.3);
          margin: 0 auto;
        }
        figure {
          position: absolute;
          top: calc(var(--u) * var(--r));
          left: calc(var(--u) * var(--c));
          width: calc(var(--u) * var(--s));
        }
        figure :global(a) {
          display: block;
        }
        figure :global(a:hover) {
          outline: 4px solid #fff;
        }
        figure :global(img) {
          display: block;
          width: calc(var(--u) * var(--s));
          height: calc(var(--u) * var(--s));
        }
        figcaption {
          padding-top: 6px;
          overflow: hidden;
          font-size: 14px;
          font-weight: 700;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        @media (max-width: 1430px) {
          .wall {
            --u: 48px;
          }
        }
        @media (max-width: 1100px) {
          .wall {
            --u: 32px;
            display: flex;
            flex-wrap: wrap;
            align-items: flex-start;
            gap: 20px 16px;
            width: auto;
            height: auto;
          }
          figure {
            position: static;
          }
        }
      `}</style>
    </div>
  );
}

export default function WelcomePage() {
  const page = useFrontPage();
  const hero = page?.heroes[0];
  const colors = hero?.colors ?? NEUTRAL;
  const [accent, setAccent] = useState(0);

  // The slogan's period goes through the artwork's colors
  useEffect(() => {
    if (colors.accents.length < 2 || reducedMotion()) return;
    const timer = setInterval(() => setAccent((n) => n + 1), 900);
    return () => clearInterval(timer);
  }, [colors.accents]);

  const led = page?.wall.find((post) => post.width === 64);

  return (
    <Layout
      title="We make pixels"
      description="A home for pixel artists, and for the people who build screens for their art. Free, no ads."
    >
      <div
        className="welcome"
        style={
          {
            '--ground': colors.ground,
            '--ink': colors.ink,
            '--period': colors.accents[accent % colors.accents.length],
          } as React.CSSProperties
        }
      >
        <div className="hero on-color">
          {hero ? (
            <Link href={`/p/${hero.post.public_sqid}`} aria-label={hero.post.title}>
              <ArtStage
                key={hero.post.id}
                art={hero.post}
                ground={colors.ground}
                stretchSides={colors.steady_sides}
                maxHeight={(h) => Math.max(h - 56 - Math.min(window.innerWidth, 1440) * 0.088 - 172, 320)}
              />
            </Link>
          ) : (
            <div className="waiting" />
          )}
          <h1 aria-label="We make pixels.">
            <Slogan />
          </h1>
          <div className="under">
            <p className="lead">
              A home for pixel artists, and for the people who build screens for their art. Free, no ads.
            </p>
            <div className="go">
              <Link href="/auth?mode=register" className="mx-btn big">
                Join free
              </Link>
              <Link href="/recommended" className="mx-btn big line">
                See art
              </Link>
              <Link href="/app" className="mx-btn big line">
                Get the app
              </Link>
            </div>
            <p className="credit">
              {hero && (
                <>
                  <Link href={`/p/${hero.post.public_sqid}`}>
                    <b>{hero.post.title}</b>
                  </Link>{' '}
                  {hero.post.owner && (
                    <>
                      by <Link href={`/u/${hero.post.owner.public_sqid}`}>{hero.post.owner.handle}</Link>
                    </>
                  )}
                </>
              )}
            </p>
          </div>
          {page && page.strip.length > 0 && <MovingStrip posts={page.strip} />}
        </div>

        <section className="draw">
          <div className="intro">
            <h2>Some of us draw them.</h2>
            <p>All at one scale, from 16 × 16 to 128 × 128.</p>
          </div>
          {page && <Wall posts={page.wall} />}
          <div className="facts">
            <div>
              <h3>Your portfolio</h3>
              <p>One link, sharp pixels.</p>
            </div>
            <div>
              <h3>Your stats</h3>
              <p>Views, reactions, and plays on real displays.</p>
            </div>
            <div>
              <h3>Your rights</h3>
              <p>All reserved, or Creative Commons. You choose.</p>
            </div>
          </div>
        </section>

        <EditorBand />

        <section className="light">
          <div className="compare">
            <div>
              <h2>Some of us light them up.</h2>
              <p>Makapix players show the Club&rsquo;s art on desks and shelves.</p>
            </div>
            {led && <LedCompare art={led} />}
          </div>
          <PlayersGallery />
          <div className="count">
            {page && page.recommended_plays > 0 && (
              <>
                <b>{page.recommended_plays.toLocaleString('en-US')}</b>
                <p>plays of recommended art on players so far</p>
              </>
            )}
            <Link href="/players">All players</Link>
          </div>
        </section>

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
        </section>

        <section className="close on-color">
          <h2>Come in, we are open!</h2>
          <div>
            <Link href="/auth?mode=register" className="mx-btn big">
              Join free
            </Link>
            <Link href="/auth" className="mx-btn big line">
              Log in
            </Link>
          </div>
        </section>
        <SiteFooter />
      </div>

      <style jsx>{`
        .welcome h2 {
          font-size: clamp(30px, 4.6vw, 66px);
          letter-spacing: -0.04em;
          line-height: 1.02;
        }
        .on-color {
          transition: background-color 0.35s, color 0.35s;
        }
        .waiting {
          height: max(320px, calc(100vh - 56px - min(100vw, 1440px) * 0.088 - 172px));
        }
        h1 {
          max-width: 1440px;
          margin: 0 auto;
          padding: clamp(18px, 2.2vw, 30px) var(--page-pad) 0;
        }
        .under {
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
          align-items: center;
          gap: 32px;
          max-width: 1440px;
          margin: 0 auto;
          padding: clamp(16px, 1.8vw, 24px) var(--page-pad) 28px;
        }
        .lead {
          max-width: 25em;
          font-size: 18px;
          font-weight: 500;
          line-height: 1.42;
        }
        .go {
          display: flex;
          gap: 10px;
        }
        .credit {
          justify-self: end;
          font-size: 15px;
          text-align: right;
        }
        .credit :global(a) {
          color: inherit;
        }

        .draw,
        .light {
          padding-block: clamp(60px, 7.4vw, 116px);
        }
        .draw {
          max-width: 1440px;
          margin: 0 auto;
          padding-inline: var(--page-pad);
        }
        .intro {
          display: flex;
          flex-wrap: wrap;
          align-items: flex-end;
          justify-content: space-between;
          gap: 16px 48px;
          margin-bottom: clamp(32px, 4vw, 64px);
        }
        .intro h2 {
          max-width: 9em;
        }
        .intro p,
        .compare p {
          color: var(--text-secondary);
          font-size: 18px;
        }
        .facts {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 24px 48px;
          margin-top: clamp(32px, 4vw, 56px);
          padding-top: 24px;
          border-top: 2px solid var(--text-primary);
        }
        .facts h3 {
          font-size: clamp(19px, 1.8vw, 24px);
        }
        .facts p {
          margin-top: 6px;
          color: var(--text-secondary);
        }

        .light {
          max-width: 1328px;
          margin: 0 auto;
          padding-inline: var(--page-pad);
        }
        .compare {
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          align-items: center;
          gap: clamp(32px, 5vw, 88px);
          margin-bottom: clamp(52px, 6.5vw, 100px);
        }
        .compare p {
          max-width: 30em;
          margin-top: 20px;
        }
        .count {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          gap: 8px 28px;
          margin-top: 64px;
          padding-top: 24px;
          border-top: 2px solid var(--text-primary);
        }
        .count b {
          font-family: var(--font-display);
          font-stretch: 125%;
          font-size: clamp(44px, 6.6vw, 96px);
          font-variant-numeric: tabular-nums;
          font-weight: 850;
          letter-spacing: -0.045em;
          line-height: 0.95;
        }
        .count p {
          color: var(--text-secondary);
        }
        .count :global(a) {
          margin-left: auto;
          color: var(--text-primary);
          font-weight: 700;
          text-decoration: underline;
          text-underline-offset: 0.2em;
        }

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
        .doors h2 {
          font-size: clamp(26px, 3.1vw, 46px);
        }
        .doors p {
          margin-top: 10px;
          color: var(--text-secondary);
          font-size: 18px;
        }

        .close {
          padding: clamp(56px, 8vw, 116px) var(--page-pad);
          text-align: center;
        }
        .close div {
          display: flex;
          flex-wrap: wrap;
          justify-content: center;
          gap: 12px;
          margin-top: 26px;
        }

        @media (max-width: 1100px) {
          .under {
            grid-template-columns: minmax(0, 1fr) auto;
          }
          .credit {
            grid-column: 1 / -1;
            justify-self: start;
            text-align: left;
          }
          .compare {
            grid-template-columns: minmax(0, 1fr);
          }
        }
        @media (max-width: 820px) {
          .waiting {
            height: 100vw;
          }
          .under {
            grid-template-columns: minmax(0, 1fr);
            gap: 18px;
          }
          .go {
            flex-wrap: wrap;
          }
          .go :global(.mx-btn) {
            flex: 1;
          }
          .go :global(.mx-btn:first-child) {
            flex: 1 0 100%;
          }
          .facts,
          .doors {
            grid-template-columns: minmax(0, 1fr);
          }
          .doors :global(a + a) {
            border-top: 1px solid #2c2e3a;
            border-left: 0;
          }
          .count :global(a) {
            margin-left: 0;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .on-color,
          .doors :global(.club-symbol) {
            transition: none;
          }
        }
      `}</style>
    </Layout>
  );
}
