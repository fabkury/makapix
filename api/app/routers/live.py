"""Live impressions: what players are showing right now (docs/live-impressions/)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from .. import models, schemas
from ..auth import get_current_user
from ..deps import get_db
from ..services.live_impressions import list_live_impressions

router = APIRouter(prefix="/live", tags=["Live"])


@router.get("/impressions", response_model=schemas.LiveImpressionList)
def get_live_impressions(
    limit: int = Query(20, ge=1, le=50),
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.LiveImpressionList:
    """
    The newest showings of artworks on players, from the last 60 minutes,
    newest first (signed-in members only).

    One row per device and artwork: a device that shows the same artwork
    again moves its row to the top (same `id`, newer `shown_at`) instead of
    adding one. At most 3 rows per device, its most recent artworks.

    A row names the device model, never the member who owns the device.
    Only artworks the Recent feed would show the caller are included. The
    `live.impressions` hint on the SSE stream says when to refetch.
    """
    return list_live_impressions(db, current_user, limit=limit)
