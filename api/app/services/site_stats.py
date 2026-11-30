"""
Sitewide statistics aggregation service.

Provides on-demand computation of sitewide statistics with Redis caching.
Aggregates data from raw site events (7 days) and daily rollups (8-14 days).
"""

from __future__ import annotations

import logging
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from typing import TYPE_CHECKING

from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from ..utils.view_tracking import visitor_key

if TYPE_CHECKING:
    pass

logger = logging.getLogger(__name__)

# Cache TTL in seconds (5 minutes)
STATS_CACHE_TTL = 300

# Upper bound on the players returned in ``views_by_player``.
MAX_PLAYERS_LISTED = 500


def player_display_label(player) -> str:
    """Label used to key ``views_by_player`` (the "Top players" ranking).

    Prefixes the owner's handle so identically-named players (many owners
    name theirs "p3a") stay distinguishable: ``"alice / p3a"``. Unowned
    players fall back to the bare name, or the first 8 chars of the key.
    """
    name = player.name or str(player.player_key)[:8]
    owner = getattr(player, "owner", None)
    if owner is not None and owner.handle:
        return f"{owner.handle} / {name}"
    return name


def normalize_page_path(path: str) -> str:
    """
    Normalize API routes to their canonical frontend equivalents for statistics.

    This groups semantically equivalent routes together (e.g., /post/... and /p/...).

    Args:
        path: Raw page path from request

    Returns:
        Normalized path string
    """
    if not path:
        return path

    # Strip /api prefix first if present (API gateway may add this)
    if path.startswith("/api/"):
        path = path[4:]  # Remove "/api" prefix

    # Normalize post routes
    if path.startswith("/post/recent"):
        return "/recent"
    elif path == "/post" or path.startswith("/post?"):
        return "/posts"
    elif path.startswith("/post/"):
        # Individual post view via legacy route - group all together
        return "/p/[post]"
    elif path.startswith("/p/"):
        # Individual post view via canonical route - group all together
        return "/p/[post]"

    # Normalize user profile routes
    elif path.startswith("/user/"):
        return "/u/[user]"
    elif path.startswith("/u/"):
        return "/u/[user]"

    # Normalize blog post routes
    elif path.startswith("/blog-post/b/"):
        return "/b/[blog]"
    elif path.startswith("/blog-post/"):
        return "/b/[blog]"
    elif path.startswith("/b/"):
        return "/b/[blog]"

    # Normalize auth routes
    elif path.startswith("/auth/"):
        return path  # Keep auth routes as-is for granular tracking

    return path


@dataclass
class DailyCount:
    """Daily count data."""

    date: str  # ISO format date string
    count: int


@dataclass
class HourlyCount:
    """Hourly count data."""

    hour: str  # ISO format datetime of hour start
    count: int


@dataclass
class SitewideStats:
    """Complete sitewide statistics.

    Includes both "all" (including unauthenticated) and "authenticated-only" statistics.
    This allows the frontend to toggle between the two without additional API calls.
    """

    # Summary metrics (14 days) - all
    total_page_views_14d: int
    unique_visitors_14d: int
    new_signups_14d: int
    new_posts_14d: int
    total_api_calls_14d: int
    total_errors_14d: int

    # Summary metrics (14 days) - authenticated only
    total_page_views_14d_authenticated: int
    unique_visitors_14d_authenticated: int

    # Trends (14 days) - all
    daily_views: list[DailyCount]
    daily_signups: list[DailyCount]
    daily_posts: list[DailyCount]

    # Trends (14 days) - authenticated only
    daily_views_authenticated: list[DailyCount]

    # Daily unique visitors (14 days)
    daily_unique_visitors: list[DailyCount]
    daily_unique_visitors_authenticated: list[DailyCount]

    # Granular data (last 24h from events) - all
    hourly_views: list[HourlyCount]

    # Granular data (last 24h from events) - authenticated only
    hourly_views_authenticated: list[HourlyCount]

    # Hourly unique visitors (24h)
    hourly_unique_visitors: list[HourlyCount]
    hourly_unique_visitors_authenticated: list[HourlyCount]

    # Breakdowns - all
    views_by_page: dict[str, int]
    views_by_country: dict[str, int]
    views_by_device: dict[str, int]
    top_referrers: dict[str, int]

    # Breakdowns - authenticated only
    views_by_page_authenticated: dict[str, int]
    views_by_country_authenticated: dict[str, int]
    views_by_device_authenticated: dict[str, int]
    top_referrers_authenticated: dict[str, int]

    # Error tracking
    errors_by_type: dict[str, int]

    # Player Activity (from artwork views, not page views)
    total_player_artwork_views_14d: int
    active_players_14d: int
    daily_player_views: list[DailyCount]
    views_by_player: dict[str, int]  # player_key -> view count

    computed_at: str  # ISO format datetime

    def to_dict(self) -> dict:
        """Convert to dictionary for JSON serialization."""
        return {
            "total_page_views_14d": self.total_page_views_14d,
            "unique_visitors_14d": self.unique_visitors_14d,
            "new_signups_14d": self.new_signups_14d,
            "new_posts_14d": self.new_posts_14d,
            "total_api_calls_14d": self.total_api_calls_14d,
            "total_errors_14d": self.total_errors_14d,
            "total_page_views_14d_authenticated": self.total_page_views_14d_authenticated,
            "unique_visitors_14d_authenticated": self.unique_visitors_14d_authenticated,
            "daily_views": [
                {"date": d.date, "count": d.count} for d in self.daily_views
            ],
            "daily_signups": [
                {"date": d.date, "count": d.count} for d in self.daily_signups
            ],
            "daily_posts": [
                {"date": d.date, "count": d.count} for d in self.daily_posts
            ],
            "daily_views_authenticated": [
                {"date": d.date, "count": d.count}
                for d in self.daily_views_authenticated
            ],
            "daily_unique_visitors": [
                {"date": d.date, "count": d.count} for d in self.daily_unique_visitors
            ],
            "daily_unique_visitors_authenticated": [
                {"date": d.date, "count": d.count}
                for d in self.daily_unique_visitors_authenticated
            ],
            "hourly_views": [
                {"hour": h.hour, "count": h.count} for h in self.hourly_views
            ],
            "hourly_views_authenticated": [
                {"hour": h.hour, "count": h.count}
                for h in self.hourly_views_authenticated
            ],
            "hourly_unique_visitors": [
                {"hour": h.hour, "count": h.count} for h in self.hourly_unique_visitors
            ],
            "hourly_unique_visitors_authenticated": [
                {"hour": h.hour, "count": h.count}
                for h in self.hourly_unique_visitors_authenticated
            ],
            "views_by_page": self.views_by_page,
            "views_by_country": self.views_by_country,
            "views_by_device": self.views_by_device,
            "top_referrers": self.top_referrers,
            "views_by_page_authenticated": self.views_by_page_authenticated,
            "views_by_country_authenticated": self.views_by_country_authenticated,
            "views_by_device_authenticated": self.views_by_device_authenticated,
            "top_referrers_authenticated": self.top_referrers_authenticated,
            "errors_by_type": self.errors_by_type,
            "total_player_artwork_views_14d": self.total_player_artwork_views_14d,
            "active_players_14d": self.active_players_14d,
            "daily_player_views": [
                {"date": d.date, "count": d.count} for d in self.daily_player_views
            ],
            "views_by_player": self.views_by_player,
            "computed_at": self.computed_at,
        }


class SiteStatsService:
    """
    Service for computing and caching sitewide statistics.

    Statistics are computed on-demand and cached in Redis for 5 minutes.
    """

    def __init__(self, db: Session):
        self.db = db

    def get_sitewide_stats(self) -> SitewideStats | None:
        """
        Get sitewide statistics.

        Checks Redis cache first, then computes if cache miss.

        Returns:
            SitewideStats object
        """
        from ..cache import cache_get, cache_set
        from .. import models

        # Check Redis cache
        cache_key = "sitewide_stats"
        cached_data = cache_get(cache_key)
        if cached_data:
            logger.debug("Sitewide stats cache hit")
            return self._dict_to_stats(cached_data)

        # Compute fresh stats
        logger.debug("Sitewide stats cache miss, computing...")
        stats = self._compute_stats()

        # Cache the result
        cache_set(cache_key, stats.to_dict(), ttl=STATS_CACHE_TTL)

        return stats

    def invalidate_cache(self) -> None:
        """Invalidate the sitewide stats cache."""
        from ..cache import cache_delete

        cache_key = "sitewide_stats"
        cache_delete(cache_key)

    def _compute_stats(self) -> SitewideStats:
        """
        Compute sitewide statistics from the database.

        Aggregates data from:
        - site_events table (raw events from day after last rollup)
        - site_stats_daily table (rolled-up daily aggregates)
        """
        from .. import models

        now = datetime.now(timezone.utc)
        twenty_four_hours_ago = now - timedelta(hours=24)

        fourteen_days_ago_date = (now - timedelta(days=14)).date()

        # Find where daily aggregates end so we can query raw events from that
        # point. The boundary is the site-events watermark maintained by
        # rollup_site_events — max(SiteStatsDaily.date) no longer works because
        # rollup_view_events also writes rows (player fields) up to yesterday,
        # which would make this reader skip a week of un-rolled site events.
        from .view_metrics import SITE_EVENTS_WATERMARK, get_watermark

        latest_rollup_date = get_watermark(self.db, SITE_EVENTS_WATERMARK)
        if latest_rollup_date is None:
            # Transition fallback (first deploy, before rollup_site_events has
            # run once): the latest daily row that actually carries site-event
            # data.
            latest_rollup_date = (
                self.db.query(func.max(models.SiteStatsDaily.date))
                .filter(
                    models.SiteStatsDaily.date >= fourteen_days_ago_date,
                    (models.SiteStatsDaily.total_page_views > 0)
                    | (models.SiteStatsDaily.total_api_calls > 0)
                    | (models.SiteStatsDaily.new_signups > 0)
                    | (models.SiteStatsDaily.new_posts > 0)
                    | (models.SiteStatsDaily.total_errors > 0),
                )
                .scalar()
            )

        if latest_rollup_date is not None:
            # Query raw events starting the day after the last rollup
            events_start_date = latest_rollup_date + timedelta(days=1)
        else:
            # No rollup data in range — use all raw events within 14 days
            events_start_date = fourteen_days_ago_date

        events_start = datetime.combine(
            events_start_date, time.min, tzinfo=timezone.utc
        )

        # ===== GET RAW EVENTS (from day after last rollup to now) =====

        recent_events = (
            self.db.query(models.SiteEvent)
            .filter(models.SiteEvent.created_at >= events_start)
            .all()
        )

        # ===== GET DAILY AGGREGATES (rolled-up days within 14-day window) =====

        daily_stats = (
            self.db.query(models.SiteStatsDaily)
            .filter(
                models.SiteStatsDaily.date >= fourteen_days_ago_date,
                models.SiteStatsDaily.date < events_start_date,
            )
            .all()
        )

        # ===== SEPARATE AUTHENTICATED AND UNAUTHENTICATED EVENTS =====

        authenticated_events = [e for e in recent_events if e.user_id is not None]

        # ===== AGGREGATE SUMMARY METRICS (14 days) - ALL =====

        # From recent events
        page_views_from_events = sum(
            1 for e in recent_events if e.event_type == "page_view"
        )
        signups_from_events = sum(1 for e in recent_events if e.event_type == "signup")
        posts_from_events = sum(1 for e in recent_events if e.event_type == "upload")
        api_calls_from_events = sum(
            1 for e in recent_events if e.event_type == "api_call"
        )
        errors_from_events = sum(1 for e in recent_events if e.event_type == "error")

        unique_visitors_from_events = len(
            set(
                visitor_key(e.user_id, e.visitor_ip_hash)
                for e in recent_events
                if e.event_type == "page_view"
            )
        )

        # From daily aggregates
        total_page_views_14d = page_views_from_events + sum(
            ds.total_page_views for ds in daily_stats
        )
        unique_visitors_14d = unique_visitors_from_events + sum(
            ds.unique_visitors for ds in daily_stats
        )
        new_signups_14d = signups_from_events + sum(
            ds.new_signups for ds in daily_stats
        )
        new_posts_14d = posts_from_events + sum(ds.new_posts for ds in daily_stats)
        total_api_calls_14d = api_calls_from_events + sum(
            ds.total_api_calls for ds in daily_stats
        )
        total_errors_14d = errors_from_events + sum(
            ds.total_errors for ds in daily_stats
        )

        # ===== AGGREGATE SUMMARY METRICS (14 days) - AUTHENTICATED ONLY =====

        # From authenticated events (last 7 days)
        page_views_from_authenticated_events = sum(
            1 for e in authenticated_events if e.event_type == "page_view"
        )
        unique_visitors_from_authenticated_events = len(
            set(
                visitor_key(e.user_id, e.visitor_ip_hash)
                for e in authenticated_events
                if e.event_type == "page_view"
            )
        )

        # From daily aggregates (days 8-14) - use new authenticated columns
        total_page_views_14d_authenticated = page_views_from_authenticated_events + sum(
            ds.authenticated_page_views or 0 for ds in daily_stats
        )
        unique_visitors_14d_authenticated = (
            unique_visitors_from_authenticated_events
            + sum(ds.authenticated_unique_visitors or 0 for ds in daily_stats)
        )

        # ===== DAILY TRENDS (14 days) =====

        # Initialize all 14 days with zeros
        daily_views: list[DailyCount] = []
        daily_signups: list[DailyCount] = []
        daily_posts: list[DailyCount] = []

        for i in range(14):
            day = (now - timedelta(days=i)).date()
            day_str = day.isoformat()
            daily_views.append(DailyCount(date=day_str, count=0))
            daily_signups.append(DailyCount(date=day_str, count=0))
            daily_posts.append(DailyCount(date=day_str, count=0))

        # Create lookup dicts
        daily_views_lookup = {d.date: d for d in daily_views}
        daily_signups_lookup = {d.date: d for d in daily_signups}
        daily_posts_lookup = {d.date: d for d in daily_posts}

        # Fill in data from recent events (last 7 days)
        for event in recent_events:
            day_str = event.created_at.date().isoformat()
            if day_str in daily_views_lookup:
                if event.event_type == "page_view":
                    daily_views_lookup[day_str].count += 1
                elif event.event_type == "signup":
                    daily_signups_lookup[day_str].count += 1
                elif event.event_type == "upload":
                    daily_posts_lookup[day_str].count += 1

        # Fill in data from daily aggregates (older than 7 days)
        for ds in daily_stats:
            day_str = ds.date.isoformat()
            if day_str in daily_views_lookup:
                daily_views_lookup[day_str].count = ds.total_page_views
                daily_signups_lookup[day_str].count = ds.new_signups
                daily_posts_lookup[day_str].count = ds.new_posts

        # Sort by date ascending (oldest first)
        daily_views.sort(key=lambda x: x.date)
        daily_signups.sort(key=lambda x: x.date)
        daily_posts.sort(key=lambda x: x.date)

        # ===== DAILY TRENDS (14 days) - AUTHENTICATED ONLY =====

        # Initialize all 14 days with zeros
        daily_views_authenticated: list[DailyCount] = []

        for i in range(14):
            day = (now - timedelta(days=i)).date()
            day_str = day.isoformat()
            daily_views_authenticated.append(DailyCount(date=day_str, count=0))

        # Create lookup dict
        daily_views_authenticated_lookup = {
            d.date: d for d in daily_views_authenticated
        }

        # Fill in data from authenticated events (last 7 days)
        for event in authenticated_events:
            day_str = event.created_at.date().isoformat()
            if day_str in daily_views_authenticated_lookup:
                if event.event_type == "page_view":
                    daily_views_authenticated_lookup[day_str].count += 1

        # Fill in data from daily aggregates (days 8-14) - use new authenticated columns
        for ds in daily_stats:
            day_str = ds.date.isoformat()
            if day_str in daily_views_authenticated_lookup:
                daily_views_authenticated_lookup[day_str].count = (
                    ds.authenticated_page_views or 0
                )

        # Sort by date ascending (oldest first)
        daily_views_authenticated.sort(key=lambda x: x.date)

        # ===== DAILY UNIQUE VISITORS (14 days) - ALL =====

        # From recent events: group visitor identity by day
        daily_uv_sets: dict[str, set] = defaultdict(set)
        for event in recent_events:
            if event.event_type == "page_view":
                day_str = event.created_at.date().isoformat()
                daily_uv_sets[day_str].add(
                    visitor_key(event.user_id, event.visitor_ip_hash)
                )

        # Build daily stats lookup for days 8-14
        daily_stats_by_date = {ds.date.isoformat(): ds for ds in daily_stats}

        daily_unique_visitors: list[DailyCount] = []
        for i in range(14):
            day = (now - timedelta(days=i)).date()
            day_str = day.isoformat()
            if day_str in daily_uv_sets:
                count = len(daily_uv_sets[day_str])
            elif day_str in daily_stats_by_date:
                count = daily_stats_by_date[day_str].unique_visitors or 0
            else:
                count = 0
            daily_unique_visitors.append(DailyCount(date=day_str, count=count))

        daily_unique_visitors.sort(key=lambda x: x.date)

        # ===== DAILY UNIQUE VISITORS (14 days) - AUTHENTICATED ONLY =====

        daily_uv_auth_sets: dict[str, set] = defaultdict(set)
        for event in authenticated_events:
            if event.event_type == "page_view":
                day_str = event.created_at.date().isoformat()
                daily_uv_auth_sets[day_str].add(
                    visitor_key(event.user_id, event.visitor_ip_hash)
                )

        daily_unique_visitors_authenticated: list[DailyCount] = []
        for i in range(14):
            day = (now - timedelta(days=i)).date()
            day_str = day.isoformat()
            if day_str in daily_uv_auth_sets:
                count = len(daily_uv_auth_sets[day_str])
            elif day_str in daily_stats_by_date:
                count = daily_stats_by_date[day_str].authenticated_unique_visitors or 0
            else:
                count = 0
            daily_unique_visitors_authenticated.append(
                DailyCount(date=day_str, count=count)
            )

        daily_unique_visitors_authenticated.sort(key=lambda x: x.date)

        # ===== HOURLY BREAKDOWN (last 24h from events) - ALL =====

        hourly_views: list[HourlyCount] = []

        # Get events from last 24 hours
        recent_24h_events = [
            e
            for e in recent_events
            if e.created_at >= twenty_four_hours_ago and e.event_type == "page_view"
        ]

        # Group by hour
        views_by_hour: dict[str, int] = {}
        for event in recent_24h_events:
            # Round down to hour
            hour_start = event.created_at.replace(minute=0, second=0, microsecond=0)
            hour_str = hour_start.isoformat()
            views_by_hour[hour_str] = views_by_hour.get(hour_str, 0) + 1

        # Initialize all 24 hours with zeros
        for i in range(24):
            hour_start = (now - timedelta(hours=i)).replace(
                minute=0, second=0, microsecond=0
            )
            hour_str = hour_start.isoformat()
            hourly_views.append(
                HourlyCount(hour=hour_str, count=views_by_hour.get(hour_str, 0))
            )

        # Sort by hour ascending (oldest first)
        hourly_views.sort(key=lambda x: x.hour)

        # ===== HOURLY BREAKDOWN (last 24h from events) - AUTHENTICATED ONLY =====

        hourly_views_authenticated: list[HourlyCount] = []

        # Get authenticated events from last 24 hours
        recent_24h_authenticated_events = [
            e
            for e in authenticated_events
            if e.created_at >= twenty_four_hours_ago and e.event_type == "page_view"
        ]

        # Group by hour
        views_by_hour_authenticated: dict[str, int] = {}
        for event in recent_24h_authenticated_events:
            # Round down to hour
            hour_start = event.created_at.replace(minute=0, second=0, microsecond=0)
            hour_str = hour_start.isoformat()
            views_by_hour_authenticated[hour_str] = (
                views_by_hour_authenticated.get(hour_str, 0) + 1
            )

        # Initialize all 24 hours with zeros
        for i in range(24):
            hour_start = (now - timedelta(hours=i)).replace(
                minute=0, second=0, microsecond=0
            )
            hour_str = hour_start.isoformat()
            hourly_views_authenticated.append(
                HourlyCount(
                    hour=hour_str, count=views_by_hour_authenticated.get(hour_str, 0)
                )
            )

        # Sort by hour ascending (oldest first)
        hourly_views_authenticated.sort(key=lambda x: x.hour)

        # ===== HOURLY UNIQUE VISITORS (last 24h) - ALL =====

        hourly_uv_sets: dict[str, set] = defaultdict(set)
        for event in recent_24h_events:
            hour_start = event.created_at.replace(minute=0, second=0, microsecond=0)
            hour_str = hour_start.isoformat()
            hourly_uv_sets[hour_str].add(
                visitor_key(event.user_id, event.visitor_ip_hash)
            )

        hourly_unique_visitors: list[HourlyCount] = []
        for i in range(24):
            hour_start = (now - timedelta(hours=i)).replace(
                minute=0, second=0, microsecond=0
            )
            hour_str = hour_start.isoformat()
            hourly_unique_visitors.append(
                HourlyCount(
                    hour=hour_str, count=len(hourly_uv_sets.get(hour_str, set()))
                )
            )

        hourly_unique_visitors.sort(key=lambda x: x.hour)

        # ===== HOURLY UNIQUE VISITORS (last 24h) - AUTHENTICATED ONLY =====

        hourly_uv_auth_sets: dict[str, set] = defaultdict(set)
        for event in recent_24h_authenticated_events:
            hour_start = event.created_at.replace(minute=0, second=0, microsecond=0)
            hour_str = hour_start.isoformat()
            hourly_uv_auth_sets[hour_str].add(
                visitor_key(event.user_id, event.visitor_ip_hash)
            )

        hourly_unique_visitors_authenticated: list[HourlyCount] = []
        for i in range(24):
            hour_start = (now - timedelta(hours=i)).replace(
                minute=0, second=0, microsecond=0
            )
            hour_str = hour_start.isoformat()
            hourly_unique_visitors_authenticated.append(
                HourlyCount(
                    hour=hour_str,
                    count=len(hourly_uv_auth_sets.get(hour_str, set())),
                )
            )

        hourly_unique_visitors_authenticated.sort(key=lambda x: x.hour)

        # ===== BREAKDOWNS - ALL =====

        # Views by page (from recent events + daily aggregates)
        views_by_page: dict[str, int] = {}
        for event in recent_events:
            if event.event_type == "page_view" and event.page_path:
                normalized_path = normalize_page_path(event.page_path)
                views_by_page[normalized_path] = (
                    views_by_page.get(normalized_path, 0) + 1
                )
        for ds in daily_stats:
            for page, count in (ds.views_by_page or {}).items():
                normalized_path = normalize_page_path(page)
                views_by_page[normalized_path] = (
                    views_by_page.get(normalized_path, 0) + count
                )

        # Sort and keep top 20
        views_by_page = dict(sorted(views_by_page.items(), key=lambda x: -x[1])[:20])

        # Views by country (from recent events + daily aggregates)
        views_by_country: dict[str, int] = {}
        for event in recent_events:
            if event.event_type == "page_view" and event.country_code:
                views_by_country[event.country_code] = (
                    views_by_country.get(event.country_code, 0) + 1
                )
        for ds in daily_stats:
            for country, count in (ds.views_by_country or {}).items():
                views_by_country[country] = views_by_country.get(country, 0) + count

        # Sort and keep top 10
        views_by_country = dict(
            sorted(views_by_country.items(), key=lambda x: -x[1])[:10]
        )

        # Views by device (from recent events + daily aggregates)
        views_by_device: dict[str, int] = {}
        for event in recent_events:
            if event.event_type == "page_view":
                views_by_device[event.device_type] = (
                    views_by_device.get(event.device_type, 0) + 1
                )
        for ds in daily_stats:
            for device, count in (ds.views_by_device or {}).items():
                views_by_device[device] = views_by_device.get(device, 0) + count

        # Top referrers (from recent events + daily aggregates)
        top_referrers: dict[str, int] = {}
        for event in recent_events:
            if event.event_type == "page_view" and event.referrer_domain:
                top_referrers[event.referrer_domain] = (
                    top_referrers.get(event.referrer_domain, 0) + 1
                )
        for ds in daily_stats:
            for referrer, count in (ds.top_referrers or {}).items():
                top_referrers[referrer] = top_referrers.get(referrer, 0) + count

        # Sort and keep top 10
        top_referrers = dict(sorted(top_referrers.items(), key=lambda x: -x[1])[:10])

        # Errors by type (from recent events + daily aggregates)
        errors_by_type: dict[str, int] = {}
        for event in recent_events:
            if (
                event.event_type == "error"
                and event.event_data
                and "error_type" in event.event_data
            ):
                error_type = str(event.event_data["error_type"])
                errors_by_type[error_type] = errors_by_type.get(error_type, 0) + 1
        for ds in daily_stats:
            for error_type, count in (ds.errors_by_type or {}).items():
                errors_by_type[error_type] = errors_by_type.get(error_type, 0) + count

        # ===== BREAKDOWNS - AUTHENTICATED ONLY =====

        # Views by page (from authenticated events + daily aggregates)
        views_by_page_authenticated: dict[str, int] = {}
        for event in authenticated_events:
            if event.event_type == "page_view" and event.page_path:
                normalized_path = normalize_page_path(event.page_path)
                views_by_page_authenticated[normalized_path] = (
                    views_by_page_authenticated.get(normalized_path, 0) + 1
                )
        for ds in daily_stats:
            for page, count in (ds.authenticated_views_by_page or {}).items():
                normalized_path = normalize_page_path(page)
                views_by_page_authenticated[normalized_path] = (
                    views_by_page_authenticated.get(normalized_path, 0) + count
                )

        # Sort and keep top 20
        views_by_page_authenticated = dict(
            sorted(views_by_page_authenticated.items(), key=lambda x: -x[1])[:20]
        )

        # Views by country (from authenticated events + daily aggregates)
        views_by_country_authenticated: dict[str, int] = {}
        for event in authenticated_events:
            if event.event_type == "page_view" and event.country_code:
                views_by_country_authenticated[event.country_code] = (
                    views_by_country_authenticated.get(event.country_code, 0) + 1
                )
        for ds in daily_stats:
            for country, count in (ds.authenticated_views_by_country or {}).items():
                views_by_country_authenticated[country] = (
                    views_by_country_authenticated.get(country, 0) + count
                )

        # Sort and keep top 10
        views_by_country_authenticated = dict(
            sorted(views_by_country_authenticated.items(), key=lambda x: -x[1])[:10]
        )

        # Views by device (from authenticated events + daily aggregates)
        views_by_device_authenticated: dict[str, int] = {}
        for event in authenticated_events:
            if event.event_type == "page_view":
                views_by_device_authenticated[event.device_type] = (
                    views_by_device_authenticated.get(event.device_type, 0) + 1
                )
        for ds in daily_stats:
            for device, count in (ds.authenticated_views_by_device or {}).items():
                views_by_device_authenticated[device] = (
                    views_by_device_authenticated.get(device, 0) + count
                )

        # Top referrers (from authenticated events + daily aggregates)
        top_referrers_authenticated: dict[str, int] = {}
        for event in authenticated_events:
            if event.event_type == "page_view" and event.referrer_domain:
                top_referrers_authenticated[event.referrer_domain] = (
                    top_referrers_authenticated.get(event.referrer_domain, 0) + 1
                )
        for ds in daily_stats:
            for referrer, count in (ds.authenticated_top_referrers or {}).items():
                top_referrers_authenticated[referrer] = (
                    top_referrers_authenticated.get(referrer, 0) + count
                )

        # Sort and keep top 10
        top_referrers_authenticated = dict(
            sorted(top_referrers_authenticated.items(), key=lambda x: -x[1])[:10]
        )

        # ===== PLAYER ACTIVITY (from view_events table + daily aggregates) =====
        # The player slice of site_stats_daily is written by rollup_view_events
        # (docs/artwork-views/ D10), so its boundary is the VIEW-events
        # watermark — daily rows for dates <= it, raw player events after it.
        from .view_metrics import get_view_watermark

        view_watermark = get_view_watermark(self.db)

        player_daily_stats: list = []
        if view_watermark is not None:
            player_daily_stats = (
                self.db.query(models.SiteStatsDaily)
                .filter(
                    models.SiteStatsDaily.date >= fourteen_days_ago_date,
                    models.SiteStatsDaily.date <= view_watermark,
                )
                .all()
            )

        player_raw_start_date = fourteen_days_ago_date
        if (
            view_watermark is not None
            and view_watermark + timedelta(days=1) > player_raw_start_date
        ):
            player_raw_start_date = view_watermark + timedelta(days=1)
        player_view_events = (
            self.db.query(models.ViewEvent)
            .filter(
                models.ViewEvent.device_type == "player",
                models.ViewEvent.created_at
                >= datetime.combine(
                    player_raw_start_date, time.min, tzinfo=timezone.utc
                ),
            )
            .all()
        )

        # Total player artwork views (14 days) - combine recent events + daily aggregates
        total_player_artwork_views_14d = len(player_view_events) + sum(
            ds.total_player_views or 0 for ds in player_daily_stats
        )

        # Daily player views trend (last 14 days)
        daily_player_views: list[DailyCount] = []
        player_views_by_day: dict[str, int] = {}

        # From raw (post-watermark) view events
        for v in player_view_events:
            day_str = v.created_at.astimezone(timezone.utc).date().isoformat()
            player_views_by_day[day_str] = player_views_by_day.get(day_str, 0) + 1

        # From daily aggregates (rolled days)
        for ds in player_daily_stats:
            day_str = ds.date.isoformat()
            player_views_by_day[day_str] = ds.total_player_views or 0

        # Fill in all 14 days
        for i in range(14):
            day = (now - timedelta(days=13 - i)).date()
            day_str = day.isoformat()
            daily_player_views.append(
                DailyCount(date=day_str, count=player_views_by_day.get(day_str, 0))
            )

        # Views by player (get player names for display)
        # From recent view events
        views_by_player_id: dict[str, int] = {}
        for v in player_view_events:
            if v.player_id:
                player_id_str = str(v.player_id)
                views_by_player_id[player_id_str] = (
                    views_by_player_id.get(player_id_str, 0) + 1
                )

        # Fetch player names for display
        views_by_player: dict[str, int] = {}
        if views_by_player_id:
            from uuid import UUID

            player_ids = [UUID(pid) for pid in views_by_player_id.keys()]
            players = (
                self.db.query(models.Player)
                .options(joinedload(models.Player.owner))
                .filter(models.Player.id.in_(player_ids))
                .all()
            )
            player_names = {str(p.id): player_display_label(p) for p in players}

            for player_id_str, count in views_by_player_id.items():
                player_name = player_names.get(player_id_str, player_id_str[:8])
                views_by_player[player_name] = (
                    views_by_player.get(player_name, 0) + count
                )

        # Add views from daily aggregates (already keyed by player name)
        for ds in player_daily_stats:
            for player_name, count in (ds.views_by_player or {}).items():
                views_by_player[player_name] = (
                    views_by_player.get(player_name, 0) + count
                )

        # Active players: distinct players across the whole window. The daily
        # rows only keep a per-day count (summing those counts a player once
        # per day it was active), so count the distinct labels instead — every
        # player of a rolled day is a key of that day's views_by_player. A
        # player renamed inside the window is counted under both labels.
        active_players_14d = len(views_by_player)

        # Sort by impression count. Every active player is returned (the
        # dashboard shows the top 10 and expands to the rest), so a low-volume
        # player is still findable; the cap only bounds the payload.
        views_by_player = dict(
            sorted(views_by_player.items(), key=lambda x: -x[1])[:MAX_PLAYERS_LISTED]
        )

        # ===== BUILD RESULT =====

        return SitewideStats(
            total_page_views_14d=total_page_views_14d,
            unique_visitors_14d=unique_visitors_14d,
            new_signups_14d=new_signups_14d,
            new_posts_14d=new_posts_14d,
            total_api_calls_14d=total_api_calls_14d,
            total_errors_14d=total_errors_14d,
            total_page_views_14d_authenticated=total_page_views_14d_authenticated,
            unique_visitors_14d_authenticated=unique_visitors_14d_authenticated,
            daily_views=daily_views,
            daily_signups=daily_signups,
            daily_posts=daily_posts,
            daily_views_authenticated=daily_views_authenticated,
            daily_unique_visitors=daily_unique_visitors,
            daily_unique_visitors_authenticated=daily_unique_visitors_authenticated,
            hourly_views=hourly_views,
            hourly_views_authenticated=hourly_views_authenticated,
            hourly_unique_visitors=hourly_unique_visitors,
            hourly_unique_visitors_authenticated=hourly_unique_visitors_authenticated,
            views_by_page=views_by_page,
            views_by_country=views_by_country,
            views_by_device=views_by_device,
            top_referrers=top_referrers,
            views_by_page_authenticated=views_by_page_authenticated,
            views_by_country_authenticated=views_by_country_authenticated,
            views_by_device_authenticated=views_by_device_authenticated,
            top_referrers_authenticated=top_referrers_authenticated,
            errors_by_type=errors_by_type,
            total_player_artwork_views_14d=total_player_artwork_views_14d,
            active_players_14d=active_players_14d,
            daily_player_views=daily_player_views,
            views_by_player=views_by_player,
            computed_at=now.isoformat(),
        )

    def _dict_to_stats(self, data: dict) -> SitewideStats:
        """Convert dictionary back to SitewideStats object."""
        return SitewideStats(
            total_page_views_14d=data["total_page_views_14d"],
            unique_visitors_14d=data["unique_visitors_14d"],
            new_signups_14d=data["new_signups_14d"],
            new_posts_14d=data["new_posts_14d"],
            total_api_calls_14d=data["total_api_calls_14d"],
            total_errors_14d=data["total_errors_14d"],
            total_page_views_14d_authenticated=data.get(
                "total_page_views_14d_authenticated", 0
            ),
            unique_visitors_14d_authenticated=data.get(
                "unique_visitors_14d_authenticated", 0
            ),
            daily_views=[DailyCount(**d) for d in data["daily_views"]],
            daily_signups=[DailyCount(**d) for d in data["daily_signups"]],
            daily_posts=[DailyCount(**d) for d in data["daily_posts"]],
            daily_views_authenticated=[
                DailyCount(**d) for d in data.get("daily_views_authenticated", [])
            ],
            daily_unique_visitors=[
                DailyCount(**d) for d in data.get("daily_unique_visitors", [])
            ],
            daily_unique_visitors_authenticated=[
                DailyCount(**d)
                for d in data.get("daily_unique_visitors_authenticated", [])
            ],
            hourly_views=[HourlyCount(**h) for h in data["hourly_views"]],
            hourly_views_authenticated=[
                HourlyCount(**h) for h in data.get("hourly_views_authenticated", [])
            ],
            hourly_unique_visitors=[
                HourlyCount(**h) for h in data.get("hourly_unique_visitors", [])
            ],
            hourly_unique_visitors_authenticated=[
                HourlyCount(**h)
                for h in data.get("hourly_unique_visitors_authenticated", [])
            ],
            views_by_page=data["views_by_page"],
            views_by_country=data["views_by_country"],
            views_by_device=data["views_by_device"],
            top_referrers=data["top_referrers"],
            views_by_page_authenticated=data.get("views_by_page_authenticated", {}),
            views_by_country_authenticated=data.get(
                "views_by_country_authenticated", {}
            ),
            views_by_device_authenticated=data.get("views_by_device_authenticated", {}),
            top_referrers_authenticated=data.get("top_referrers_authenticated", {}),
            errors_by_type=data["errors_by_type"],
            total_player_artwork_views_14d=data.get(
                "total_player_artwork_views_14d", 0
            ),
            active_players_14d=data.get("active_players_14d", 0),
            daily_player_views=[
                DailyCount(**d) for d in data.get("daily_player_views", [])
            ],
            views_by_player=data.get("views_by_player", {}),
            computed_at=data["computed_at"],
        )


def get_sitewide_stats(db: Session) -> SitewideStats:
    """
    Convenience function to get sitewide statistics.

    Args:
        db: Database session

    Returns:
        SitewideStats object
    """
    service = SiteStatsService(db)
    return service.get_sitewide_stats()
