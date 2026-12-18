"""Search and feed endpoints."""

from __future__ import annotations

import logging
import random
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse
from sqlalchemy import func, or_
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session

from .. import models, schemas
from ..auth import get_current_user, get_current_user_optional
from ..cache import cache_get, cache_set
from ..constants import MONITORED_HASHTAGS
from ..deps import get_db
from ..pagination import (
    apply_cursor_filter,
    create_page_response,
    encode_cursor,
    decode_cursor,
)
from ..services.front_page import get_front_page
from ..services.post_stats import annotate_posts_with_counts, get_user_liked_post_ids
from ..utils.hashtags import normalize_hashtag_lookup
from ..utils.monitored_hashtags import (
    apply_monitored_hashtag_filter,
    filter_posts_by_monitored_hashtags,
)

logger = logging.getLogger(__name__)

# Cache configuration constants
HASHTAG_LIST_CACHE_TTL = 600  # 10 minutes - hashtag counts change slowly
HASHTAG_POSTS_CACHE_TTL = 300  # 5 minutes - post lists update more frequently
HASHTAG_STATS_CACHE_TTL = 600  # 10 minutes - aggregated stats change slowly
PROMOTED_FEED_CACHE_TTL = 300  # 5 minutes
TOP_HASHTAGS_CACHE_TTL = 7200  # 2 hours - trending hashtags for header

router = APIRouter(prefix="", tags=["Search", "Feed", "Hashtags"])


@router.get("/search", response_model=schemas.SearchResults, tags=["Search"])
def search_all(
    q: str | None = None,
    types: list[str] = Query(["users", "posts"]),
    badge: str | None = None,
    cursor: str | None = None,
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.SearchResults:
    """
    Multi-type search using PostgreSQL trigram similarity.

    Supports searching users, posts, and hashtags with relevance ranking.
    Uses cursor-based pagination for efficient results.
    """
    if not q or not q.strip():
        return schemas.SearchResults(items=[], next_cursor=None)

    q_normalized = q.strip().lower()
    results: list[schemas.SearchResultUser | schemas.SearchResultPost] = []

    # Search users with trigram similarity (search by handle only)
    # Note: Moderator-only views are in the Moderator Dashboard, not here
    if "users" in types:
        user_query = db.query(
            models.User,
            func.similarity(models.User.handle, q_normalized).label("similarity"),
        ).filter(
            func.similarity(models.User.handle, q_normalized) > 0.1,
        )

        # Apply visibility filters (same for all users)
        user_query = user_query.filter(
            models.User.hidden_by_user == False,
            models.User.hidden_by_mod == False,
            models.User.non_conformant == False,
            models.User.deactivated == False,
            # Banned users 404 on their profile; they must not be discoverable
            # via search either (banned_until is non-NULL when banned, including
            # the permanent-ban sentinel).
            models.User.banned_until.is_(None),
            models.User.email_verified == True,
            ~models.User.roles.cast(JSONB).contains(
                ["owner"]
            ),  # Always hide owner from search
        )

        # Hide users the viewer has blocked (docs/ugc-safety/ D10)
        from ..utils.blocks import apply_block_filter

        user_query = apply_block_filter(user_query, models.User.id, current_user.id)

        # Apply cursor pagination (using similarity as sort field)
        if cursor:
            cursor_data = decode_cursor(cursor)
            if cursor_data:
                last_id, last_similarity = cursor_data
                user_query = user_query.filter(
                    func.similarity(models.User.handle, q_normalized)
                    < float(last_similarity)
                    if last_similarity
                    else True
                )

        # Order by similarity descending, then by ID
        users_with_similarity = (
            user_query.order_by(
                func.similarity(models.User.handle, q_normalized).desc(),
                models.User.id.desc(),
            )
            .limit((limit // len(types)) + 1)
            .all()
        )

        for user_obj, similarity_score in users_with_similarity[: limit // len(types)]:
            results.append(
                schemas.SearchResultUser(
                    user=schemas.UserPublic.model_validate(user_obj)
                )
            )

    # Search posts with trigram similarity
    if "posts" in types:
        # Mention markup (`<@SQID>`) is not prose: match the description with
        # it stripped (docs/mentions/ S12)
        from ..utils.mentions import MENTION_SQL_PATTERN

        searchable_description = func.regexp_replace(
            models.Post.description, MENTION_SQL_PATTERN, " ", "g"
        )
        post_query = db.query(
            models.Post,
            func.greatest(
                func.similarity(models.Post.title, q_normalized),
                func.coalesce(
                    func.similarity(searchable_description, q_normalized), 0.0
                ),
            ).label("similarity"),
        ).filter(
            or_(
                func.similarity(models.Post.title, q_normalized) > 0.1,
                func.similarity(searchable_description, q_normalized) > 0.1,
            )
        )

        # Apply visibility filters (same for all users)
        post_query = post_query.filter(
            models.Post.visible == True,
            models.Post.hidden_by_mod == False,
            models.Post.hidden_by_user == False,
            models.Post.non_conformant == False,
            models.Post.public_visibility == True,  # Only show publicly visible posts
            models.Post.deleted_by_user == False,  # Exclude user-deleted posts
        )

        # Apply monitored hashtag filtering
        post_query = apply_monitored_hashtag_filter(
            post_query, models.Post, current_user
        )

        # Hide posts by users the viewer has blocked (docs/ugc-safety/ D10)
        from ..utils.blocks import apply_block_filter

        post_query = apply_block_filter(
            post_query, models.Post.owner_id, current_user.id
        )

        # Apply cursor pagination
        if cursor:
            cursor_data = decode_cursor(cursor)
            if cursor_data:
                last_id, last_similarity = cursor_data
                post_query = post_query.filter(
                    func.greatest(
                        func.similarity(models.Post.title, q_normalized),
                        func.coalesce(
                            func.similarity(searchable_description, q_normalized), 0.0
                        ),
                    )
                    < float(last_similarity)
                    if last_similarity
                    else True
                )

        # Order by similarity descending, then by listing time (feed-bump D3)
        posts_with_similarity = (
            post_query.order_by(
                func.greatest(
                    func.similarity(models.Post.title, q_normalized),
                    func.coalesce(
                        func.similarity(searchable_description, q_normalized), 0.0
                    ),
                ).desc(),
                models.Post.feed_order_key().desc(),
            )
            .limit((limit // len(types)) + 1)
            .all()
        )

        # Extract post objects and add counts
        post_objs = [
            post_obj for post_obj, _ in posts_with_similarity[: limit // len(types)]
        ]
        if post_objs:
            annotate_posts_with_counts(db, post_objs, current_user.id)

        for post_obj in post_objs:
            results.append(
                schemas.SearchResultPost(post=schemas.Post.model_validate(post_obj))
            )

    # Search hashtags (check if query matches any hashtag)
    if "hashtags" in types or q_normalized.startswith("#"):
        hashtag = normalize_hashtag_lookup(q_normalized)
        if hashtag:
            post_query = db.query(models.Post).filter(
                models.Post.hashtags.contains([hashtag])
            )

            # Apply visibility filters (same for all users)
            post_query = post_query.filter(
                models.Post.visible == True,
                models.Post.hidden_by_mod == False,
                models.Post.hidden_by_user == False,
                models.Post.non_conformant == False,
                models.Post.public_visibility
                == True,  # Only show publicly visible posts
                models.Post.deleted_by_user == False,  # Exclude user-deleted posts
            )

            # Apply monitored hashtag filtering
            post_query = apply_monitored_hashtag_filter(
                post_query, models.Post, current_user
            )

            # Limit results
            hashtag_posts = (
                post_query.order_by(models.Post.feed_order_key().desc())
                .limit(limit // len(types))
                .all()
            )

            # Add counts
            if hashtag_posts:
                annotate_posts_with_counts(db, hashtag_posts, current_user.id)

            for post_obj in hashtag_posts:
                results.append(
                    schemas.SearchResultPost(post=schemas.Post.model_validate(post_obj))
                )

    # Generate next cursor if we have more results
    next_cursor = None
    if len(results) > limit:
        results = results[:limit]
        # For mixed results, create cursor from the last item
        if results:
            last_result = results[-1]
            if hasattr(last_result, "post") and last_result.post:
                next_cursor = encode_cursor(
                    str(last_result.post.id), last_result.post.created_at.isoformat()
                )
            elif hasattr(last_result, "user") and last_result.user:
                next_cursor = encode_cursor(str(last_result.user.id))

    return schemas.SearchResults(items=results, next_cursor=next_cursor)


@router.get("/hashtags", response_model=schemas.HashtagList, tags=["Hashtags"])
async def list_hashtags(
    q: str | None = None,
    sort: str = Query("alphabetical", regex="^(alphabetical|popularity|recent)$"),
    cursor: str | None = None,
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: models.User | None = Depends(get_current_user_optional),
) -> schemas.HashtagList:
    """
    List hashtags with popularity counts.

    Aggregates hashtags from all visible posts and counts occurrences.
    Supports search filtering and sorting by popularity or recent activity.
    Cached for 10 minutes since popularity changes slowly.
    """
    # Create cache key based on query parameters
    cache_key = f"hashtags:list:{q or 'all'}:{sort}:{cursor or 'first'}:{limit}"

    # Try to get from cache
    cached_result = cache_get(cache_key)
    if cached_result:
        return schemas.HashtagList(**cached_result)

    # Build base query for visible posts
    base_query = db.query(models.Post).filter(
        models.Post.visible == True,
        models.Post.hidden_by_mod == False,
        models.Post.hidden_by_user == False,
        models.Post.non_conformant == False,
        models.Post.public_visibility == True,  # Only show publicly visible posts
        models.Post.deleted_by_user == False,  # Exclude user-deleted posts
    )

    # Apply search filter if provided
    if q:
        q_normalized = q.strip().lower()
        # Use PostgreSQL array search - check if any hashtag matches
        base_query = base_query.filter(
            func.array_to_string(models.Post.hashtags, "|").ilike(f"%{q_normalized}%")
        )

    # Get all posts that match filters
    matching_posts = base_query.all()

    # Aggregate hashtags with counts
    hashtag_counts: dict[str, dict[str, any]] = {}

    for post in matching_posts:
        for hashtag in post.hashtags:
            if hashtag not in hashtag_counts:
                hashtag_counts[hashtag] = {
                    "tag": hashtag,
                    "count": 0,
                    "most_recent": post.listed_at,
                }
            hashtag_counts[hashtag]["count"] += 1
            # Update most recent timestamp
            if post.listed_at > hashtag_counts[hashtag]["most_recent"]:
                hashtag_counts[hashtag]["most_recent"] = post.listed_at

    # Convert to list and sort
    hashtag_items = list(hashtag_counts.values())

    if sort == "alphabetical":
        hashtag_items.sort(key=lambda x: x["tag"].lower())
    elif sort == "popularity":
        hashtag_items.sort(key=lambda x: (-x["count"], x["tag"]))
    else:  # recent
        hashtag_items.sort(key=lambda x: (-x["most_recent"].timestamp(), x["tag"]))

    # Apply cursor pagination (simple offset-based for now, since we're working with aggregated data)
    start_idx = 0
    if cursor:
        cursor_data = decode_cursor(cursor)
        if cursor_data:
            last_id, _ = cursor_data
            # Find the index of the hashtag with matching tag
            for idx, item in enumerate(hashtag_items):
                if item["tag"] == last_id:
                    start_idx = idx + 1
                    break

    # Slice results
    paginated_items = hashtag_items[start_idx : start_idx + limit + 1]

    # Create response items
    response_items = [
        schemas.HashtagItem(tag=item["tag"], count=item["count"])
        for item in paginated_items[:limit]
    ]

    # Generate next cursor
    next_cursor = None
    if len(paginated_items) > limit:
        next_cursor = encode_cursor(paginated_items[limit]["tag"])

    response = schemas.HashtagList(items=response_items, next_cursor=next_cursor)

    # Cache for 10 minutes - hashtag counts change slowly
    cache_set(cache_key, response.model_dump(), ttl=HASHTAG_LIST_CACHE_TTL)

    return response


@router.get(
    "/hashtags/{tag}/posts",
    response_model=schemas.Page[schemas.Post],
    tags=["Hashtags"],
)
async def list_hashtag_posts(
    tag: str,
    cursor: str | None = None,
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.Page[schemas.Post]:
    """
    List posts with a specific hashtag.

    Members-only: hashtag feeds require a signed-in caller (401 otherwise).

    Uses cursor-based pagination for efficient infinite scroll.
    Cached for 5 minutes to reduce database load.
    """
    # Normalize hashtag to match how they're stored
    tag_normalized = normalize_hashtag_lookup(tag)

    # Create cache key
    # All users see the same results (moderator-only views are in Moderator Dashboard)
    cache_key = f"hashtags:posts:{tag_normalized}:{cursor or 'first'}:{limit}"

    # Try to get from cache
    cached_result = cache_get(cache_key)
    if cached_result:
        # Must be the typed Page: bare Page(**...) leaves items as dicts,
        # which breaks the attribute access below on cache hits
        response = schemas.Page[schemas.Post](**cached_result)
        # Apply monitored hashtag filtering (user-specific)
        response.items = filter_posts_by_monitored_hashtags(
            response.items, current_user
        )
        # Add user-specific like status if authenticated
        if current_user and response.items:
            post_ids = [item.id for item in response.items]
            liked_ids = get_user_liked_post_ids(db, post_ids, current_user.id)
            for item in response.items:
                item.user_has_liked = item.id in liked_ids
        return response

    query = db.query(models.Post).filter(
        models.Post.hashtags.contains([tag_normalized])
    )

    # Apply visibility filters (same for all users)
    query = query.filter(
        models.Post.visible == True,
        models.Post.hidden_by_mod == False,
        models.Post.hidden_by_user == False,
        models.Post.non_conformant == False,
        models.Post.public_visibility == True,  # Only show publicly visible posts
        models.Post.deleted_by_user == False,  # Exclude user-deleted posts
    )

    # Note: Monitored hashtag filtering is applied in-memory after fetching
    # because this endpoint uses a shared cache across all users.

    # Apply cursor pagination
    query = apply_cursor_filter(query, models.Post, cursor, "listed_at", sort_desc=True)

    # Order and limit (listing time, feed-bump D3)
    query = query.order_by(models.Post.feed_order_key().desc(), models.Post.id.desc())

    # Fetch limit + 1 to check if there are more results
    posts = query.limit(limit + 1).all()

    # Add reaction and comment counts, and user liked status
    annotate_posts_with_counts(db, posts, current_user.id if current_user else None)

    # Create paginated response
    page_data = create_page_response(posts, limit, cursor, "listed_at")

    response = schemas.Page(
        items=[schemas.Post.model_validate(p) for p in page_data["items"]],
        next_cursor=page_data["next_cursor"],
    )

    # Cache for 5 minutes
    cache_set(cache_key, response.model_dump(), ttl=HASHTAG_POSTS_CACHE_TTL)

    # Apply monitored hashtag filtering (user-specific, after caching)
    response.items = filter_posts_by_monitored_hashtags(response.items, current_user)

    return response


@router.get(
    "/hashtags/stats", response_model=schemas.HashtagStatsList, tags=["Hashtags"]
)
async def list_hashtags_with_stats(
    q: str | None = None,
    sort: str = Query("popularity", regex="^(alphabetical|popularity|recent)$"),
    cursor: str | None = None,
    limit: int = Query(15, ge=1, le=50),
    db: Session = Depends(get_db),
    current_user: models.User | None = Depends(get_current_user_optional),
) -> schemas.HashtagStatsList:
    """
    List hashtags with detailed statistics (reactions, comments, artwork count).

    Aggregates hashtags from all visible posts and counts occurrences along with
    total reactions and comments across all posts with that hashtag.
    Supports search filtering and sorting by popularity or recent activity.
    Cached for 10 minutes since statistics change slowly.

    Used for the hashtag search results page with card-roller layout.
    """
    # Create cache key based on query parameters
    cache_key = f"hashtags:stats:{q or 'all'}:{sort}:{cursor or 'first'}:{limit}"

    # Try to get from cache
    cached_result = cache_get(cache_key)
    if cached_result:
        return schemas.HashtagStatsList(**cached_result)

    # Build base query for visible posts
    base_query = db.query(models.Post).filter(
        models.Post.visible == True,
        models.Post.hidden_by_mod == False,
        models.Post.hidden_by_user == False,
        models.Post.non_conformant == False,
        models.Post.public_visibility == True,  # Only show publicly visible posts
        models.Post.deleted_by_user == False,  # Exclude user-deleted posts
    )

    # Apply search filter if provided
    if q:
        q_normalized = q.strip().lower()
        # Use PostgreSQL array search - check if any hashtag matches
        base_query = base_query.filter(
            func.array_to_string(models.Post.hashtags, "|").ilike(f"%{q_normalized}%")
        )

    # Get all posts that match filters
    # NOTE: This loads all matching posts into memory for aggregation.
    # For sites with very large numbers of posts (10k+ per hashtag), consider:
    # - Using a materialized view with pre-aggregated statistics
    # - Implementing a background job to update a hashtag_stats table
    # - Using SQL window functions for server-side aggregation
    # The current approach is simple and works well for moderate datasets.
    matching_posts = base_query.all()

    # Get post IDs for statistics queries
    post_ids = [post.id for post in matching_posts]

    # Get reaction counts per post
    reaction_counts_per_post = {}
    if post_ids:
        reaction_data = (
            db.query(
                models.Reaction.post_id, func.count(models.Reaction.id).label("count")
            )
            .filter(models.Reaction.post_id.in_(post_ids))
            .group_by(models.Reaction.post_id)
            .all()
        )
        reaction_counts_per_post = {post_id: count for post_id, count in reaction_data}

    # Get comment counts per post
    comment_counts_per_post = {}
    if post_ids:
        comment_data = (
            db.query(
                models.Comment.post_id, func.count(models.Comment.id).label("count")
            )
            .filter(
                models.Comment.post_id.in_(post_ids),
                models.Comment.hidden_by_mod == False,
                models.Comment.deleted_by_owner == False,
                models.Comment.deleted_by_mod == False,
            )
            .group_by(models.Comment.post_id)
            .all()
        )
        comment_counts_per_post = {post_id: count for post_id, count in comment_data}

    # Aggregate hashtags with counts and statistics
    hashtag_stats: dict[str, dict[str, any]] = {}

    for post in matching_posts:
        post_reactions = reaction_counts_per_post.get(post.id, 0)
        post_comments = comment_counts_per_post.get(post.id, 0)

        for hashtag in post.hashtags:
            if hashtag not in hashtag_stats:
                hashtag_stats[hashtag] = {
                    "tag": hashtag,
                    "artwork_count": 0,
                    "reaction_count": 0,
                    "comment_count": 0,
                    "most_recent": post.listed_at,
                }
            hashtag_stats[hashtag]["artwork_count"] += 1
            hashtag_stats[hashtag]["reaction_count"] += post_reactions
            hashtag_stats[hashtag]["comment_count"] += post_comments
            # Update most recent timestamp
            if post.listed_at > hashtag_stats[hashtag]["most_recent"]:
                hashtag_stats[hashtag]["most_recent"] = post.listed_at

    # Convert to list and sort
    hashtag_items = list(hashtag_stats.values())

    if sort == "alphabetical":
        hashtag_items.sort(key=lambda x: x["tag"].lower())
    elif sort == "popularity":
        hashtag_items.sort(key=lambda x: (-x["artwork_count"], x["tag"]))
    else:  # recent
        hashtag_items.sort(key=lambda x: (-x["most_recent"].timestamp(), x["tag"]))

    # Apply cursor pagination (simple offset-based for now, since we're working with aggregated data)
    start_idx = 0
    if cursor:
        cursor_data = decode_cursor(cursor)
        if cursor_data:
            last_id, _ = cursor_data
            # Find the index of the hashtag with matching tag
            for idx, item in enumerate(hashtag_items):
                if item["tag"] == last_id:
                    start_idx = idx + 1
                    break

    # Slice results
    paginated_items = hashtag_items[start_idx : start_idx + limit + 1]

    # Create response items
    response_items = [
        schemas.HashtagStats(
            tag=item["tag"],
            reaction_count=item["reaction_count"],
            comment_count=item["comment_count"],
            artwork_count=item["artwork_count"],
        )
        for item in paginated_items[:limit]
    ]

    # Generate next cursor
    next_cursor = None
    if len(paginated_items) > limit:
        next_cursor = encode_cursor(paginated_items[limit]["tag"])

    response = schemas.HashtagStatsList(items=response_items, next_cursor=next_cursor)

    # Cache for 10 minutes - aggregated statistics change slowly
    cache_set(cache_key, response.model_dump(), ttl=HASHTAG_STATS_CACHE_TTL)

    return response


@router.get(
    "/hashtags/top",
    response_model=schemas.TopHashtagsResponse,
    tags=["Hashtags"],
)
async def get_top_hashtags(
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.TopHashtagsResponse:
    """
    Get top trending hashtags for header display.

    Returns up to 10 randomly selected hashtags from the top 15% by artwork count.
    Monitored hashtags are never included. Requires authentication. Result is
    cached for 2 hours and shared across all users.
    """
    cache_key = "hashtags:top:trending:v2"

    # Try to get from cache
    cached_result = cache_get(cache_key)
    if cached_result:
        return schemas.TopHashtagsResponse(**cached_result)

    # Build base query for visible posts
    base_query = db.query(models.Post).filter(
        models.Post.visible == True,
        models.Post.hidden_by_mod == False,
        models.Post.hidden_by_user == False,
        models.Post.non_conformant == False,
        models.Post.public_visibility == True,
        models.Post.deleted_by_user == False,
    )

    # Get all matching posts
    matching_posts = base_query.all()

    # Aggregate hashtags with counts. Monitored hashtags are excluded before
    # counting so they never surface in the header bar nor occupy pool slots.
    hashtag_counts: dict[str, int] = {}
    for post in matching_posts:
        for hashtag in post.hashtags:
            if hashtag in MONITORED_HASHTAGS:
                continue
            hashtag_counts[hashtag] = hashtag_counts.get(hashtag, 0) + 1

    if not hashtag_counts:
        # No hashtags found
        cached_until = datetime.now(timezone.utc) + timedelta(
            seconds=TOP_HASHTAGS_CACHE_TTL
        )
        response = schemas.TopHashtagsResponse(hashtags=[], cached_until=cached_until)
        cache_set(
            cache_key, response.model_dump(mode="json"), ttl=TOP_HASHTAGS_CACHE_TTL
        )
        return response

    # Sort by count descending
    sorted_hashtags = sorted(hashtag_counts.items(), key=lambda x: -x[1])

    # Calculate top 15% threshold
    top_15_percent_count = max(1, int(len(sorted_hashtags) * 0.15))
    top_hashtags_pool = [tag for tag, _ in sorted_hashtags[:top_15_percent_count]]

    # Randomly select up to 10 from the pool
    selected_count = min(10, len(top_hashtags_pool))
    selected_hashtags = random.sample(top_hashtags_pool, selected_count)

    cached_until = datetime.now(timezone.utc) + timedelta(
        seconds=TOP_HASHTAGS_CACHE_TTL
    )
    response = schemas.TopHashtagsResponse(
        hashtags=selected_hashtags,
        cached_until=cached_until,
    )

    # Cache for 2 hours
    cache_set(cache_key, response.model_dump(mode="json"), ttl=TOP_HASHTAGS_CACHE_TTL)

    return response


@router.get("/feed/promoted", response_model=schemas.Page[schemas.Post], tags=["Feed"])
def feed_promoted(
    cursor: str | None = None,
    limit: int = Query(50, ge=1, le=200),
    fields: str | None = Query(
        None,
        description="Comma-separated Post field names to include "
        "(e.g. 'id,title,art_url,width,height'). "
        "When set, each Post object only contains the listed fields.",
    ),
    db: Session = Depends(get_db),
    current_user: models.User | None = Depends(get_current_user_optional),
) -> schemas.Page[schemas.Post]:
    """
    Promoted posts feed with infinite scroll support.

    Returns promoted posts ordered by promotion date (newest promotion first).
    Uses cursor-based pagination for efficient infinite scroll.
    Cached for 5 minutes to reduce database load.
    """
    field_set: set[str] | None = None
    if fields is not None:
        requested = {f.strip() for f in fields.split(",") if f.strip()}
        valid = set(schemas.Post.model_fields.keys())
        invalid = requested - valid
        if invalid:
            raise HTTPException(
                status_code=422,
                detail=f"Unknown Post fields: {', '.join(sorted(invalid))}. "
                f"Valid fields: {', '.join(sorted(valid))}",
            )
        field_set = requested
    # Create cache key based on cursor and limit
    # All users see the same results (moderator-only views are in Moderator Dashboard)
    cache_key = f"feed:promoted:{cursor or 'first'}:{limit}"

    # Try to get from cache
    cached_result = cache_get(cache_key)
    if cached_result:
        # Must be the typed Page: bare Page(**...) leaves items as dicts,
        # which breaks the attribute access below on cache hits
        response = schemas.Page[schemas.Post](**cached_result)
        # Apply monitored hashtag filtering (user-specific)
        response.items = filter_posts_by_monitored_hashtags(
            response.items, current_user
        )
        # Add user-specific like status if authenticated
        if current_user and response.items:
            post_ids = [item.id for item in response.items]
            liked_ids = get_user_liked_post_ids(db, post_ids, current_user.id)
            for item in response.items:
                item.user_has_liked = item.id in liked_ids
        if field_set is not None:
            return _filter_page_fields(response, field_set)
        return response

    from sqlalchemy.orm import joinedload

    query = (
        db.query(models.Post)
        .options(joinedload(models.Post.owner))
        .filter(
            models.Post.promoted == True,
            models.Post.visible == True,
            models.Post.hidden_by_mod == False,
            models.Post.hidden_by_user == False,
            models.Post.non_conformant == False,
            models.Post.public_visibility == True,  # Only show publicly visible posts
            models.Post.deleted_by_user == False,  # Exclude user-deleted posts
        )
    )

    # Note: Monitored hashtag filtering is applied in-memory after fetching
    # because this endpoint uses a shared cache across all users.

    # Keyset pagination on promotion time (coalesced to created_at), tie-broken
    # on post id. Inlined rather than routed through apply_cursor_filter, which
    # only knows plain columns. Cursors minted before promoted_at existed carry
    # a created_at ISO string; grandfathered rows have promoted_at == created_at,
    # so those cursors still land in the right place.
    sort_key = models.Post.promoted_order_key()
    cursor_data = decode_cursor(cursor)
    if cursor_data:
        last_id, sort_value = cursor_data
        try:
            last_id = int(last_id)
            sort_value = datetime.fromisoformat(str(sort_value).replace("Z", "+00:00"))
        except (TypeError, ValueError):
            last_id = None
        if last_id is not None:
            query = query.filter(
                or_(
                    sort_key < sort_value,
                    (sort_key == sort_value) & (models.Post.id < last_id),
                )
            )

    query = query.order_by(sort_key.desc(), models.Post.id.desc())

    # Fetch limit + 1 (with the sort key) to check if there are more results
    rows = query.add_columns(sort_key).limit(limit + 1).all()
    next_cursor = None
    if len(rows) > limit:
        rows = rows[:limit]
        last_post, last_key = rows[-1]
        next_cursor = encode_cursor(str(last_post.id), last_key.isoformat())
    posts = [row[0] for row in rows]

    # Add reaction and comment counts, and user liked status
    annotate_posts_with_counts(db, posts, current_user.id if current_user else None)

    response = schemas.Page(
        items=[schemas.Post.model_validate(p) for p in posts],
        next_cursor=next_cursor,
    )

    # Cache for 5 minutes
    cache_set(cache_key, response.model_dump(), ttl=PROMOTED_FEED_CACHE_TTL)

    # Apply monitored hashtag filtering (user-specific, after caching)
    response.items = filter_posts_by_monitored_hashtags(response.items, current_user)

    if field_set is not None:
        return _filter_page_fields(response, field_set)
    return response


@router.get("/feed/front-page", response_model=schemas.FrontPage, tags=["Feed"])
def feed_front_page(db: Session = Depends(get_db)) -> schemas.FrontPage:
    """
    The welcome page: a recommended artwork that changes every two hours, the
    colors to build the page from, and the art shown around it.

    Public, and the same for everyone.
    """
    return get_front_page(db)


def _filter_page_fields(response: schemas.Page, field_set: set[str]) -> JSONResponse:
    """Strip Post items down to only the requested fields."""
    data = response.model_dump(mode="json")
    data["items"] = [
        {k: v for k, v in item.items() if k in field_set} for item in data["items"]
    ]
    return JSONResponse(content=data)


@router.get("/feed/following", response_model=schemas.Page[schemas.Post], tags=["Feed"])
def feed_following(
    cursor: str | None = None,
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.Page[schemas.Post]:
    """
    Feed from followed users.

    TODO: Implement join with follows table
    TODO: Implement cursor pagination
    TODO: Consider caching or pre-computed feed
    """
    # Get list of followed user IDs
    following_ids = [
        f.following_id
        for f in db.query(models.Follow.following_id)
        .filter(models.Follow.follower_id == current_user.id)
        .all()
    ]

    if not following_ids:
        return schemas.Page(items=[], next_cursor=None)

    query = db.query(models.Post).filter(
        models.Post.owner_id.in_(following_ids),
        models.Post.visible == True,
        models.Post.hidden_by_mod == False,
        models.Post.hidden_by_user == False,  # author-hidden posts must not leak
        models.Post.non_conformant == False,
        models.Post.public_visibility == True,  # Only show publicly visible posts
        models.Post.deleted_by_user == False,  # Exclude user-deleted posts
    )

    # Apply monitored hashtag filtering
    query = apply_monitored_hashtag_filter(query, models.Post, current_user)

    posts = (
        query.order_by(models.Post.feed_order_key().desc(), models.Post.id.desc())
        .limit(limit)
        .all()
    )

    # Add reaction and comment counts, and user liked status
    annotate_posts_with_counts(db, posts, current_user.id)

    return schemas.Page(
        items=[schemas.Post.model_validate(p) for p in posts],
        next_cursor=None,
    )
