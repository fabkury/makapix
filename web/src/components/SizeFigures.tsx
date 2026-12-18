import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ensureCompatibleArtUrl } from '../utils/imageCompat';

/**
 * The pictures of /size_rules. They share one scale, `--px`: an art pixel is one
 * CSS pixel, or less where the window is too narrow for all the squares. (There the
 * last picture is drawn larger than the rest, to keep its labels legible.)
 */

const SQUARES = [8, 16, 32, 64, 128, 256];

// Keep in step with ALLOWED_SMALL_DIMENSIONS (api/app/vault.py)
const SMALL: { base: number; sizes: [number, number][] }[] = [
  { base: 8, sizes: [[8, 8], [8, 16], [16, 8], [8, 32], [32, 8]] },
  { base: 16, sizes: [[16, 16], [16, 32], [32, 16]] },
  { base: 32, sizes: [[32, 32], [32, 64], [64, 32]] },
  { base: 64, sizes: [[64, 64], [64, 128], [128, 64]] },
];

interface Art {
  public_sqid: string;
  title: string;
  art_url: string;
  frame_count: number;
  owner: { handle: string; public_sqid: string };
}

const px = (n: number) => `calc(var(--px) * ${n})`;

/** Every square size side by side, each filled by the newest Recommended artwork of that size. */
export function SquareSizes() {
  const [arts, setArts] = useState<Record<number, Art>>({});

  useEffect(() => {
    let cancelled = false;
    const base = process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin;
    SQUARES.forEach(async (n) => {
      try {
        // Without the visitor's session: everyone sees the same, public art
        const response = await fetch(
          `${base}/api/post?promoted=true&limit=1&width_min=${n}&width_max=${n}&height_min=${n}&height_max=${n}`,
          { credentials: 'omit' },
        );
        const art: Art | undefined = response.ok ? (await response.json()).items[0] : undefined;
        if (art && !cancelled) setArts((all) => ({ ...all, [n]: art }));
      } catch {
        // A plain square stays
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const artists = Array.from(
    new Map(SQUARES.flatMap((n) => (arts[n] ? [[arts[n].owner.public_sqid, arts[n].owner.handle] as const] : []))),
  );

  return (
    <figure>
      <div className="row">
        {SQUARES.map((n) => {
          const art = arts[n];
          const side = { width: px(n), height: px(n) };
          return (
            <div key={n} className="size">
              {art ? (
                <Link href={`/p/${art.public_sqid}`} title={`"${art.title}" by ${art.owner.handle}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={ensureCompatibleArtUrl(art.art_url, art.frame_count)}
                    alt={`${art.title} by ${art.owner.handle}`}
                    className="pixel-art"
                    style={side}
                  />
                </Link>
              ) : (
                <span className="box" style={side} />
              )}
              <span className="label">
                {n}
                <span className="by">×{n}</span>
              </span>
            </div>
          );
        })}
      </div>
      {artists.length > 0 && (
        <figcaption>
          Art by{' '}
          {artists.map(([sqid, handle], i) => (
            <span key={sqid}>
              {i > 0 && ', '}
              <Link href={`/u/${sqid}`}>{handle}</Link>
            </span>
          ))}
        </figcaption>
      )}
      <style jsx>{`
        .row {
          display: flex;
          align-items: flex-end;
          justify-content: space-between;
        }
        .size {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 8px;
          font-size: 14px;
          font-weight: 600;
          line-height: 1;
        }
        .size :global(a),
        .size img {
          display: block;
        }
        .box {
          background: var(--text-primary);
        }
        /* No room on phones; they are all squares */
        @media (max-width: 640px) {
          .by {
            display: none;
          }
        }
        figcaption {
          margin-top: 16px;
          color: var(--text-secondary);
          font-size: 14px;
        }
        figcaption :global(a) {
          white-space: nowrap;
          color: var(--accent-cyan);
        }
      `}</style>
    </figure>
  );
}

/** The sizes below 128 px, rotations included. */
export function SmallSizes() {
  return (
    <div className="groups">
      {SMALL.map(({ base, sizes }) => (
        <div key={base}>
          <h3>{base} px base</h3>
          <ul>
            {sizes.map(([w, h]) => (
              <li key={`${w}x${h}`}>
                <span style={{ width: px(w), height: px(h) }} />
                {w}×{h}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <style jsx>{`
        .groups {
          display: grid;
          grid-template-columns: repeat(2, auto);
          justify-content: space-between;
          gap: 32px 24px;
        }
        .groups > div {
          display: flex;
          flex-direction: column;
        }
        h3 {
          margin-bottom: 14px;
          color: var(--text-secondary);
          font-size: 15px;
        }
        ul {
          display: flex;
          flex-wrap: wrap;
          align-items: flex-end;
          gap: 16px 20px;
          margin-top: auto;
          list-style: none;
        }
        li {
          font-size: 14px;
          font-weight: 600;
          line-height: 1;
        }
        span {
          display: block;
          margin-bottom: 8px;
          background: var(--text-primary);
        }
        @media (max-width: 640px) {
          .groups {
            grid-template-columns: auto;
            justify-content: start;
          }
        }
      `}</style>
    </div>
  );
}

const EXAMPLES: [number, number][] = [
  [128, 128],
  [240, 160],
  [160, 220],
  [256, 256],
];

/** Where the corner of a canvas may land when both sides are 128 px or more. */
export function FreeSizes() {
  return (
    <svg
      viewBox="-1 -1 320 280"
      role="img"
      aria-label="Canvases drawn from one shared corner. The opposite corner may land anywhere between 128 by 128 and 256 by 256."
    >
      <rect x="128" y="128" width="128" height="128" fill="var(--accent-cyan)" opacity="0.22" />
      {EXAMPLES.map(([w, h]) => (
        <g key={`${w}x${h}`}>
          <rect width={w} height={h} fill="none" stroke="var(--text-primary)" strokeWidth="2" />
          <circle cx={w} cy={h} r="5" fill="var(--accent-cyan)" />
          <text
            x={w === 256 ? w : w - 9}
            y={w === 256 ? h + 20 : h - 10}
            textAnchor={w === 256 ? 'middle' : 'end'}
            fill="var(--text-primary)"
            fontSize="14"
            fontWeight="600"
          >
            {w}×{h}
          </text>
        </g>
      ))}
      <style jsx>{`
        svg {
          display: block;
          flex: none;
          width: calc(var(--px) * 320);
          min-width: 280px;
          height: auto;
        }
      `}</style>
    </svg>
  );
}
