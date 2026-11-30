import { RecentPlayer } from './types';

interface RecentPlayersListProps {
  players: RecentPlayer[];
}

/** "3 h ago"-style age of a timestamp, coarse on purpose. */
function timeAgo(iso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} d ago`;
}

export default function RecentPlayersList({ players }: RecentPlayersListProps) {
  if (players.length === 0) {
    return (
      <p className="no-players">
        No other players seen in this window.
        <style jsx>{`
          .no-players {
            color: var(--text-muted, #6a6a80);
            font-style: italic;
            margin: 0;
          }
        `}</style>
      </p>
    );
  }

  return (
    <div className="recent-players">
      {players.map((player) => (
        <div key={player.id} className="recent-row">
          <span className="recent-name" title={player.name || undefined}>
            <span className="recent-dot">●</span>
            {player.owner_handle ? `${player.owner_handle} / ` : ''}
            {player.name || 'Unnamed Player'}
          </span>
          <span className="recent-device">
            {[player.device_model, player.firmware_version].filter(Boolean).join(' · ')}
          </span>
          <span className="recent-seen" title={new Date(player.last_seen_at).toLocaleString()}>
            {timeAgo(player.last_seen_at)}
          </span>
        </div>
      ))}
      <style jsx>{`
        .recent-players {
          display: flex;
          flex-direction: column;
        }

        .recent-row {
          display: grid;
          grid-template-columns: minmax(0, 2fr) minmax(0, 1.5fr) auto;
          gap: 12px;
          align-items: baseline;
          padding: 8px 0;
          border-bottom: 1px solid rgba(255, 255, 255, 0.05);
          font-size: 0.85rem;
        }

        .recent-row:last-child {
          border-bottom: none;
        }

        .recent-name {
          color: var(--text-primary, #e8e8f0);
          font-weight: 600;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .recent-dot {
          color: var(--text-muted, #6a6a80);
          margin-right: 8px;
        }

        .recent-device {
          color: var(--text-muted, #6a6a80);
          font-family: monospace;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .recent-seen {
          color: var(--text-secondary, #a0a0b8);
          font-family: monospace;
          white-space: nowrap;
        }

        @media (max-width: 560px) {
          .recent-row {
            grid-template-columns: minmax(0, 1fr) auto;
          }

          .recent-device {
            display: none;
          }
        }
      `}</style>
    </div>
  );
}
