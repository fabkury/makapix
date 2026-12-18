/**
 * ProfileStats component - user statistics in one dense horizontal row.
 *
 * One arrow chip flips the directional stats (docs/given-stats/ S4):
 *   ▼ received (default)        ▲ given
 * - 👤 Followers               / Following
 * - ⚡ Reactions received       / given
 * - 👁️ Views received           / given
 * - 📺 Impressions received     / given
 * 🖼️ Posts and 🧮 Reputation are the same in both modes.
 *
 * Every profile opens on ▼: the page keys this component by profile, so the
 * flip is never carried over (S6). A null given number is hidden by the
 * member and drawn as a dash (S7).
 */

import { ReactNode, useState } from 'react';
import { IconBolt, IconCalculator, IconEye, IconImage, IconTv, IconUser } from '../kit/icons';
import { formatCount } from '../../utils/formatCount';
import { UserProfileStats as Stats } from '../../types/profile';

interface ProfileStatsProps {
  stats: Stats;
  reputation: number;
  onFollowerClick?: () => void;
  /** ▲ mode: clicking 👤 (the members this member follows). */
  onFollowingClick?: () => void;
  /** ▲ mode: clicking ⚡ (the artworks this member reacted to). */
  onReactionsGivenClick?: () => void;
  /** Opens Post Management; clicking the 🖼️ icon or the artwork count. */
  onPostsClick?: () => void;
  /** Opens the Artist Dashboard; clicking the 👁️/📺 icons or their counts (▼ mode). */
  onViewsClick?: () => void;
  /** Optional actions rendered at the right of the row (e.g. the overflow menu). */
  actions?: ReactNode;
}

interface StatProps {
  icon: ReactNode;
  /** null = hidden by the member. */
  value: number | null | undefined;
  title: string;
  onClick?: () => void;
}

function Stat({ icon, value, title, onClick }: StatProps) {
  const hidden = value === null;
  return (
    <div
      className={`stat${onClick ? ' stat-clickable' : ''}`}
      onClick={onClick}
      title={hidden ? `${title}: hidden by this member` : title}
    >
      <span className="stat-icon">{icon}</span>
      <span className={`stat-value${hidden ? ' stat-hidden' : ''}`}>
        {hidden ? '–' : formatCount(value ?? 0)}
      </span>
    </div>
  );
}

export default function ProfileStats({
  stats,
  reputation,
  onFollowerClick,
  onFollowingClick,
  onReactionsGivenClick,
  onPostsClick,
  onViewsClick,
  actions,
}: ProfileStatsProps) {
  const [given, setGiven] = useState(false);
  const sep = <div className="stat-separator" />;

  return (
    <div className="profile-stats">
      <button
        type="button"
        className={`direction-chip${given ? ' is-given' : ''}`}
        onClick={() => setGiven((g) => !g)}
        aria-pressed={given}
        aria-label={
          given
            ? 'Showing what this member gave. Switch to received.'
            : 'Showing what this member received. Switch to given.'
        }
        title={given ? 'Given — tap for received' : 'Received — tap for given'}
        data-testid="stats-direction"
      >
        {given ? '▲' : '▼'}
      </button>
      {given ? (
        <Stat
          icon={<IconUser />}
          value={stats.following_count ?? 0}
          title="Following"
          onClick={onFollowingClick}
        />
      ) : (
        <Stat icon={<IconUser />} value={stats.follower_count} title="Followers" onClick={onFollowerClick} />
      )}
      {sep}
      <Stat
        icon={<IconImage />}
        value={stats.total_posts}
        title={onPostsClick ? 'Post Management' : 'Artworks'}
        onClick={onPostsClick}
      />
      {sep}
      {given ? (
        <>
          <Stat
            icon={<IconBolt />}
            value={stats.total_reactions_given ?? 0}
            title="Reactions given"
            onClick={onReactionsGivenClick}
          />
          {sep}
          <Stat icon={<IconEye />} value={stats.total_views_given} title="Views given" />
          {sep}
          <Stat icon={<IconTv />} value={stats.total_impressions_given} title="Impressions given" />
        </>
      ) : (
        <>
          <Stat icon={<IconBolt />} value={stats.total_reactions_received} title="Reactions received" />
          {sep}
          <Stat
            icon={<IconEye />}
            value={stats.total_views}
            title={onViewsClick ? 'Artist Dashboard' : 'Views received'}
            onClick={onViewsClick}
          />
          {sep}
          <Stat
            icon={<IconTv />}
            value={stats.total_impressions ?? 0}
            title={onViewsClick ? 'Artist Dashboard' : 'Impressions received'}
            onClick={onViewsClick}
          />
        </>
      )}
      {sep}
      <Stat icon={<IconCalculator />} value={reputation} title="Reputation" />
      {actions && <div className="stat-actions">{actions}</div>}

      <style jsx>{`
        .profile-stats {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          margin: -6px;
          margin-top: 10px;
          font-size: 1rem;
        }
        .profile-stats > :global(*) {
          margin: 6px;
        }
        .direction-chip {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 22px;
          height: 22px;
          padding: 0;
          border: 1px solid rgba(255, 255, 255, 0.25);
          border-radius: 6px;
          background: transparent;
          color: var(--text-secondary);
          font-size: 0.7rem;
          line-height: 1;
          cursor: pointer;
          transition: color var(--transition-fast), border-color var(--transition-fast);
        }
        .direction-chip:hover {
          color: var(--text-primary);
          border-color: rgba(255, 255, 255, 0.5);
        }
        .direction-chip.is-given {
          color: var(--accent-cyan);
          border-color: var(--accent-cyan);
        }
        .profile-stats :global(.stat) {
          display: flex;
          align-items: center;
        }
        .profile-stats :global(.stat > * + *) {
          margin-left: 5px;
        }
        .profile-stats :global(.stat-icon) {
          display: flex;
          color: var(--text-secondary);
        }
        .profile-stats :global(.stat-value) {
          color: var(--text-primary);
          font-weight: 700;
        }
        .profile-stats :global(.stat-hidden) {
          color: var(--text-muted);
        }
        .stat-actions {
          display: flex;
          align-items: center;
        }
        .profile-stats :global(.stat-clickable) {
          cursor: pointer;
        }
        .profile-stats :global(.stat-clickable:hover) {
          opacity: 0.7;
        }
        .profile-stats :global(.stat-separator) {
          width: 4px;
        }
        @media (max-width: 600px) {
          .profile-stats {
            margin: -4px -2px;
            margin-top: 10px;
          }
          /* Phones: one line for typical numbers. No separators, tighter
             gaps, slightly smaller type; long numbers still wrap. */
          .profile-stats {
            font-size: 0.8rem;
          }
          .profile-stats > :global(*) {
            margin: 4px 2px;
          }
          .profile-stats :global(.stat-separator) {
            display: none;
          }
          .profile-stats :global(.stat > * + *) {
            margin-left: 2px;
          }
          .profile-stats :global(.stat-icon) {
            font-size: 0.85rem;
          }
          .direction-chip {
            width: 20px;
            height: 20px;
          }
        }
      `}</style>
    </div>
  );
}
