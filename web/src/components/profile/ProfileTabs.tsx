/**
 * ProfileTabs component - tab switching for gallery/favourites, with the grid's
 * controls at the end of the row. Both tabs are visible to every viewer
 * (Favourites are public).
 */
import type { ReactNode } from 'react';
import { IconBolt, IconGrid } from '../kit/icons';

interface ProfileTabsProps {
  activeTab: 'gallery' | 'favourites';
  onTabChange: (tab: 'gallery' | 'favourites') => void;
  children?: ReactNode;
}

export default function ProfileTabs({ activeTab, onTabChange, children }: ProfileTabsProps) {
  return (
    <div className="profile-tabs">
      <button
        type="button"
        className={`tab ${activeTab === 'gallery' ? 'active' : ''}`}
        aria-pressed={activeTab === 'gallery'}
        onClick={() => onTabChange('gallery')}
      >
        <IconGrid /> Gallery
      </button>
      <button
        type="button"
        className={`tab ${activeTab === 'favourites' ? 'active' : ''}`}
        aria-pressed={activeTab === 'favourites'}
        onClick={() => onTabChange('favourites')}
      >
        <IconBolt /> Favourites
      </button>
      <div className="tools">{children}</div>

      <style jsx>{`
        .profile-tabs {
          display: flex;
          flex-wrap: wrap;
          align-items: flex-end;
          gap: 2px;
          border-bottom: 2px solid #2c2e3a;
        }
        .tab {
          display: flex;
          align-items: center;
          gap: 9px;
          margin-bottom: -2px;
          padding: 13px 18px;
          border-bottom: 4px solid transparent;
          color: var(--text-secondary);
          font-size: 16px;
          font-weight: 700;
        }
        .tab:hover {
          color: var(--text-primary);
        }
        .tab.active {
          color: var(--text-primary);
          border-color: var(--accent-cyan);
        }
        .tools {
          display: flex;
          gap: 8px;
          margin: 0 0 8px auto;
        }
        @media (max-width: 600px) {
          .tools {
            order: -1;
            width: 100%;
          }
          .tools > :global(*) {
            flex: 1;
          }
          .tab {
            flex: 1;
            justify-content: center;
            padding: 12px 8px;
          }
        }
      `}</style>
    </div>
  );
}
