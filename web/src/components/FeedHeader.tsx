import type { ReactNode } from 'react';
import Link from 'next/link';
import { useTrendingHashtags } from '../hooks/useTrendingHashtags';
import ClubIcon, { type ClubIconName } from './kit/ClubIcon';
import { IconPlay } from './kit/icons';

interface FeedHeaderProps {
  title: string;
  icon?: ClubIconName;
  /** Opens the Web Player on this feed. */
  onPlay?: () => void;
  /** More controls, e.g. the filter button. */
  children?: ReactNode;
}

/** Title, controls and trending hashtags above a card grid, as wide as the grid. */
export default function FeedHeader({ title, icon, onPlay, children }: FeedHeaderProps) {
  const tags = useTrendingHashtags();

  return (
    <div className="feed-header">
      <div className="feed-title-row">
        <h1 className="mx-title">
          {icon && <ClubIcon name={icon} size={48} />}
          {title}
        </h1>
        <div className="feed-tools">
          {onPlay && (
            <button type="button" className="mx-btn" onClick={onPlay} title="Web Player">
              <IconPlay /> Play all
            </button>
          )}
          {children}
        </div>
      </div>
      {tags.length > 0 && (
        <div className="feed-tags">
          {tags.map((tag) => (
            <Link key={tag} href={`/hashtags/${encodeURIComponent(tag)}`} className="mx-pill">
              #{tag}
            </Link>
          ))}
        </div>
      )}

      <style jsx>{`
        .feed-header {
          max-width: 1024px;
          margin: 0 auto;
          padding: 26px 0 18px;
        }
        .feed-title-row {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 12px 20px;
        }
        .feed-tools {
          display: flex;
          gap: 8px;
        }
        .feed-tags {
          display: flex;
          gap: 6px;
          margin-top: 16px;
          overflow-x: auto;
          scrollbar-width: none;
        }
        .feed-tags::-webkit-scrollbar {
          display: none;
        }
        @media (max-width: 1055px) {
          .feed-header {
            padding-inline: 16px;
          }
        }
        @media (max-width: 820px) {
          .feed-header {
            padding-block: 18px 14px;
          }
          .feed-tools {
            width: 100%;
          }
          .feed-tools > :global(*) {
            flex: 1;
          }
        }
      `}</style>
    </div>
  );
}
