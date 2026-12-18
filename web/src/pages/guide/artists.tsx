import { useEffect, useState } from 'react';
import Link from 'next/link';
import CanvasSizes from '../../components/CanvasSizes';
import GuidePage, { type Chapter } from '../../components/GuidePage';
import StoreBadges from '../../components/StoreBadges';
import { STAGE_WIDE, fitArt } from '../../components/ArtStage';
import { useFrontPage } from '../../hooks/useFrontPage';
import { ensureCompatibleArtUrl } from '../../utils/imageCompat';

/** The same idea as the welcome page, with another artist's work. */
function Cover() {
  const page = useFrontPage();
  const hero = page?.heroes[1] ?? page?.heroes[0];
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    if (!hero) return;
    const measure = () => {
      const width = document.documentElement.clientWidth;
      const room = width >= STAGE_WIDE ? 384 : width;
      setSize(fitArt(hero.post.width, hero.post.height, room, room));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [hero]);

  return (
    <div
      className="guide-cover on-color"
      style={
        {
          '--ground': hero?.colors.ground ?? 'var(--bg-primary)',
          '--ink': hero?.colors.ink ?? 'var(--text-primary)',
        } as React.CSSProperties
      }
    >
      <div className="inner">
        <div>
          <h1>Draw it. Post it. Watch&nbsp;it&nbsp;travel.</h1>
          <p className="lead">For artists, and anyone who loves pixel art.</p>
          {hero && (
            <p className="credit">
              <Link href={`/p/${hero.post.public_sqid}`}>
                <b>{hero.post.title}</b>
              </Link>{' '}
              {hero.post.owner && (
                <>
                  by <Link href={`/u/${hero.post.owner.public_sqid}`}>{hero.post.owner.handle}</Link>
                </>
              )}
            </p>
          )}
        </div>
        <div className="art">
          {hero && size && (
            <Link href={`/p/${hero.post.public_sqid}`}>
              <img
                src={ensureCompatibleArtUrl(hero.post.art_url, hero.post.frame_count)}
                alt={hero.post.title}
                className="pixel-art"
                style={size}
              />
            </Link>
          )}
        </div>
      </div>
      <style jsx>{`
        .guide-cover {
          transition: background-color 0.35s, color 0.35s;
        }
        .credit {
          margin-top: 28px;
          font-size: 15px;
        }
        .credit :global(a) {
          color: inherit;
        }
        .art {
          display: flex;
          justify-content: center;
          min-width: 384px;
          min-height: 384px;
        }
        .art :global(img) {
          display: block;
        }
        @media (max-width: 820px) {
          .guide-cover .inner {
            display: flex;
            flex-direction: column-reverse;
            align-items: stretch;
            gap: 0;
            padding: 0;
          }
          .inner > :global(:first-child) {
            padding: 22px var(--page-pad) 28px;
          }
          .art {
            min-width: 0;
            min-height: 100vw;
          }
        }
      `}</style>
    </div>
  );
}

const CHAPTERS: Chapter[] = [
  {
    id: 'look-around',
    title: 'Look around',
    body: (
      <p>
        <Link href="/recommended">Recommended</Link> is open to everyone. Join free to see Recent, post, follow and
        comment.
      </p>
    ),
  },
  {
    id: 'editor',
    title: 'Get Makapix Editor',
    body: (
      <>
        <p>The app is the best way to enjoy the Club: a full animation studio with the whole Club inside.</p>
        <ul>
          <li>34 tools, all free, no ads</li>
          <li>1,024 frames, 128 layers each</li>
          <li>Timelapse of your strokes</li>
          <li>Works offline</li>
        </ul>
        <div className="yellow-box">
          <StoreBadges />
        </div>
      </>
    ),
  },
  {
    id: 'canvas',
    title: 'Pick a canvas',
    body: (
      <>
        <p>Start with 32 × 32 or 64 × 64. Most LED displays are 64 × 64.</p>
        <CanvasSizes />
        <p className="quiet">
          PNG, GIF, WebP or BMP. <Link href="/size_rules">All the rules</Link>
        </p>
      </>
    ),
  },
  {
    id: 'post',
    title: 'Post it',
    body: (
      <>
        <p>
          In the app, tap <b>Post to Club</b>. On the website, use <Link href="/contribute">Contribute</Link>.
        </p>
        <ul>
          <li>
            <b>Hashtags</b> help people find it. Some topics must be tagged, such as #nsfw, #politics and #violence.
          </li>
          <li>
            <b>License:</b> all rights reserved, unless you pick Creative Commons.
          </li>
          <li>
            <b>Review:</b> it is on your profile right away. A moderator checks it before it reaches Recent and search.
          </li>
        </ul>
        <p>Post only what you made or may share.</p>
      </>
    ),
  },
  {
    id: 'divoom',
    title: 'Bring your Divoom art',
    body: (
      <>
        <div className="yellow-box">
          <p>
            <b>On the website only, not in the app.</b>
          </p>
        </div>
        <ol>
          <li>
            Open <Link href="/divoom-import">Import from Divoom</Link>.
          </li>
          <li>Sign in to Divoom. We never see your password.</li>
          <li>Choose your artworks and send them.</li>
        </ol>
      </>
    ),
  },
  {
    id: 'travel',
    title: 'Watch it travel',
    body: (
      <>
        <ul>
          <li>
            <b>Views:</b> people stopped to look.
          </li>
          <li>
            <b>Plays:</b> it ran on a player, on a real display.
          </li>
          <li>
            <b>Remixes:</b> new works built on yours, if you allow it.
          </li>
        </ul>
        <p>
          Want one on your desk? <Link href="/players">See the players</Link>.
        </p>
      </>
    ),
  },
];

export default function ArtistGuide() {
  return (
    <GuidePage
      title="Artist guide"
      description="How to draw, post and share pixel art on Makapix Club, with the app or any editor."
      cover={<Cover />}
      chapters={CHAPTERS}
      after={
        <p>
          <Link href="/about?tab=rules">Rules</Link>, <Link href="/about?tab=moderation">Moderation</Link>,{' '}
          <Link href="/about?tab=licenses">Licenses</Link>
        </p>
      }
    />
  );
}
