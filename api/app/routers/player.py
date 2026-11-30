"""Player management and control endpoints."""

from __future__ import annotations

import os
import subprocess
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session, joinedload

from .. import models, schemas
from ..auth import (
    JWT_ALGORITHM,
    JWT_SECRET_KEY,
    get_current_player,
    get_current_user,
    require_ownership,
)
from ..deps import get_db
from ..errors import AppError, ErrorCode
from ..sqids_config import decode_user_sqid


def get_user_by_sqid(sqid: str, db: Session) -> models.User:
    """
    Look up a user by their public sqid.

    Raises 404 if user not found or sqid invalid.
    """
    user_id = decode_user_sqid(sqid)
    if user_id is None:
        raise AppError(
            ErrorCode.user_not_found, "User not found", status.HTTP_404_NOT_FOUND
        )

    user = db.query(models.User).filter(models.User.id == user_id).first()
    if not user:
        raise AppError(
            ErrorCode.user_not_found, "User not found", status.HTTP_404_NOT_FOUND
        )

    return user


from ..mqtt.cert_generator import (
    generate_client_certificate,
    load_ca_certificate,
    revoke_certificate,
)
from ..mqtt.player_commands import log_command, publish_player_command
from ..services.playset import PlaysetService
from ..services.rate_limit import check_rate_limit
from ..utils.hashtags import normalize_hashtag_lookup
from ..utils.registration import generate_registration_code


def _https_api_base_url() -> str:
    """Public base URL of the HTTPS player API (advertised during provisioning)."""
    base = os.getenv("API_BASE_URL")
    if base:
        return base.rstrip("/")
    site = os.getenv("BASE_URL")
    if site:
        return site.rstrip("/") + "/api"
    host = os.getenv("MQTT_PUBLIC_HOST", "development.makapix.club")
    return f"https://{host}/api"


def _https_api_info() -> dict[str, Any]:
    """Transport-discovery block describing the HTTPS player backend."""
    return {"base_url": _https_api_base_url(), "auth": "bearer"}


# Canonical client-IP extraction lives in utils/client_ip.py (D23b).
from ..utils.client_ip import get_client_ip  # noqa: E402,F401

router = APIRouter(tags=["Players"])

# Constants
MAX_PLAYERS_PER_USER = 128
REGISTRATION_CODE_EXPIRY_MINUTES = 15
CERT_VALIDITY_DAYS = 1095  # 3 years
# Renewal is allowed within this many days of expiry. Configurable per
# environment (default 90) so dev can raise it to exercise renewal against
# certs that are not yet near expiry.
CERT_RENEWAL_THRESHOLD_DAYS = int(os.getenv("CERT_RENEWAL_THRESHOLD_DAYS", "90"))


@router.post(
    "/player/provision",
    response_model=schemas.PlayerProvisionResponse,
    status_code=status.HTTP_201_CREATED,
)
def provision_player(
    request: Request,
    payload: schemas.PlayerProvisionRequest,
    db: Session = Depends(get_db),
) -> schemas.PlayerProvisionResponse:
    """
    Provision a new player (device calls this).

    Returns player_key and 6-character registration code that expires in 15 minutes.
    """
    from uuid import uuid4

    # Unauthenticated (the device has no credentials yet), so throttle per IP —
    # otherwise it can be looped to flood the players table with pending rows.
    client_ip = get_client_ip(request)
    allowed, _ = check_rate_limit(
        f"ratelimit:provision:ip:{client_ip}", limit=10, window_seconds=3600
    )
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Provisioning rate limit exceeded. Please try again later.",
        )

    player_key = uuid4()
    registration_code = generate_registration_code()
    expires_at = datetime.now(timezone.utc) + timedelta(
        minutes=REGISTRATION_CODE_EXPIRY_MINUTES
    )

    # Create player record
    player = models.Player(
        player_key=player_key,
        device_model=payload.device_model,
        firmware_version=payload.firmware_version,
        registration_status="pending",
        registration_code=registration_code,
        registration_code_expires_at=expires_at,
    )
    db.add(player)
    db.commit()
    db.refresh(player)

    # Get MQTT broker info
    broker_host = os.getenv("MQTT_PUBLIC_HOST", "development.makapix.club")
    broker_port = int(os.getenv("MQTT_PUBLIC_PORT", "8884"))

    return schemas.PlayerProvisionResponse(
        player_key=player_key,
        registration_code=registration_code,
        registration_code_expires_at=expires_at,
        mqtt_broker={"host": broker_host, "port": broker_port},
        https_api=_https_api_info(),
    )


@router.post(
    "/player/register",
    response_model=schemas.PlayerPublic,
    status_code=status.HTTP_201_CREATED,
)
def register_player(
    payload: schemas.PlayerRegisterRequest,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.PlayerPublic:
    """
    Register a player to the current user's account.

    Validates registration code and assigns ownership.
    Enforces 128 player limit per user.
    """
    # Check player limit
    player_count = (
        db.query(models.Player)
        .filter(models.Player.owner_id == current_user.id)
        .count()
    )
    if player_count >= MAX_PLAYERS_PER_USER:
        raise AppError(
            ErrorCode.player_limit_reached,
            f"Maximum {MAX_PLAYERS_PER_USER} players allowed per user",
            status.HTTP_400_BAD_REQUEST,
            details={"max": MAX_PLAYERS_PER_USER},
        )

    # Find player by registration code
    now = datetime.now(timezone.utc)
    player = (
        db.query(models.Player)
        .filter(
            models.Player.registration_code == payload.registration_code.upper(),
            models.Player.registration_status == "pending",
            models.Player.registration_code_expires_at > now,
        )
        .first()
    )

    if not player:
        raise AppError(
            ErrorCode.registration_code_invalid,
            "Invalid or expired registration code",
            status.HTTP_404_NOT_FOUND,
        )

    # Check if already registered
    if player.owner_id is not None:
        raise AppError(
            ErrorCode.player_already_registered,
            "Player already registered",
            status.HTTP_400_BAD_REQUEST,
        )

    # Register player
    player.owner_id = current_user.id
    player.name = payload.name
    player.registration_status = "registered"
    player.registered_at = now
    player.registration_code = None  # Clear code after registration
    player.registration_code_expires_at = None

    # Add player_key to MQTT password file (empty password for username-only auth)
    passwd_file = os.getenv("MQTT_PASSWD_FILE", "/mqtt-config/passwords")

    # Validate password file path to prevent path traversal
    # Use pathlib to resolve the path and ensure it's within allowed directories
    from pathlib import Path

    try:
        passwd_file_path = Path(passwd_file).resolve()
        allowed_passwd_dirs = [
            Path("/mqtt-config").resolve(),
            Path("/mosquitto/config").resolve(),
        ]

        # Check if resolved path is within any allowed directory
        is_valid = any(
            passwd_file_path.is_relative_to(allowed_dir)
            for allowed_dir in allowed_passwd_dirs
        )

        if not is_valid:
            import logging

            logger = logging.getLogger(__name__)
            logger.error(f"Invalid MQTT password file path: {passwd_file_path}")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Invalid MQTT configuration",
            )

        # Use the validated resolved path
        passwd_file = str(passwd_file_path)
    except (ValueError, OSError) as e:
        import logging

        logger = logging.getLogger(__name__)
        logger.error(f"Path validation error for MQTT password file: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Invalid MQTT configuration",
        )

    # Validate player_key is a valid UUID (additional safety check)
    try:
        str(player.player_key)
    except (ValueError, AttributeError):
        import logging

        logger = logging.getLogger(__name__)
        logger.error("Invalid player_key format")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Invalid player configuration",
        )

    try:
        subprocess.run(
            ["mosquitto_passwd", "-b", passwd_file, str(player.player_key), ""],
            check=True,
            capture_output=True,
            timeout=5,  # Add timeout to prevent hanging
        )
    except subprocess.CalledProcessError as e:
        # Log error but don't fail registration - password file might not exist yet
        import logging

        logger = logging.getLogger(__name__)
        logger.warning(f"Failed to add player_key to MQTT password file: {e}")
    except FileNotFoundError:
        import logging

        logger = logging.getLogger(__name__)
        logger.warning("mosquitto_passwd not found - ensure MQTT broker is configured")

    # Generate and store TLS certificates (CN = player_key for mTLS)
    ca_cert_path = os.getenv("MQTT_CA_FILE", "/certs/ca.crt")
    ca_key_path = os.getenv("MQTT_CA_KEY_FILE", "/certs/ca.key")
    try:
        cert_pem, key_pem, serial_number = generate_client_certificate(
            player_key=player.player_key,
            ca_cert_path=ca_cert_path,
            ca_key_path=ca_key_path,
            cert_validity_days=CERT_VALIDITY_DAYS,
        )
        player.cert_pem = cert_pem
        player.key_pem = key_pem
        player.cert_serial_number = serial_number
        player.cert_issued_at = now
        player.cert_expires_at = now + timedelta(days=CERT_VALIDITY_DAYS)
    except FileNotFoundError as e:
        import logging

        logger = logging.getLogger(__name__)
        logger.error(f"CA certificate files not found: {e}")
        # Don't fail registration if certs can't be generated
    except Exception as e:
        import logging

        logger = logging.getLogger(__name__)
        logger.exception("Failed to generate player certificate")
        # Don't fail registration if certs can't be generated

    db.commit()
    db.refresh(player)

    # Log the device registration as a special "add_device" command
    log_command(
        db=db,
        player_id=player.id,
        command_type="add_device",
        payload={
            "player_key": str(player.player_key),
            "owner_id": str(current_user.id),
            "owner_handle": current_user.handle,
            "device_name": player.name,
            "device_model": player.device_model,
            "firmware_version": player.firmware_version,
        },
    )

    return schemas.PlayerPublic.model_validate(player)


@router.get("/player/{player_key}/credentials", response_model=schemas.TLSCertBundle)
def get_player_credentials(
    player_key: UUID,
    request: Request,
    db: Session = Depends(get_db),
) -> schemas.TLSCertBundle:
    """
    Device calls this to get credentials after registration completes.

    No authentication required - player_key serves as authentication.
    """
    # Rate limiting: 30 credential requests per minute per IP
    client_ip = get_client_ip(request)
    rate_limit_key = f"ratelimit:player_creds:{client_ip}"
    allowed, _ = check_rate_limit(rate_limit_key, limit=30, window_seconds=60)

    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many credential requests. Please try again later.",
        )

    player = (
        db.query(models.Player)
        .filter(
            models.Player.player_key == player_key,
            models.Player.registration_status == "registered",
        )
        .first()
    )

    if not player:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Player not found or not registered",
        )

    if not player.cert_pem or not player.key_pem:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Certificates not available for this player",
        )

    # Load CA certificate
    ca_cert_path = os.getenv("MQTT_CA_FILE", "/certs/ca.crt")
    try:
        ca_pem = load_ca_certificate(ca_cert_path)
    except FileNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="CA certificate not found",
        )

    # Get MQTT broker info
    broker_host = os.getenv("MQTT_PUBLIC_HOST", "development.makapix.club")
    broker_port = int(os.getenv("MQTT_PUBLIC_PORT", "8884"))

    # Mint the device bearer token on first fetch (returned once); subsequent
    # fetches omit it. Device recovery uses the token/rotate endpoints below.
    from ..services import player_tokens

    api_token = None
    if player_tokens.get_active_token(db, player.id) is None:
        api_token = player_tokens.issue_token(db, player)

    return schemas.TLSCertBundle(
        ca_pem=ca_pem,
        cert_pem=player.cert_pem,
        key_pem=player.key_pem,
        broker={"host": broker_host, "port": broker_port},
        https_api=_https_api_info(),
        api_token=api_token,
    )


@router.post(
    "/player/{player_key}/token/rotate",
    response_model=schemas.PlayerTokenResponse,
)
def rotate_player_token(
    player_key: UUID,
    request: Request,
    db: Session = Depends(get_db),
) -> schemas.PlayerTokenResponse:
    """Device self-service token rotation.

    Gated by knowledge of the player_key (the same trust level as the
    credentials endpoint) and rate limited per IP. Revokes the player's current
    token and returns a fresh one — for devices that lost their stored token.
    """
    client_ip = get_client_ip(request)
    allowed, _ = check_rate_limit(
        f"ratelimit:player_token_rotate:{client_ip}", limit=30, window_seconds=3600
    )
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many token rotation requests. Please try again later.",
        )

    player = (
        db.query(models.Player)
        .filter(
            models.Player.player_key == player_key,
            models.Player.registration_status == "registered",
        )
        .first()
    )
    if not player:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Player not found or not registered",
        )

    from ..services import player_tokens

    api_token = player_tokens.issue_token(db, player)
    return schemas.PlayerTokenResponse(
        api_token=api_token, rotated_at=datetime.now(timezone.utc)
    )


@router.post("/player/renew-cert", response_model=schemas.PlayerSelfRenewResponse)
def renew_player_certificate_self(
    request: Request,
    db: Session = Depends(get_db),
    player: models.Player = Depends(get_current_player),
) -> schemas.PlayerSelfRenewResponse:
    """Device-initiated certificate renewal (no owner involvement).

    Authenticated by the device bearer token (``get_current_player``), so it
    works even after the client certificate has already expired. Mints a fresh
    cert + key (same ``player_key``) when the current cert is within
    ``CERT_RENEWAL_THRESHOLD_DAYS`` of expiry or already expired. The previous
    certificate is intentionally NOT revoked (make-before-break): the old cert
    keeps working until the device adopts the new one. Returns the new cert,
    key, and current CA bundle so a single call refreshes everything the device
    needs.
    """
    # Rate limiting: per-IP and per-player.
    client_ip = get_client_ip(request)
    allowed_ip, _ = check_rate_limit(
        f"ratelimit:player_renew_ip:{client_ip}", limit=30, window_seconds=3600
    )
    allowed_player, _ = check_rate_limit(
        f"ratelimit:player_renew:{player.id}", limit=10, window_seconds=86400
    )
    if not (allowed_ip and allowed_player):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many renewal requests. Please try again later.",
        )

    # Window guard: only within the renewal threshold of expiry, or already
    # expired. Mirrors the owner-initiated renew-cert endpoint.
    now = datetime.now(timezone.utc)
    if player.cert_expires_at is not None:
        days_until_expiry = (player.cert_expires_at - now).days
        if days_until_expiry > CERT_RENEWAL_THRESHOLD_DAYS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Certificate is still valid for {days_until_expiry} days. "
                    f"Renewal only available within {CERT_RENEWAL_THRESHOLD_DAYS} "
                    "days of expiry."
                ),
            )

    ca_cert_path = os.getenv("MQTT_CA_FILE", "/certs/ca.crt")
    ca_key_path = os.getenv("MQTT_CA_KEY_FILE", "/certs/ca.key")

    try:
        cert_pem, key_pem, serial_number = generate_client_certificate(
            player_key=player.player_key,
            ca_cert_path=ca_cert_path,
            ca_key_path=ca_key_path,
            cert_validity_days=CERT_VALIDITY_DAYS,
        )
    except FileNotFoundError as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"CA certificate files not found: {e}",
        )
    except Exception:
        import logging

        logging.getLogger(__name__).exception(
            "Failed to generate player certificate (self-renew)"
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to generate certificate",
        )

    # Persist the new cert. The previous serial is intentionally NOT revoked.
    player.cert_pem = cert_pem
    player.key_pem = key_pem
    player.cert_serial_number = serial_number
    player.cert_issued_at = now
    player.cert_expires_at = now + timedelta(days=CERT_VALIDITY_DAYS)
    db.commit()
    db.refresh(player)

    ca_pem = load_ca_certificate(ca_cert_path)
    return schemas.PlayerSelfRenewResponse(
        cert_pem=cert_pem,
        key_pem=key_pem,
        ca_pem=ca_pem,
        cert_expires_at=player.cert_expires_at,
    )


@router.get("/player/verify-user/{sqid}", response_model=schemas.UserVerifyResponse)
def verify_user(
    sqid: str,
    request: Request,
    db: Session = Depends(get_db),
) -> schemas.UserVerifyResponse:
    """
    Verify a user SQID and return minimal public info.

    Public endpoint for player devices to validate user SQIDs
    received in playsets.
    """
    from datetime import datetime, timezone

    from sqlalchemy import func

    from ..cache import cache_get, cache_set

    not_found = HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="User not found",
    )

    # Rate limiting: 30 requests per minute per IP
    client_ip = get_client_ip(request)
    rate_limit_key = f"ratelimit:player_verify:{client_ip}"
    allowed, _ = check_rate_limit(rate_limit_key, limit=30, window_seconds=60)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please try again later.",
        )

    # Validate SQID length
    if len(sqid) > 16:
        raise not_found

    # Check cache
    cache_key = f"user_verify:{sqid}"
    cached = cache_get(cache_key)
    if cached is not None:
        return JSONResponse(
            content=cached, headers={"Access-Control-Allow-Origin": "*"}
        )

    # Decode SQID
    user_id = decode_user_sqid(sqid)
    if user_id is None or user_id > 2_147_483_647:
        raise not_found

    # Look up user
    user = db.query(models.User).filter(models.User.id == user_id).first()
    if not user:
        raise not_found

    # Guard against decode collisions
    if user.public_sqid != sqid:
        raise not_found

    # Eligibility checks
    if not user.email_verified:
        raise not_found
    if user.deactivated:
        raise not_found
    if user.hidden_by_mod:
        raise not_found

    # Check temporal ban
    now = datetime.now(timezone.utc)
    if user.banned_until is not None and user.banned_until > now:
        raise not_found

    # Count visible artworks
    artwork_count = (
        db.query(func.count(models.Post.id))
        .filter(
            models.Post.owner_id == user.id,
            models.Post.kind == "artwork",
            models.Post.deleted_by_user == False,
            models.Post.hidden_by_user == False,
            models.Post.hidden_by_mod == False,
            models.Post.non_conformant == False,
        )
        .scalar()
        or 0
    )

    response = schemas.UserVerifyResponse(
        handle=user.handle,
        reputation=user.reputation,
        artwork_count=artwork_count,
        avatar_url=user.avatar_url,
    )

    # Cache successful response for 60 seconds
    cache_set(cache_key, response.model_dump(), ttl=60)

    return JSONResponse(
        content=response.model_dump(), headers={"Access-Control-Allow-Origin": "*"}
    )


def _artwork_preview(post: models.Post) -> dict[str, Any]:
    """Build the preview fields for a channel-verify response from a Post."""
    from .. import vault

    native = next((f for f in post.files if f.is_native), None)
    ext = native.format if native else "png"

    url: str | None = None
    if post.storage_key:
        url = vault.get_artwork_url(
            post.storage_key, ext, storage_shard=post.storage_shard
        )

    return {
        "latest_artwork_url": url,
        "latest_artwork_sqid": post.public_sqid,
        "latest_artwork_width": post.width,
        "latest_artwork_height": post.height,
    }


def _apply_public_visibility_filters(query):
    """Apply the player-public post visibility predicate used by validation endpoints."""
    return query.filter(
        models.Post.kind.in_(["artwork", "playlist"]),
        models.Post.public_sqid.isnot(None),
        models.Post.public_sqid != "",
        models.Post.visible,
        ~models.Post.hidden_by_user,
        ~models.Post.hidden_by_mod,
        ~models.Post.non_conformant,
        ~models.Post.deleted_by_user,
        models.Post.public_visibility.is_(True),
    )


@router.get(
    "/player/verify-hashtag/{tag}", response_model=schemas.HashtagVerifyResponse
)
def verify_hashtag(
    tag: str,
    request: Request,
    db: Session = Depends(get_db),
) -> schemas.HashtagVerifyResponse:
    """
    Verify a hashtag channel and return count + latest artwork preview.

    Public endpoint for player devices to validate hashtag channels
    received in playsets. Count is capped at 100 (see artwork_count_capped).
    """
    from sqlalchemy import func

    from ..cache import cache_get, cache_set

    not_found = HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Hashtag not found",
    )

    # Rate limiting: 30 requests per minute per IP (shared bucket)
    client_ip = get_client_ip(request)
    rate_limit_key = f"ratelimit:player_verify:{client_ip}"
    allowed, _ = check_rate_limit(rate_limit_key, limit=30, window_seconds=60)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please try again later.",
        )

    # Normalize tag (match how hashtags are stored)
    tag_normalized = normalize_hashtag_lookup(tag)
    if not tag_normalized or len(tag_normalized) > 64:
        raise not_found

    # Check cache
    cache_key = f"chan_verify:hashtag:{tag_normalized}"
    cached = cache_get(cache_key)
    if cached is not None:
        return JSONResponse(
            content=cached, headers={"Access-Control-Allow-Origin": "*"}
        )

    # Base query: public-visible posts with this hashtag
    base_query = _apply_public_visibility_filters(
        db.query(models.Post).filter(models.Post.hashtags.contains([tag_normalized]))
    )

    # Capped count: count up to 101 rows
    count_subq = base_query.with_entities(models.Post.id).limit(101).subquery()
    count = db.query(func.count()).select_from(count_subq).scalar() or 0
    if count == 0:
        raise not_found

    capped = count > 100
    count = min(count, 100)

    # Latest artwork by listing time (same order as the feeds, feed-bump D3)
    latest = base_query.order_by(
        models.Post.feed_order_key().desc(), models.Post.id.desc()
    ).first()

    preview = _artwork_preview(latest) if latest else {}
    response = schemas.HashtagVerifyResponse(
        tag=tag_normalized,
        artwork_count=count,
        artwork_count_capped=capped,
        **preview,
    )

    # Cache successful response for 60 seconds
    cache_set(cache_key, response.model_dump(), ttl=60)

    return JSONResponse(
        content=response.model_dump(), headers={"Access-Control-Allow-Origin": "*"}
    )


@router.get(
    "/player/verify-reactions/{sqid}",
    response_model=schemas.ReactionsVerifyResponse,
)
def verify_reactions(
    sqid: str,
    request: Request,
    db: Session = Depends(get_db),
) -> schemas.ReactionsVerifyResponse:
    """
    Verify a reactions channel and return count + latest-reacted artwork preview.

    Public endpoint for player devices to validate reaction channels
    received in playsets. Count is capped at 100 (see artwork_count_capped).
    Only public-visible posts (as seen by an anonymous viewer) are counted.
    """
    from datetime import datetime, timezone

    from sqlalchemy import func

    from ..cache import cache_get, cache_set

    not_found = HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="User not found",
    )

    # Rate limiting: 30 requests per minute per IP (shared bucket)
    client_ip = get_client_ip(request)
    rate_limit_key = f"ratelimit:player_verify:{client_ip}"
    allowed, _ = check_rate_limit(rate_limit_key, limit=30, window_seconds=60)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please try again later.",
        )

    # Validate SQID length
    if len(sqid) > 16:
        raise not_found

    # Check cache
    cache_key = f"chan_verify:reactions:{sqid}"
    cached = cache_get(cache_key)
    if cached is not None:
        return JSONResponse(
            content=cached, headers={"Access-Control-Allow-Origin": "*"}
        )

    # Decode SQID
    user_id = decode_user_sqid(sqid)
    if user_id is None or user_id > 2_147_483_647:
        raise not_found

    # Look up user
    user = db.query(models.User).filter(models.User.id == user_id).first()
    if not user:
        raise not_found

    # Guard against decode collisions
    if user.public_sqid != sqid:
        raise not_found

    # Eligibility checks (match verify-user)
    if not user.email_verified:
        raise not_found
    if user.deactivated:
        raise not_found
    if user.hidden_by_mod:
        raise not_found

    now = datetime.now(timezone.utc)
    if user.banned_until is not None and user.banned_until > now:
        raise not_found

    # Subquery: latest reaction id per post for this user
    # (matches _handle_query_posts and get_user_reacted_posts)
    latest_reaction_ids = (
        db.query(func.max(models.Reaction.id))
        .filter(
            models.Reaction.user_id == user.id,
            models.Reaction.user_id.isnot(None),
        )
        .group_by(models.Reaction.post_id)
    )

    base = _apply_public_visibility_filters(
        db.query(models.Post)
        .join(models.Reaction, models.Reaction.post_id == models.Post.id)
        .filter(
            models.Reaction.user_id == user.id,
            models.Reaction.id.in_(latest_reaction_ids),
        )
    )

    # Capped count
    count_subq = base.with_entities(models.Post.id).limit(101).subquery()
    count = db.query(func.count()).select_from(count_subq).scalar() or 0
    capped = count > 100
    count = min(count, 100)

    preview: dict[str, Any] = {}
    if count > 0:
        latest = base.order_by(
            models.Reaction.created_at.desc(), models.Reaction.id.desc()
        ).first()
        if latest is not None:
            preview = _artwork_preview(latest)

    response = schemas.ReactionsVerifyResponse(
        handle=user.handle,
        artwork_count=count,
        artwork_count_capped=capped,
        **preview,
    )

    # Cache successful response for 300 seconds
    cache_set(cache_key, response.model_dump(), ttl=300)

    return JSONResponse(
        content=response.model_dump(), headers={"Access-Control-Allow-Origin": "*"}
    )


def _player_post_response(
    post: models.Post | None,
    request: Request,
    db: Session,
) -> JSONResponse:
    """Build a CORS-wildcard JSONResponse for a player-facing post lookup.

    Visibility uses can_access_post with no current user (anonymous web viewer).
    Records a sitewide page_view; does not record per-post view events.
    """
    from ..services.post_stats import annotate_posts_with_counts
    from ..utils.site_tracking import record_site_event
    from ..utils.visibility import can_access_post

    not_found = HTTPException(
        status_code=status.HTTP_404_NOT_FOUND, detail="Post not found"
    )

    if post is None or not can_access_post(post, None):
        raise not_found

    annotate_posts_with_counts(db, [post], None)
    record_site_event(request, "page_view", user=None)

    payload = schemas.Post.model_validate(post).model_dump(mode="json")
    return JSONResponse(content=payload, headers={"Access-Control-Allow-Origin": "*"})


def _enforce_player_post_rate_limit(request: Request) -> None:
    """Shared 30/min/IP bucket with the other player verify-* endpoints."""
    client_ip = get_client_ip(request)
    rate_limit_key = f"ratelimit:player_verify:{client_ip}"
    allowed, _ = check_rate_limit(rate_limit_key, limit=30, window_seconds=60)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please try again later.",
        )


@router.get("/player/p/{sqid}", response_model=schemas.Post)
def get_player_post_by_sqid(
    sqid: str,
    request: Request,
    db: Session = Depends(get_db),
) -> JSONResponse:
    """Player-facing post lookup by public sqid.

    Mirrors /p/{sqid} but returns Access-Control-Allow-Origin: * so player
    devices on .local hostnames can fetch it cross-origin.
    """
    from ..sqids_config import decode_sqid

    _enforce_player_post_rate_limit(request)

    not_found = HTTPException(
        status_code=status.HTTP_404_NOT_FOUND, detail="Post not found"
    )

    if len(sqid) > 16:
        raise not_found

    post_id = decode_sqid(sqid)
    if post_id is None:
        raise not_found

    post = (
        db.query(models.Post)
        .options(joinedload(models.Post.owner), joinedload(models.Post.license))
        .filter(models.Post.id == post_id)
        .first()
    )

    if post is None or post.public_sqid != sqid:
        raise not_found

    return _player_post_response(post, request, db)


@router.get("/player/post/{storage_key}", response_model=schemas.Post)
def get_player_post_by_storage_key(
    storage_key: UUID,
    request: Request,
    db: Session = Depends(get_db),
) -> JSONResponse:
    """Player-facing post lookup by storage_key UUID.

    Mirrors /post/{storage_key} but returns Access-Control-Allow-Origin: *
    so player devices on .local hostnames can fetch it cross-origin.
    """
    _enforce_player_post_rate_limit(request)

    post = (
        db.query(models.Post)
        .options(joinedload(models.Post.owner), joinedload(models.Post.license))
        .filter(
            models.Post.storage_key == storage_key,
            models.Post.kind == "artwork",
        )
        .first()
    )

    return _player_post_response(post, request, db)


@router.get("/u/{sqid}/player", response_model=dict[str, list[schemas.PlayerPublic]])
def list_players(
    sqid: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> dict[str, list[schemas.PlayerPublic]]:
    """List all players for a user."""
    user = get_user_by_sqid(sqid, db)
    require_ownership(user.id, current_user)

    players = db.query(models.Player).filter(models.Player.owner_id == user.id).all()

    return {"items": [schemas.PlayerPublic.model_validate(p) for p in players]}


# ---------------------------------------------------------------------------
# Live updates via Server-Sent Events
#
# Registered before the `/u/{sqid}/player/{player_id}` GET route so that the
# literal `sse` segment matches first — otherwise FastAPI binds the request
# to the wildcard route, runs its `Depends(get_current_user)`, and 401s
# because EventSource cannot send a Bearer header.
# ---------------------------------------------------------------------------


def _resolve_user_from_token(token: str, db: Session) -> models.User:
    import jwt as jwt_lib

    try:
        payload = jwt_lib.decode(token, JWT_SECRET_KEY, algorithms=[JWT_ALGORITHM])
    except jwt_lib.PyJWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token"
        )
    user_id_str = payload.get("user_id")
    if not user_id_str:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token"
        )
    try:
        from uuid import UUID as _UUID

        user_key = _UUID(user_id_str)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token"
        )
    user = db.query(models.User).filter(models.User.user_key == user_key).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found"
        )
    return user


_SSE_TICKET_PREFIX = "player_sse_ticket:"
_SSE_TICKET_TTL_SECONDS = 30


@router.post("/u/{sqid}/player/sse-ticket")
def create_player_sse_ticket(
    sqid: str,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> dict:
    """Mint a short-lived, single-use ticket for the player SSE stream.

    EventSource cannot set an Authorization header, so callers used to put the
    60-minute access token in the SSE URL query string — where it lands in
    access logs for its whole lifetime. Instead they authenticate here normally
    and pass the returned ticket, which is valid for 30s and consumed on first
    use, so a logged URL is worthless.
    """
    import secrets

    from ..cache import cache_set

    user = get_user_by_sqid(sqid, db)
    require_ownership(user.id, current_user)
    ticket = secrets.token_urlsafe(32)
    cache_set(
        f"{_SSE_TICKET_PREFIX}{ticket}",
        user.id,
        ttl=_SSE_TICKET_TTL_SECONDS,
        shared=False,
    )
    return {"ticket": ticket, "expires_in": _SSE_TICKET_TTL_SECONDS}


@router.get("/u/{sqid}/player/sse")
async def player_events_sse(
    sqid: str,
    request: Request,
    ticket: str = "",
    token: str = "",
    db: Session = Depends(get_db),
):
    """Server-Sent Events stream of live capability/state/ack updates.

    Authenticate with a single-use `ticket` from POST .../player/sse-ticket.
    The legacy `token` query param (the raw access token) is still accepted for
    older clients during the transition, but it should not be used — it leaks the
    token into access logs.
    """
    import asyncio
    import json as _json

    from fastapi.responses import StreamingResponse

    from ..services.event_bus import player_bus

    current_user = None
    if ticket:
        from ..cache import cache_delete, cache_get

        ticket_key = f"{_SSE_TICKET_PREFIX}{ticket}"
        ticket_user_id = cache_get(ticket_key, shared=False)
        cache_delete(ticket_key)  # single-use
        if ticket_user_id is not None:
            current_user = (
                db.query(models.User)
                .filter(models.User.id == int(ticket_user_id))
                .first()
            )
        if current_user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired ticket",
            )
    elif token:
        current_user = _resolve_user_from_token(token, db)
    else:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Ticket required"
        )

    user = get_user_by_sqid(sqid, db)
    require_ownership(user.id, current_user)
    user_id = user.id

    async def gen():
        queue = await player_bus.subscribe(user_id)
        try:
            yield ": connected\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
                    continue
                yield f"event: {event['type']}\ndata: {_json.dumps(event)}\n\n"
        finally:
            await player_bus.unsubscribe(user_id, queue)

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/u/{sqid}/player/{player_id}", response_model=schemas.PlayerPublic)
def get_player(
    sqid: str,
    player_id: UUID,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.PlayerPublic:
    """Get a single player."""
    user = get_user_by_sqid(sqid, db)
    require_ownership(user.id, current_user)

    player = (
        db.query(models.Player)
        .filter(models.Player.id == player_id, models.Player.owner_id == user.id)
        .first()
    )

    if not player:
        raise AppError(
            ErrorCode.player_not_found, "Player not found", status.HTTP_404_NOT_FOUND
        )

    return schemas.PlayerPublic.model_validate(player)


@router.patch("/u/{sqid}/player/{player_id}", response_model=schemas.PlayerPublic)
def update_player(
    sqid: str,
    player_id: UUID,
    payload: schemas.PlayerUpdateRequest,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.PlayerPublic:
    """Update player name."""
    user = get_user_by_sqid(sqid, db)
    require_ownership(user.id, current_user)

    player = (
        db.query(models.Player)
        .filter(models.Player.id == player_id, models.Player.owner_id == user.id)
        .first()
    )

    if not player:
        raise AppError(
            ErrorCode.player_not_found, "Player not found", status.HTTP_404_NOT_FOUND
        )

    if payload.name is not None:
        player.name = payload.name

    db.commit()
    db.refresh(player)

    return schemas.PlayerPublic.model_validate(player)


@router.get("/u/{sqid}/player/{player_id}/certs", response_model=schemas.TLSCertBundle)
def download_player_certs(
    sqid: str,
    player_id: UUID,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.TLSCertBundle:
    """Authenticated user downloads certificates for their player."""
    user = get_user_by_sqid(sqid, db)
    require_ownership(user.id, current_user)

    player = (
        db.query(models.Player)
        .filter(models.Player.id == player_id, models.Player.owner_id == user.id)
        .first()
    )

    if not player:
        raise AppError(
            ErrorCode.player_not_found, "Player not found", status.HTTP_404_NOT_FOUND
        )

    if not player.cert_pem or not player.key_pem:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Certificates not available for this player",
        )

    # Load CA certificate
    ca_cert_path = os.getenv("MQTT_CA_FILE", "/certs/ca.crt")
    try:
        ca_pem = load_ca_certificate(ca_cert_path)
    except FileNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="CA certificate not found",
        )

    # Get MQTT broker info
    broker_host = os.getenv("MQTT_PUBLIC_HOST", "development.makapix.club")
    broker_port = int(os.getenv("MQTT_PUBLIC_PORT", "8884"))

    return schemas.TLSCertBundle(
        ca_pem=ca_pem,
        cert_pem=player.cert_pem,
        key_pem=player.key_pem,
        broker={"host": broker_host, "port": broker_port},
        https_api=_https_api_info(),
    )


@router.post(
    "/u/{sqid}/player/{player_id}/rotate-token",
    response_model=schemas.PlayerTokenResponse,
)
def rotate_player_token_owner(
    sqid: str,
    player_id: UUID,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.PlayerTokenResponse:
    """Owner-initiated device token rotation (e.g. compromise response).

    Revokes the player's current token and returns a fresh one for the owner to
    provision onto the device.
    """
    user = get_user_by_sqid(sqid, db)
    require_ownership(user.id, current_user)

    player = (
        db.query(models.Player)
        .filter(models.Player.id == player_id, models.Player.owner_id == user.id)
        .first()
    )
    if not player:
        raise AppError(
            ErrorCode.player_not_found, "Player not found", status.HTTP_404_NOT_FOUND
        )

    from ..services import player_tokens

    api_token = player_tokens.issue_token(db, player)
    return schemas.PlayerTokenResponse(
        api_token=api_token, rotated_at=datetime.now(timezone.utc)
    )


@router.delete("/u/{sqid}/player/{player_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_player(
    sqid: str,
    player_id: UUID,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> None:
    """Remove player registration. Preserves command logs for audit trail."""
    user = get_user_by_sqid(sqid, db)
    require_ownership(user.id, current_user)

    player = (
        db.query(models.Player)
        .filter(models.Player.id == player_id, models.Player.owner_id == user.id)
        .first()
    )

    if not player:
        raise AppError(
            ErrorCode.player_not_found, "Player not found", status.HTTP_404_NOT_FOUND
        )

    from ..services.player_teardown import teardown_player

    teardown_player(db, player, removed_by=current_user.id)


@router.post(
    "/u/{sqid}/player/{player_id}/command", response_model=schemas.PlayerCommandResponse
)
def send_player_command(
    sqid: str,
    player_id: UUID,
    payload: schemas.PlayerCommandRequest,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.PlayerCommandResponse:
    """Send command to a player."""
    user = get_user_by_sqid(sqid, db)
    require_ownership(user.id, current_user)

    player = (
        db.query(models.Player)
        .filter(models.Player.id == player_id, models.Player.owner_id == user.id)
        .first()
    )

    if not player:
        raise AppError(
            ErrorCode.player_not_found, "Player not found", status.HTTP_404_NOT_FOUND
        )

    # Check rate limits
    player_key = f"ratelimit:player:{player_id}:cmd"
    user_key = f"ratelimit:user:{user.id}:cmd"

    allowed_player, remaining_player = check_rate_limit(
        player_key, limit=300, window_seconds=60
    )
    allowed_user, remaining_user = check_rate_limit(
        user_key, limit=1000, window_seconds=60
    )

    if not allowed_player:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Rate limit exceeded for player (300 commands/minute)",
        )

    if not allowed_user:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Rate limit exceeded for user (1000 commands/minute)",
        )

    # Prepare command payload
    command_payload: dict[str, Any] = {}

    if payload.command_type == "show_artwork":
        if not payload.post_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="post_id is required for show_artwork command",
            )

        # Fetch post details
        post = db.query(models.Post).filter(models.Post.id == payload.post_id).first()
        if not post:
            raise AppError(
                ErrorCode.post_not_found, "Post not found", status.HTTP_404_NOT_FOUND
            )

        # Check visibility
        if not post.visible or post.hidden_by_mod or post.non_conformant:
            raise AppError(
                ErrorCode.post_not_visible,
                "Post is not visible",
                status.HTTP_403_FORBIDDEN,
            )

        native_pf = next((f for f in post.files if f.is_native), None)
        command_payload = {
            "post_id": post.id,
            "title": post.title,
            "storage_key": str(post.storage_key),
            "storage_shard": post.storage_shard or "",
            "native_format": native_pf.format if native_pf else "png",
            "width": post.width,
            "height": post.height,
        }

    elif payload.command_type == "play_channel":
        # Validate channel parameters
        if not any([payload.channel_name, payload.hashtag, payload.user_sqid]):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="play_channel requires one of: channel_name, hashtag, or user_sqid",
            )

        # Build channel payload - check user_sqid first since it may come with
        # channel_name="by_user"/"reactions" and we need to include user_sqid/user_handle
        if payload.user_sqid:
            # Validate that the user exists
            target_user = get_user_by_sqid(payload.user_sqid, db)
            if not target_user:
                raise AppError(
                    ErrorCode.user_not_found,
                    "User not found",
                    status.HTTP_404_NOT_FOUND,
                )
            resolved_channel = payload.channel_name or "by_user"
            if resolved_channel not in ("by_user", "reactions"):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        "user_sqid is only valid with channel_name "
                        "'by_user' or 'reactions'"
                    ),
                )
            command_payload = {
                "channel_name": resolved_channel,
                "user_sqid": payload.user_sqid,
                "user_handle": payload.user_handle or target_user.handle,
            }
        elif payload.hashtag:
            command_payload = {"channel_name": "hashtag", "hashtag": payload.hashtag}
        elif payload.channel_name:
            command_payload = {"channel_name": payload.channel_name}

    elif payload.command_type == "play_playset":
        if not payload.playset_name:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="playset_name is required for play_playset command",
            )

        # Get playset from service
        playset = PlaysetService.get_playset(db, user, payload.playset_name)
        if not playset:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Playset '{payload.playset_name}' not found",
            )

        # Build command payload from playset
        command_payload = playset.to_dict()

    # Publish command via MQTT
    command_id = publish_player_command(
        player_key=player.player_key,
        command_type=payload.command_type,
        payload=command_payload if command_payload else None,
    )

    # Log command
    log_command(
        db=db,
        player_id=player_id,
        command_type=payload.command_type,
        payload=command_payload if command_payload else None,
    )

    return schemas.PlayerCommandResponse(command_id=command_id, status="sent")


@router.post(
    "/u/{sqid}/player/command/all", response_model=schemas.PlayerCommandAllResponse
)
def send_command_to_all_players(
    sqid: str,
    payload: schemas.PlayerCommandRequest,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.PlayerCommandAllResponse:
    """Send command to all user's registered players."""
    user = get_user_by_sqid(sqid, db)
    require_ownership(user.id, current_user)

    # Get all registered players
    players = (
        db.query(models.Player)
        .filter(
            models.Player.owner_id == user.id,
            models.Player.registration_status == "registered",
        )
        .all()
    )

    if not players:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No registered players found",
        )

    # Check user rate limit
    user_key = f"ratelimit:user:{user.id}:cmd"
    allowed_user, remaining_user = check_rate_limit(
        user_key, limit=1000, window_seconds=60
    )

    if not allowed_user:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Rate limit exceeded for user (1000 commands/minute)",
        )

    # Prepare command payload
    command_payload: dict[str, Any] = {}

    if payload.command_type == "show_artwork":
        if not payload.post_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="post_id is required for show_artwork command",
            )

        post = db.query(models.Post).filter(models.Post.id == payload.post_id).first()
        if not post:
            raise AppError(
                ErrorCode.post_not_found, "Post not found", status.HTTP_404_NOT_FOUND
            )

        if not post.visible or post.hidden_by_mod or post.non_conformant:
            raise AppError(
                ErrorCode.post_not_visible,
                "Post is not visible",
                status.HTTP_403_FORBIDDEN,
            )

        native_pf = next((f for f in post.files if f.is_native), None)
        command_payload = {
            "post_id": post.id,
            "title": post.title,
            "storage_key": str(post.storage_key),
            "storage_shard": post.storage_shard or "",
            "native_format": native_pf.format if native_pf else "png",
            "width": post.width,
            "height": post.height,
        }

    elif payload.command_type == "play_channel":
        # Validate channel parameters
        if not any([payload.channel_name, payload.hashtag, payload.user_sqid]):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="play_channel requires one of: channel_name, hashtag, or user_sqid",
            )

        # Build channel payload - check user_sqid first since it may come with
        # channel_name="by_user"/"reactions" and we need to include user_sqid/user_handle
        if payload.user_sqid:
            # Validate that the user exists
            target_user = get_user_by_sqid(payload.user_sqid, db)
            if not target_user:
                raise AppError(
                    ErrorCode.user_not_found,
                    "User not found",
                    status.HTTP_404_NOT_FOUND,
                )
            resolved_channel = payload.channel_name or "by_user"
            if resolved_channel not in ("by_user", "reactions"):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        "user_sqid is only valid with channel_name "
                        "'by_user' or 'reactions'"
                    ),
                )
            command_payload = {
                "channel_name": resolved_channel,
                "user_sqid": payload.user_sqid,
                "user_handle": payload.user_handle or target_user.handle,
            }
        elif payload.hashtag:
            command_payload = {"channel_name": "hashtag", "hashtag": payload.hashtag}
        elif payload.channel_name:
            command_payload = {"channel_name": payload.channel_name}

    elif payload.command_type == "play_playset":
        if not payload.playset_name:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="playset_name is required for play_playset command",
            )

        # Get playset from service
        playset = PlaysetService.get_playset(db, user, payload.playset_name)
        if not playset:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Playset '{payload.playset_name}' not found",
            )

        # Build command payload from playset
        command_payload = playset.to_dict()

    # Send to all players
    commands = []
    for player in players:
        # Check per-player rate limit
        player_key = f"ratelimit:player:{player.id}:cmd"
        allowed_player, _ = check_rate_limit(player_key, limit=300, window_seconds=60)

        if allowed_player:
            command_id = publish_player_command(
                player_key=player.player_key,
                command_type=payload.command_type,
                payload=command_payload if command_payload else None,
            )

            log_command(
                db=db,
                player_id=player.id,
                command_type=payload.command_type,
                payload=command_payload if command_payload else None,
            )

            commands.append(
                schemas.PlayerCommandResponse(command_id=command_id, status="sent")
            )

    return schemas.PlayerCommandAllResponse(sent_count=len(commands), commands=commands)


@router.post(
    "/u/{sqid}/player/{player_id}/renew-cert",
    response_model=schemas.PlayerRenewCertResponse,
)
def renew_player_certificate(
    sqid: str,
    player_id: UUID,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.PlayerRenewCertResponse:
    """
    Renew player certificate.

    Only available if certificate is within 90 days of expiry or already expired.
    """
    user = get_user_by_sqid(sqid, db)
    require_ownership(user.id, current_user)

    player = (
        db.query(models.Player)
        .filter(models.Player.id == player_id, models.Player.owner_id == user.id)
        .first()
    )

    if not player:
        raise AppError(
            ErrorCode.player_not_found, "Player not found", status.HTTP_404_NOT_FOUND
        )

    # Check if renewal is needed
    now = datetime.now(timezone.utc)
    if player.cert_expires_at:
        days_until_expiry = (player.cert_expires_at - now).days
        if days_until_expiry > CERT_RENEWAL_THRESHOLD_DAYS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Certificate is still valid for {days_until_expiry} days. Renewal only available within {CERT_RENEWAL_THRESHOLD_DAYS} days of expiry.",
            )

    # Get CA certificate and key paths
    ca_cert_path = os.getenv("MQTT_CA_FILE", "/certs/ca.crt")
    ca_key_path = os.getenv("MQTT_CA_KEY_FILE", "/certs/ca.key")

    # Generate new certificate (CN = player_key for mTLS)
    try:
        cert_pem, key_pem, serial_number = generate_client_certificate(
            player_key=player.player_key,
            ca_cert_path=ca_cert_path,
            ca_key_path=ca_key_path,
            cert_validity_days=CERT_VALIDITY_DAYS,
        )

        # Update player certificate info
        player.cert_pem = cert_pem
        player.key_pem = key_pem
        player.cert_serial_number = serial_number
        player.cert_issued_at = now
        player.cert_expires_at = now + timedelta(days=CERT_VALIDITY_DAYS)

        db.commit()
        db.refresh(player)

        return schemas.PlayerRenewCertResponse(
            cert_expires_at=player.cert_expires_at,
            message="Certificate renewed successfully",
        )
    except FileNotFoundError as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"CA certificate files not found: {e}",
        )
    except Exception as e:
        import logging

        logger = logging.getLogger(__name__)
        logger.exception("Failed to generate player certificate")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to generate certificate: {str(e)}",
        )


# ---------------------------------------------------------------------------
# Optional commands (pause/resume, brightness, rotation, mirror)
#
# Each endpoint:
#   1. validates the player exists and is owned by the caller
#   2. validates the requested operation against the player's declared
#      capabilities (returns 400 unsupported_command otherwise)
#   3. allocates a UUID, logs the command, then publishes via MQTT using
#      that same UUID so the player's ack lines up with the log row.
# ---------------------------------------------------------------------------


def _get_owned_player(
    sqid: str, player_id: UUID, db: Session, current_user: models.User
) -> models.Player:
    user = get_user_by_sqid(sqid, db)
    require_ownership(user.id, current_user)
    player = (
        db.query(models.Player)
        .filter(models.Player.id == player_id, models.Player.owner_id == user.id)
        .first()
    )
    if not player:
        raise AppError(
            ErrorCode.player_not_found, "Player not found", status.HTTP_404_NOT_FOUND
        )
    return player


def _require_capability(player: models.Player, feature: str) -> dict[str, Any]:
    caps = player.capabilities or {}
    spec = caps.get(feature)
    if spec is None:
        raise AppError(
            ErrorCode.unsupported_command,
            f"This player does not support {feature}",
            status.HTTP_400_BAD_REQUEST,
            details={"feature": feature},
        )
    return spec


def _send_optional_command(
    db: Session,
    player: models.Player,
    command_type: str,
    payload: dict[str, Any] | None,
) -> UUID:
    from uuid import uuid4

    command_id = uuid4()
    log_command(
        db=db,
        player_id=player.id,
        command_type=command_type,
        payload=payload,
        command_id=command_id,
    )
    publish_player_command(
        player_key=player.player_key,
        command_type=command_type,
        payload=payload,
        command_id=command_id,
    )
    return command_id


@router.post(
    "/u/{sqid}/player/{player_id}/pause",
    response_model=schemas.PlayerCommandResponse,
)
def set_player_pause(
    sqid: str,
    player_id: UUID,
    payload: schemas.PlayerSetPauseRequest,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.PlayerCommandResponse:
    player = _get_owned_player(sqid, player_id, db, current_user)
    _require_capability(player, "pause")
    command_id = _send_optional_command(
        db,
        player,
        command_type="set_paused",
        payload={"paused": payload.paused},
    )
    return schemas.PlayerCommandResponse(command_id=command_id, status="sent")


@router.post(
    "/u/{sqid}/player/{player_id}/brightness",
    response_model=schemas.PlayerCommandResponse,
)
def set_player_brightness(
    sqid: str,
    player_id: UUID,
    payload: schemas.PlayerSetBrightnessRequest,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.PlayerCommandResponse:
    player = _get_owned_player(sqid, player_id, db, current_user)
    spec = _require_capability(player, "brightness")
    if not (spec["min"] <= payload.value <= spec["max"]):
        raise AppError(
            ErrorCode.invalid_value,
            f"Brightness must be between {spec['min']} and {spec['max']}",
            status.HTTP_400_BAD_REQUEST,
            details={"feature": "brightness", "min": spec["min"], "max": spec["max"]},
        )
    command_id = _send_optional_command(
        db,
        player,
        command_type="set_brightness",
        payload={"value": payload.value},
    )
    return schemas.PlayerCommandResponse(command_id=command_id, status="sent")


@router.post(
    "/u/{sqid}/player/{player_id}/rotation",
    response_model=schemas.PlayerCommandResponse,
)
def set_player_rotation(
    sqid: str,
    player_id: UUID,
    payload: schemas.PlayerSetRotationRequest,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.PlayerCommandResponse:
    player = _get_owned_player(sqid, player_id, db, current_user)
    spec = _require_capability(player, "rotation")
    if payload.value not in spec["values"]:
        raise AppError(
            ErrorCode.invalid_value,
            f"Rotation must be one of: {', '.join(map(str, spec['values']))}",
            status.HTTP_400_BAD_REQUEST,
            details={"feature": "rotation", "allowed": spec["values"]},
        )
    command_id = _send_optional_command(
        db,
        player,
        command_type="set_rotation",
        payload={"value": payload.value},
    )
    return schemas.PlayerCommandResponse(command_id=command_id, status="sent")


@router.post(
    "/u/{sqid}/player/{player_id}/mirror",
    response_model=schemas.PlayerCommandResponse,
)
def set_player_mirror(
    sqid: str,
    player_id: UUID,
    payload: schemas.PlayerSetMirrorRequest,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(get_current_user),
) -> schemas.PlayerCommandResponse:
    player = _get_owned_player(sqid, player_id, db, current_user)
    spec = _require_capability(player, "mirror")
    if payload.value not in spec["values"]:
        raise AppError(
            ErrorCode.invalid_value,
            f"Mirror must be one of: {', '.join(map(str, spec['values']))}",
            status.HTTP_400_BAD_REQUEST,
            details={"feature": "mirror", "allowed": spec["values"]},
        )
    command_id = _send_optional_command(
        db,
        player,
        command_type="set_mirror",
        payload={"value": payload.value},
    )
    return schemas.PlayerCommandResponse(command_id=command_id, status="sent")
