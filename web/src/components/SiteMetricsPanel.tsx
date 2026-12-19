import { IconAlertTriangle } from './kit/icons';
import { useState, useEffect, useMemo, useCallback } from 'react';
import { authenticatedFetch } from '../lib/api';
import {
  DailyCount,
  HourlyCount,
  OnlinePlayer,
  RecentPlayer,
  SitewideStats,
  TrendPoint,
} from './metrics/types';
import { CHART } from './metrics/theme';
import { countryName, getCountryFlag } from './metrics/format';
import BarList, { BarListItem } from './metrics/BarList';
import ChartCard from './metrics/ChartCard';
import DeviceGrid from './metrics/DeviceGrid';
import KpiCard from './metrics/KpiCard';
import KpiGrid from './metrics/KpiGrid';
import ChartGrid from './metrics/ChartGrid';
import OnlinePlayersGrid from './metrics/OnlinePlayersGrid';
import RecentPlayersList from './metrics/RecentPlayersList';
import TrendChart from './metrics/TrendChart';

function zipDaily(views: DailyCount[], visitors?: DailyCount[]): TrendPoint[] {
  return (views || []).map((day, i) => ({
    x: day.date,
    primary: day.count,
    secondary: visitors?.[i]?.count ?? 0,
  }));
}

function zipHourly(views: HourlyCount[], visitors?: HourlyCount[]): TrendPoint[] {
  return (views || []).map((hour, i) => ({
    x: hour.hour,
    primary: hour.count,
    secondary: visitors?.[i]?.count ?? 0,
  }));
}

function toPoints(series?: DailyCount[]): TrendPoint[] {
  return (series || []).map((day) => ({ x: day.date, primary: day.count }));
}

function toItems(record?: Record<string, number>): BarListItem[] {
  return Object.entries(record || {}).map(([key, count]) => ({
    key,
    label: key,
    title: key,
    count,
  }));
}

// The windows GET /admin/sitewide-stats?days= accepts.
const WINDOWS = [7, 14, 30, 90] as const;

function sumDaily(a: DailyCount[], b: DailyCount[]): TrendPoint[] {
  return (a || []).map((day, i) => ({ x: day.date, primary: day.count + (b?.[i]?.count ?? 0) }));
}

// Players shown in the ranking before "Show all" expands it.
const TOP_PLAYERS_SHOWN = 10;

export default function SiteMetricsPanel() {
  const [stats, setStats] = useState<SitewideStats | null>(null);
  const [onlinePlayers, setOnlinePlayers] = useState<OnlinePlayer[]>([]);
  const [recentPlayers, setRecentPlayers] = useState<RecentPlayer[]>([]);
  const [recentWindowDays, setRecentWindowDays] = useState(7);
  const [showAllPlayers, setShowAllPlayers] = useState(false);
  const [days, setDays] = useState<number>(14);

  const applyPlayers = useCallback(
    (data: {
      online_players?: OnlinePlayer[];
      recent_players?: RecentPlayer[];
      recent_window_days?: number;
    }) => {
      setOnlinePlayers(data.online_players || []);
      setRecentPlayers(data.recent_players || []);
      if (data.recent_window_days) setRecentWindowDays(data.recent_window_days);
    },
    []
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [includeUnauthenticated, setIncludeUnauthenticated] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const API_BASE_URL = typeof window !== 'undefined'
    ? (process.env.NEXT_PUBLIC_API_BASE_URL || window.location.origin)
    : '';

  useEffect(() => {
    const fetchStats = async () => {
      // Changing the window keeps the page on screen while the next loads.
      setIsRefreshing(true);
      setError(null);

      try {
        const response = await authenticatedFetch(`${API_BASE_URL}/api/admin/sitewide-stats?days=${days}`);

        if (response.status === 401) {
          setError('Authentication required');
          setLoading(false);
          return;
        }

        if (!response.ok) {
          if (response.status === 403) {
            setError('You don\'t have permission to view sitewide metrics');
          } else {
            setError('Failed to load sitewide metrics');
          }
          setLoading(false);
          return;
        }

        const data = await response.json();
        setStats(data);
      } catch (err) {
        console.error('Error fetching sitewide stats:', err);
        setError('Failed to load sitewide metrics');
      } finally {
        setLoading(false);
        setIsRefreshing(false);
      }
    };

    const fetchOnlinePlayers = async () => {
      try {
        const response = await authenticatedFetch(`${API_BASE_URL}/api/admin/online-players`);
        if (response.ok) {
          const data = await response.json();
          applyPlayers(data);
        }
      } catch (err) {
        console.error('Error fetching online players:', err);
      }
    };

    fetchStats();
    fetchOnlinePlayers();
  }, [API_BASE_URL, applyPlayers, days]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      const [statsResponse, playersResponse] = await Promise.all([
        authenticatedFetch(`${API_BASE_URL}/api/admin/sitewide-stats?refresh=true&days=${days}`),
        authenticatedFetch(`${API_BASE_URL}/api/admin/online-players`),
      ]);

      if (statsResponse.ok) {
        const data = await statsResponse.json();
        setStats(data);
      }

      if (playersResponse.ok) {
        const data = await playersResponse.json();
        applyPlayers(data);
      }
    } catch (err) {
      console.error('Error refreshing sitewide stats:', err);
    } finally {
      setIsRefreshing(false);
    }
  };

  // Swap between all-traffic and authenticated-only series based on the toggle.
  const displayedStats = useMemo(() => {
    if (!stats) return null;

    if (includeUnauthenticated) {
      return {
        page_views: stats.totals.page_views,
        unique_visitors: stats.totals.unique_visitors,
        previous_page_views: stats.previous.page_views,
        previous_unique_visitors: stats.previous.unique_visitors,
        daily_views: stats.daily_views,
        daily_unique_visitors: stats.daily_unique_visitors,
        hourly_views: stats.hourly_views,
        hourly_unique_visitors: stats.hourly_unique_visitors,
        views_by_page: stats.views_by_page,
        views_by_country: stats.views_by_country,
        views_by_device: stats.views_by_device,
        top_referrers: stats.top_referrers,
      };
    } else {
      return {
        page_views: stats.totals.page_views_authenticated,
        unique_visitors: stats.totals.unique_visitors_authenticated,
        previous_page_views: stats.previous.page_views_authenticated,
        previous_unique_visitors: stats.previous.unique_visitors_authenticated,
        daily_views: stats.daily_views_authenticated,
        daily_unique_visitors: stats.daily_unique_visitors_authenticated,
        hourly_views: stats.hourly_views_authenticated,
        hourly_unique_visitors: stats.hourly_unique_visitors_authenticated,
        views_by_page: stats.views_by_page_authenticated,
        views_by_country: stats.views_by_country_authenticated,
        views_by_device: stats.views_by_device_authenticated,
        top_referrers: stats.top_referrers_authenticated,
      };
    }
  }, [stats, includeUnauthenticated]);

  const dailyTraffic = useMemo(
    () => (displayedStats ? zipDaily(displayedStats.daily_views, displayedStats.daily_unique_visitors) : []),
    [displayedStats]
  );
  const hourlyTraffic = useMemo(
    () => (displayedStats ? zipHourly(displayedStats.hourly_views, displayedStats.hourly_unique_visitors) : []),
    [displayedStats]
  );
  const playerTrend = useMemo(() => toPoints(stats?.daily_player_views), [stats]);
  const activeMembersTrend = useMemo(
    () => toPoints(stats?.community?.daily_active_members),
    [stats]
  );
  // Reactions (post reactions + comment likes) over comments.
  const engagementTrend = useMemo<TrendPoint[]>(() => {
    const c = stats?.community;
    if (!c) return [];
    return sumDaily(c.daily_post_reactions, c.daily_comment_likes).map((point, i) => ({
      ...point,
      secondary: c.daily_comments[i]?.count ?? 0,
    }));
  }, [stats]);

  const countryItems = useMemo<BarListItem[]>(
    () =>
      Object.entries(displayedStats?.views_by_country || {}).map(([code, count]) => ({
        key: code,
        label: `${getCountryFlag(code)} ${countryName(code)}`,
        title: countryName(code),
        count,
      })),
    [displayedStats]
  );
  const playerItems = useMemo<BarListItem[]>(
    () =>
      Object.entries(stats?.views_by_player || {}).map(([name, count]) => ({
        key: name,
        label: `📺 ${name}`,
        title: name,
        count,
      })),
    [stats]
  );

  if (loading) {
    return (
      <div className="metrics-loading">
        <div className="loading-spinner"></div>
        <p>Loading sitewide metrics...</p>
        <style jsx>{`
          .metrics-loading {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            padding: 60px 24px;
            color: var(--text-muted, #6a6a80);
          }

          .loading-spinner {
            width: 40px;
            height: 40px;
            border: 3px solid var(--bg-tertiary, #1a1a24);
            border-top-color: var(--accent-cyan, #00d4ff);
            border-radius: 50%;
            animation: spin 0.8s linear infinite;
            margin-bottom: 16px;
          }

          @keyframes spin {
            to {
              transform: rotate(360deg);
            }
          }
        `}</style>
      </div>
    );
  }

  if (error || !stats || !displayedStats) {
    return (
      <div className="metrics-error">
        <span className="error-icon"><IconAlertTriangle size={40} /></span>
        <p>{error || 'No metrics data available'}</p>
        <style jsx>{`
          .metrics-error {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            padding: 60px 24px;
            color: var(--text-muted, #6a6a80);
          }

          .error-icon {
            font-size: 2rem;
            margin-bottom: 12px;
          }
        `}</style>
      </div>
    );
  }

  const pageItems = toItems(displayedStats.views_by_page);
  const referrerItems = toItems(displayedStats.top_referrers);
  const errorItems = toItems(stats.errors_by_type);

  // The window's totals are never null (only `previous` can be).
  const wd = stats.window_days;
  const t = stats.totals as Record<keyof typeof stats.totals, number>;
  const reactions = t.post_reactions + t.comment_likes;
  const previousReactions =
    stats.previous.post_reactions == null || stats.previous.comment_likes == null
      ? null
      : stats.previous.post_reactions + stats.previous.comment_likes;

  return (
    <div className="site-metrics">
      {/* Window + filter row */}
      <div className="controls-row">
        <div className="window-picker" role="group" aria-label="Period">
          {WINDOWS.map((w) => (
            <button
              key={w}
              className={w === days ? 'window-btn active' : 'window-btn'}
              aria-pressed={w === days}
              disabled={isRefreshing}
              onClick={() => setDays(w)}
            >
              {w} days
            </button>
          ))}
        </div>
        <label className="toggle-label">
          <input
            type="checkbox"
            checked={includeUnauthenticated}
            onChange={(e) => setIncludeUnauthenticated(e.target.checked)}
          />
          <span>Include unauthenticated traffic</span>
        </label>
        <span className="controls-hint">
          Applies to traffic charts and breakdowns; signups, posts, errors, and player stats always
          count everything.
        </span>
      </div>

      {stats.available_days < stats.window_days && (
        <p className="controls-hint">
          Our daily records cover only the last {stats.available_days} of these {stats.window_days} days.
        </p>
      )}

      {/* Community */}
      <ChartCard
        title="Community"
        subtitle={`Last ${wd} days, compared with the ${wd} days before · not affected by the visitor filter`}
      >
        <div className="player-kpis">
          <KpiCard
            label="Active members"
            value={t.active_members.toLocaleString()}
            current={t.active_members}
            previous={stats.previous.active_members}
            hint="Signed-in members who posted, commented, reacted, liked a comment or followed in the period. Each member counts once."
          />
          <KpiCard
            label="New signups"
            value={t.new_signups.toLocaleString()}
            current={t.new_signups}
            previous={stats.previous.new_signups}
          />
          <KpiCard
            label="New posts"
            value={t.new_posts.toLocaleString()}
            current={t.new_posts}
            previous={stats.previous.new_posts}
          />
          <KpiCard
            label="Reactions"
            value={reactions.toLocaleString()}
            current={reactions}
            previous={previousReactions}
            hint={`Reactions to artworks (${t.post_reactions.toLocaleString()}, guests included) plus comment likes (${t.comment_likes.toLocaleString()}). Reactions taken back since are not counted.`}
          />
          <KpiCard
            label="Comments"
            value={t.comments.toLocaleString()}
            current={t.comments}
            previous={stats.previous.comments}
          />
        </div>
        <ChartGrid>
          <div>
            <h4 className="subheading">Active members per day</h4>
            <TrendChart
              data={activeMembersTrend}
              granularity="day"
              primaryName="Active members"
              primaryColor={CHART.pink}
              height={200}
            />
          </div>
          <div>
            <h4 className="subheading">Reactions and comments per day</h4>
            <TrendChart
              data={engagementTrend}
              granularity="day"
              primaryName="Reactions"
              primaryColor={CHART.purple}
              secondaryName="Comments"
              secondaryColor={CHART.amber}
              height={200}
            />
          </div>
        </ChartGrid>
      </ChartCard>

      {/* Traffic KPI row */}
      <KpiGrid>
        <KpiCard
          label={`Page views (${wd}d)`}
          value={(displayedStats.page_views ?? 0).toLocaleString()}
          current={displayedStats.page_views}
          previous={displayedStats.previous_page_views}
        />
        <KpiCard
          label={`Visitor-days (${wd}d)`}
          value={(displayedStats.unique_visitors ?? 0).toLocaleString()}
          current={displayedStats.unique_visitors}
          previous={displayedStats.previous_unique_visitors}
          hint="Sum of each day's unique visitors — a visitor active on N days counts N times."
        />
        <KpiCard label={`API calls (${wd}d)`} value={stats.total_api_calls_14d.toLocaleString()} />
        <KpiCard label={`Errors (${wd}d)`} value={stats.total_errors_14d.toLocaleString()} />
      </KpiGrid>

      {/* Traffic + growth charts */}
      <ChartGrid>
        <ChartCard title="Daily traffic" subtitle={`Last ${wd} days`}>
          <TrendChart
            data={dailyTraffic}
            granularity="day"
            primaryName="Page views"
            primaryColor={CHART.cyan}
            secondaryName="Unique visitors"
            secondaryColor={CHART.pink}
          />
        </ChartCard>
        <ChartCard title="Hourly traffic" subtitle="Last 24 hours, local time">
          <TrendChart
            data={hourlyTraffic}
            granularity="hour"
            primaryName="Page views"
            primaryColor={CHART.blue}
            secondaryName="Unique visitors"
            secondaryColor={CHART.amber}
            height={260}
          />
        </ChartCard>
        {pageItems.length > 0 && (
          <ChartCard title="Top pages" subtitle={`Page views, last ${wd} days`}>
            <BarList items={pageItems} />
          </ChartCard>
        )}
        {countryItems.length > 0 && (
          <ChartCard title="Top countries" subtitle={`Page views, last ${wd} days`}>
            <BarList items={countryItems} />
          </ChartCard>
        )}
        {referrerItems.length > 0 && (
          <ChartCard title="Top referrers" subtitle={`Page views, last ${wd} days`}>
            <BarList items={referrerItems} />
          </ChartCard>
        )}
        {Object.keys(displayedStats.views_by_device).length > 0 && (
          <ChartCard title="Devices" subtitle={`Share of page views, last ${wd} days`}>
            <DeviceGrid viewsByDevice={displayedStats.views_by_device} />
          </ChartCard>
        )}
        {errorItems.length > 0 && (
          <ChartCard title="Errors by type" subtitle={`Last ${wd} days · not affected by the visitor filter`}>
            <BarList items={errorItems} variant="error" />
          </ChartCard>
        )}
      </ChartGrid>

      {/* Player activity */}
      <ChartCard
        title="Player activity"
        subtitle="Impressions: artworks displayed on physical player devices — separate from website page views."
      >
        <div className="player-kpis">
          <KpiCard
            label={`Player impressions (${wd}d)`}
            value={(t.player_impressions ?? 0).toLocaleString()}
            current={t.player_impressions}
            previous={stats.previous.player_impressions}
          />
          <KpiCard
            label={`Active players (${wd}d)`}
            value={(t.active_players ?? 0).toLocaleString()}
            current={t.active_players}
            previous={stats.previous.active_players}
          />
        </div>
        {stats.total_player_artwork_views_14d > 0 ? (
          <>
            <TrendChart
              data={playerTrend}
              granularity="day"
              primaryName="Player impressions"
              primaryColor={CHART.cyan}
              height={200}
            />
            {playerItems.length > 0 && (
              <>
                <h4 className="subheading">
                  {showAllPlayers ? `All players (${playerItems.length})` : 'Top players'}
                </h4>
                <BarList
                  items={playerItems}
                  maxItems={showAllPlayers ? playerItems.length : TOP_PLAYERS_SHOWN}
                  variant="player"
                />
                {playerItems.length > TOP_PLAYERS_SHOWN && (
                  <button
                    className="refresh-link show-all"
                    onClick={() => setShowAllPlayers((v) => !v)}
                  >
                    {showAllPlayers
                      ? `Show top ${TOP_PLAYERS_SHOWN}`
                      : `Show all ${playerItems.length} players`}
                  </button>
                )}
              </>
            )}
          </>
        ) : (
          <p className="no-data">No player activity in the last {wd} days.</p>
        )}
      </ChartCard>

      {/* Online players */}
      <ChartCard title="Online &amp; active players">
        <OnlinePlayersGrid players={onlinePlayers} />
      </ChartCard>

      {/* Recently seen players */}
      <ChartCard
        title={`Recently seen players (${recentWindowDays}d)`}
        subtitle="Not connected right now, but seen in this window — most recent first."
      >
        <RecentPlayersList players={recentPlayers} />
      </ChartCard>

      {/* Footer */}
      <div className="metrics-footer">
        <span>Last updated: {new Date(stats.computed_at).toLocaleString()}</span>
        <button
          onClick={handleRefresh}
          disabled={isRefreshing}
          className="refresh-link"
          title="Cache is refreshed every 5 minutes, but click here to refresh it now"
        >
          {isRefreshing ? 'Refreshing...' : 'Refresh cache'}
        </button>
      </div>

      <style jsx>{`
        .site-metrics {
          display: flex;
          flex-direction: column;
          gap: 16px;
          padding: 16px 0;
        }

        .controls-row {
          display: flex;
          align-items: baseline;
          gap: 16px;
          flex-wrap: wrap;
        }

        .window-picker {
          display: flex;
          gap: 4px;
        }

        .window-btn {
          padding: 6px 12px;
          border-radius: 16px;
          background: var(--bg-tertiary, #1a1a24);
          color: var(--text-muted, #6a6a80);
          font-size: 0.85rem;
          cursor: pointer;
        }

        .window-btn.active {
          background: var(--accent-cyan, #00d4ff);
          color: var(--bg-primary, #0a0a0f);
        }

        .window-btn:disabled {
          cursor: progress;
        }

        .toggle-label {
          display: flex;
          align-items: center;
          gap: 8px;
          cursor: pointer;
          font-size: 0.9rem;
          color: var(--text-secondary, #a0a0b8);
          white-space: nowrap;
        }

        .toggle-label input[type='checkbox'] {
          cursor: pointer;
          width: 16px;
          height: 16px;
        }

        .controls-hint {
          font-size: 0.75rem;
          color: var(--text-muted, #6a6a80);
        }

        .player-kpis {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
          gap: 12px;
          margin-bottom: 16px;
        }

        .subheading {
          font-size: 0.85rem;
          font-weight: 600;
          color: var(--text-secondary, #a0a0b8);
          margin: 20px 0 10px;
        }

        .show-all {
          margin-top: 8px;
          padding-left: 0;
        }

        .no-data {
          color: var(--text-muted, #6a6a80);
          font-style: italic;
          margin: 0;
        }

        .metrics-footer {
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 0.75rem;
          color: var(--text-muted, #6a6a80);
          padding-top: 12px;
          border-top: 1px solid rgba(255, 255, 255, 0.05);
        }

        .refresh-link {
          background: none;
          border: none;
          color: var(--accent-cyan, #00d4ff);
          cursor: pointer;
          font-size: 0.75rem;
          padding: 4px 8px;
          border-radius: 4px;
          transition: all 0.2s ease;
        }

        .refresh-link:hover:not(:disabled) {
          background: rgba(0, 212, 255, 0.1);
          text-decoration: underline;
        }

        .refresh-link:disabled {
          color: var(--text-muted, #6a6a80);
          cursor: not-allowed;
        }
      `}</style>
    </div>
  );
}
