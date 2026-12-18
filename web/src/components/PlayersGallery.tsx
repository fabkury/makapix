import { useEffect, useState } from 'react';
import { ensureCompatibleArtUrl } from '../utils/imageCompat';

interface Player {
  name: string;
  text: string;
  photo: string;
  alt: string;
  /** Columns of twelve, and the shape of the photo. */
  span: number;
  ratio: string;
  repo?: string;
}

const P3A = {
  name: 'p3a',
  text: '4-inch touch screen.',
  photo: 'p3a-with-makapix-club-artwork.jpg',
  alt: 'A p3a player on a desk, showing an artwork from the Club',
  repo: 'https://github.com/fabkury/p3a',
  // The artwork in the photo, "Xhuwaji draft" by m o n s t e r
  artwork: 'wbNZ',
};

const PLAYERS: Player[] = [
  {
    name: 'Pixel Jukebox',
    text: '64 × 64 LEDs, by @billydavis.',
    photo: 'pixel-jukebox-with-makapix-club-artwork.webp',
    alt: 'Pixel Jukebox, an LED matrix in a 3D-printed case, showing a pixel portrait',
    span: 5,
    ratio: '1',
    repo: 'https://github.com/billydavis/pixel-jukebox',
  },
  {
    name: 'p64',
    text: '64 × 64 LEDs, no soldering.',
    photo: 'p64-with-makapix-club-artwork.jpg',
    alt: 'A p64 LED matrix on a desk beside a laptop',
    span: 7,
    ratio: '774 / 546',
    repo: 'https://github.com/fabkury/p64',
  },
  {
    name: 'Orbit Station',
    text: 'Five round screens, by @billydavis.',
    photo: 'orbit-station-with-makapix-club-artwork.webp',
    alt: 'Orbit Station, five round screens in a row, each with a different artwork',
    span: 12,
    ratio: '1600 / 478',
    repo: 'https://github.com/billydavis/orbit-station',
  },
  {
    name: 'Web Player',
    text: 'Any screen with a browser.',
    photo: 'web-player-on-corsair-xeneon-edge.webp',
    alt: 'The Web Player as a widget on a long touch screen',
    span: 7,
    ratio: '774 / 622',
  },
  {
    name: 'Pixelix',
    text: 'LED matrix firmware, by @BlueAndi.',
    photo: 'pixelix-with-makapix-club-artwork.jpg',
    alt: 'A Pixelix LED matrix seen from above on a wooden table',
    span: 5,
    ratio: '1024 / 1168',
    repo: 'https://github.com/BlueAndi/Pixelix',
  },
];

/** Photos and names of the devices that play the Club. */
export default function PlayersGallery({ links = false }: { links?: boolean }) {
  const [drawn, setDrawn] = useState<{ src: string; title: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const base = process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin;
        const response = await fetch(`${base}/api/p/${P3A.artwork}`);
        if (!response.ok) return;
        const post = await response.json();
        if (!cancelled) setDrawn({ src: ensureCompatibleArtUrl(post.art_url, post.frame_count), title: post.title });
      } catch {
        // The photo alone still tells the story
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const build = (repo?: string) =>
    links &&
    repo && (
      <>
        {' '}
        <a href={repo} target="_blank" rel="noopener noreferrer">
          Build one
        </a>
      </>
    );

  return (
    <div className="players">
      <figure className="wide">
        <div className={drawn ? 'pair' : ''}>
          {drawn && <img src={drawn.src} alt={drawn.title} className="pixel-art square" />}
          <img className={drawn ? 'square' : 'photo'} src={`/players/${P3A.photo}`} alt={P3A.alt} loading="lazy" />
        </div>
        <figcaption>
          <h3>{P3A.name}</h3>
          {P3A.text}
          {build(P3A.repo)}
        </figcaption>
      </figure>
      {PLAYERS.map((player) => (
        <figure key={player.name} style={{ gridColumn: `span ${player.span}` }}>
          <img
            className="photo"
            src={`/players/${player.photo}`}
            alt={player.alt}
            loading="lazy"
            style={{ aspectRatio: player.ratio }}
          />
          <figcaption>
            <h3>{player.name}</h3>
            {player.text}
            {build(player.repo)}
          </figcaption>
        </figure>
      ))}
      <style jsx>{`
        .players {
          display: grid;
          grid-template-columns: repeat(12, minmax(0, 1fr));
          gap: 52px 24px;
        }
        figure {
          min-width: 0;
        }
        .wide {
          grid-column: 1 / -1;
        }
        .photo {
          display: block;
          width: 100%;
          object-fit: cover;
          border-radius: var(--radius-lg);
        }
        .pair {
          display: grid;
          grid-template-columns: 1fr 1fr;
        }
        .square {
          display: block;
          width: 100%;
          aspect-ratio: 1;
          object-fit: cover;
        }
        .pair .square:last-child {
          border-radius: 0 var(--radius-lg) var(--radius-lg) 0;
        }
        figcaption {
          margin-top: 14px;
          color: var(--text-secondary);
        }
        h3 {
          margin-bottom: 6px;
          color: var(--text-primary);
          font-size: clamp(22px, 2.3vw, 32px);
        }
        figcaption a {
          color: var(--text-primary);
          font-weight: 700;
          text-decoration: underline;
          text-underline-offset: 0.2em;
        }
        @media (max-width: 820px) {
          .players > figure {
            grid-column: 1 / -1 !important;
          }
        }
      `}</style>
    </div>
  );
}
