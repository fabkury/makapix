from __future__ import annotations

import hashlib
import logging
import os
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta

import jwt
from fastapi import Depends, HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from . import models
from .deps import get_db
from .errors import AppError, ErrorCode

logger = logging.getLogger(__name__)

# Security scheme for Bearer token
oauth2_scheme = HTTPBearer(auto_error=False)

# JWT Configuration
JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY")
if not JWT_SECRET_KEY:
    raise RuntimeError(
        "JWT_SECRET_KEY environment variable is required but not set. "
        "Generate a secure key with: python -c 'import secrets; print(secrets.token_urlsafe(32))'"
    )
# Validate minimum key length (256 bits = 32 bytes)
# Note: Base64 encoding adds overhead, so 32 bytes = ~43 chars encoded
# We check for 32 to account for both raw and encoded formats
if len(JWT_SECRET_KEY) < 32:
    raise RuntimeError(
        "JWT_SECRET_KEY is too short. Must be at least 32 characters long. "
        "Generate a secure key with: python -c 'import secrets; print(secrets.token_urlsafe(32))' "
        "Note: This checks length, not entropy. Use cryptographically random values."
    )


def _validate_jwt_secret_entropy(key: str) -> None:
    """
    Warn if JWT secret appears to have low entropy.

    This is a best-effort check to catch obviously weak secrets. It validates:
    - Character diversity (should have at least 10 unique characters)
    - Repeating patterns (first half should not equal second half)

    Note: This does not guarantee cryptographic strength, but catches common mistakes
    like using "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" or "abcabcabcabcabcabcabcabcabcabcabc".
    """
    unique_chars = len(set(key))
    if unique_chars < 10:
        logger.warning(
            f"JWT_SECRET_KEY has low character diversity ({unique_chars} unique chars). "
            "This may indicate a weak secret. "
            "Generate a secure key with: python -c 'import secrets; print(secrets.token_urlsafe(32))'"
        )

    # Check for repeating patterns (e.g., "abcabc" -> first half equals second half)
    if len(key) >= 4:
        half = len(key) // 2
        if key[:half] == key[half : half * 2]:
            logger.warning(
                "JWT_SECRET_KEY appears to contain a repeating pattern. "
                "This may indicate a weak secret. Use a cryptographically random key."
            )


# Validate entropy (warn but don't block startup)
_validate_jwt_secret_entropy(JWT_SECRET_KEY)

JWT_ALGORITHM = os.getenv("JWT_ALGORITHM", "HS256")
JWT_ACCESS_TOKEN_EXPIRE_MINUTES = int(
    os.getenv("JWT_ACCESS_TOKEN_EXPIRE_MINUTES", "60")
)
JWT_REFRESH_TOKEN_EXPIRE_DAYS = int(os.getenv("JWT_REFRESH_TOKEN_EXPIRE_DAYS", "30"))


def _utcnow() -> datetime:
    # Use timezone-aware UTC consistently for DB timestamps and comparisons.
    from datetime import timezone

    return datetime.now(timezone.utc)


def _as_utc_aware(dt: datetime) -> datetime:
    """
    Normalize datetimes to timezone-aware UTC for safe comparisons.
    Some older rows may be stored as naive values; treat those as UTC.
    """
    from datetime import timezone

    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _auth_block_reason(user: "models.User") -> str | None:
    """Return "deactivated"/"banned" if the user may not authenticate, else None.

    Single source of truth for the eligibility rules, so the raising HTTP check
    and the non-raising boolean (used off the request path, e.g. MQTT player
    auth) can never diverge. Compares banned_until as tz-aware UTC and treats
    the permanent-ban sentinel (a far-future datetime) as banned.
    """
    if user.deactivated:
        return "deactivated"
    if user.banned_until is not None and _as_utc_aware(user.banned_until) > _utcnow():
        return "banned"
    return None


def user_can_authenticate(user: "models.User") -> bool:
    """Non-raising eligibility check (for contexts without an HTTP response,
    such as the MQTT player-auth path)."""
    return _auth_block_reason(user) is None


def check_user_can_authenticate(
    user: "models.User", http_status: int = status.HTTP_403_FORBIDDEN
) -> None:
    """
    Check if a user is allowed to authenticate.
    Raises AppError (account_banned / account_deactivated) if not.

    This function should be called during login, token refresh, and any other
    authentication flow to ensure consistent authorization checks.

    403 by default, not 401: the app answers every 401 with refresh-and-retry,
    so a 401 never reached the screen as itself (docs/localized-text/ D4).
    The player-token path passes 401 to keep the firmware contract unchanged.
    """
    reason = _auth_block_reason(user)
    if reason == "deactivated":
        raise AppError(
            ErrorCode.account_deactivated, "Account deactivated", http_status
        )

    if reason == "banned":
        permanent = _as_utc_aware(user.banned_until) >= models.PERMANENT_BAN_UNTIL
        raise AppError(
            ErrorCode.account_banned,
            "Account banned",
            http_status,
            details={
                "banned_until": (
                    None if permanent else _as_utc_aware(user.banned_until).isoformat()
                ),
                "permanent": permanent,
            },
        )


def create_access_token(
    user: "models.User", expires_in_seconds: int | None = None
) -> str:
    """
    Create a JWT access token for a user.

    Claims:
      - ``sub``: the user's stable public id (``public_sqid``) — the standard
        subject claim, resolvable via the public read endpoints.
      - ``roles``: the user's roles, so a client can gate UI without a 2nd call.
      - ``user_id``: the legacy claim (the ``user_key`` UUID). Still emitted
        during the migration window so in-flight tokens and pre-cutover clients
        keep resolving (``get_current_user`` reads ``sub`` first, then falls back
        to ``user_id``). Drop it once all clients read ``sub``.
    """
    if expires_in_seconds is None:
        expires_in_seconds = JWT_ACCESS_TOKEN_EXPIRE_MINUTES * 60

    from datetime import timezone

    now = datetime.now(timezone.utc).replace(tzinfo=None)
    payload: dict = {
        "exp": now + timedelta(seconds=expires_in_seconds),
        "iat": now,
        "type": "access",
        "roles": list(user.roles or ["user"]),
        # Transitional legacy claim (see docstring).
        "user_id": str(user.user_key),
    }
    # public_sqid is assigned just after insert; it should always be present for
    # real users (signup sets it; a backfill migration covers legacy rows).
    if user.public_sqid:
        payload["sub"] = user.public_sqid

    return jwt.encode(payload, JWT_SECRET_KEY, algorithm=JWT_ALGORITHM)


def create_refresh_token(
    user_key: uuid.UUID, db: Session, expires_in_days: int | None = None
) -> str:
    """
    Create a refresh token for a user and store it in the database.

    Args:
        user_key: The user's UUID (user_key field)
        db: Database session
        expires_in_days: Token expiration in days
    """
    if expires_in_days is None:
        expires_in_days = JWT_REFRESH_TOKEN_EXPIRE_DAYS

    # Look up user to get integer ID
    from . import models

    user = (
        db.query(models.User)
        .filter(models.User.user_key == user_key)
        .execution_options(include_reserved=True)
        .first()
    )
    if not user:
        raise ValueError(f"User not found with user_key: {user_key}")

    # Generate secure random token
    token = secrets.token_urlsafe(32)
    # Hash the token for secure database storage
    token_hash = hashlib.sha256(token.encode()).hexdigest()

    expires_at = _utcnow() + timedelta(days=expires_in_days)

    # Store in database
    refresh_token = models.RefreshToken(
        user_id=user.id, token_hash=token_hash, expires_at=expires_at  # Use integer id
    )
    db.add(refresh_token)
    db.commit()

    return token


def verify_refresh_token(token: str, db: Session) -> models.User | None:
    """
    Verify a refresh token and return the associated user.
    """
    from . import models

    # Hash the incoming token to compare with stored hash
    token_hash = hashlib.sha256(token.encode()).hexdigest()

    refresh_token = (
        db.query(models.RefreshToken)
        .filter(
            models.RefreshToken.token_hash == token_hash,
            models.RefreshToken.expires_at > _utcnow(),
            models.RefreshToken.revoked == False,
        )
        .first()
    )

    if not refresh_token:
        return None

    return refresh_token.user


def revoke_refresh_token(token: str, db: Session) -> bool:
    """
    Revoke a refresh token.
    """
    from . import models

    # Hash the incoming token to compare with stored hash
    token_hash = hashlib.sha256(token.encode()).hexdigest()

    refresh_token = (
        db.query(models.RefreshToken)
        .filter(models.RefreshToken.token_hash == token_hash)
        .first()
    )

    if refresh_token:
        refresh_token.revoked = True
        db.commit()
        return True

    return False


def mark_refresh_token_rotated(
    token: str, db: Session, grace_seconds: int = 60
) -> None:
    """
    Mark a refresh token as rotated with a grace period.

    Instead of immediately revoking the token, we shorten its expiry to allow
    a grace period. This handles race conditions where:
    - Two browser tabs try to refresh simultaneously
    - Network issues cause the response to be lost
    - The browser closes before localStorage is updated

    The token remains valid for grace_seconds after rotation, giving the client
    time to retry if the first response was lost.

    Args:
        token: The raw refresh token string
        db: Database session
        grace_seconds: How long the old token remains valid (default 60s)
    """
    from . import models

    token_hash = hashlib.sha256(token.encode()).hexdigest()

    refresh_token = (
        db.query(models.RefreshToken)
        .filter(models.RefreshToken.token_hash == token_hash)
        .first()
    )

    if refresh_token and not refresh_token.revoked:
        # Set a grace period - token will be invalid after this time
        grace_expiry = _utcnow() + timedelta(seconds=grace_seconds)
        # Use the earlier of existing expiry or grace expiry
        current_expiry = _as_utc_aware(refresh_token.expires_at)
        grace_expiry = _as_utc_aware(grace_expiry)
        if current_expiry > grace_expiry:
            refresh_token.expires_at = grace_expiry
        db.commit()


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> models.User:
    """
    Get current authenticated user from Bearer token.
    """
    from . import models

    if not credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        # Decode and verify JWT
        payload = jwt.decode(
            credentials.credentials, JWT_SECRET_KEY, algorithms=[JWT_ALGORITHM]
        )

        # Resolve the subject. Prefer the standard `sub` claim (public_sqid);
        # fall back to the legacy `user_id` claim (user_key UUID) for tokens
        # issued before the cutover. One of the two must be present.
        sub = payload.get("sub")
        legacy_user_id = payload.get("user_id")
        if not sub and not legacy_user_id:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid token: missing subject",
            )

        # A reserved account is hidden from ordinary queries (app/reserved.py);
        # resolving the caller is one of the places that must see it.
        user = None
        if sub:
            user = (
                db.query(models.User)
                .filter(models.User.public_sqid == sub)
                .execution_options(include_reserved=True)
                .first()
            )
        if user is None and legacy_user_id:
            user_key = uuid.UUID(legacy_user_id)
            user = (
                db.query(models.User)
                .filter(models.User.user_key == user_key)
                .execution_options(include_reserved=True)
                .first()
            )

        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found"
            )

        # Check if user is allowed to authenticate
        check_user_can_authenticate(user)

        from .reserved import enter_as

        enter_as(user, db)

        return user

    except jwt.ExpiredSignatureError:
        raise AppError(
            ErrorCode.token_expired, "Token expired", status.HTTP_401_UNAUTHORIZED
        )
    except jwt.InvalidTokenError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token"
        )
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid user ID in token"
        )


def get_current_player(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> models.Player:
    """
    Authenticate a player device from its ``Authorization: Bearer`` token.

    The HTTPS counterpart to the MQTT broker's certificate auth: the opaque
    device token resolves to a registered ``Player`` whose owner is allowed to
    authenticate (not banned/deactivated). Mirrors the
    ``mqtt.player_requests._authenticate_player`` checks. Repeated failures are
    rate limited per client IP to slow brute-force attempts.
    """
    from .services import player_tokens
    from .services.rate_limit import check_rate_limit

    def _fail() -> None:
        ip = get_client_ip(request)
        allowed, _ = check_rate_limit(
            f"ratelimit:player_auth_fail:{ip}", limit=60, window_seconds=3600
        )
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed authentication attempts. Try again later.",
            )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing player token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not credentials:
        _fail()

    player = player_tokens.resolve_player(db, credentials.credentials)
    if (
        player is None
        or player.registration_status != "registered"
        or player.owner is None
    ):
        _fail()

    # Block banned/deactivated owners, consistent with user authentication
    # (but still 401 here: the player-facing contract predates the 403 codes).
    check_user_can_authenticate(player.owner, status.HTTP_401_UNAUTHORIZED)

    return player


async def get_current_user_optional(
    credentials: HTTPAuthorizationCredentials | None = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> models.User | None:
    """
    Get current user if authenticated, None otherwise.

    Used for endpoints that work differently for authenticated vs anonymous users.
    """
    if credentials is None:
        return None

    try:
        return await get_current_user(credentials, db)
    except HTTPException:
        return None


def forbidden_role(required: str) -> AppError:
    """403 `forbidden_role` for a caller lacking `required` ("moderator"/"owner")."""
    message = (
        "Owner role required"
        if required == "owner"
        else "Moderator or owner role required"
    )
    return AppError(
        ErrorCode.forbidden_role,
        message,
        status.HTTP_403_FORBIDDEN,
        details={"required": required},
    )


def not_owner(
    message: str = "You don't have permission to access this resource",
) -> AppError:
    """403 `not_owner`: the caller does not own the resource (and isn't a mod)."""
    return AppError(ErrorCode.not_owner, message, status.HTTP_403_FORBIDDEN)


def require_moderator(user: models.User = Depends(get_current_user)) -> models.User:
    """
    Require that the current user has moderator or owner role.
    """
    if "moderator" not in user.roles and "owner" not in user.roles:
        raise forbidden_role("moderator")
    return user


def require_owner(user: models.User = Depends(get_current_user)) -> models.User:
    """
    Require that the current user has owner role.
    """
    if "owner" not in user.roles:
        raise forbidden_role("owner")
    return user


def is_owner(user: models.User) -> bool:
    """
    Check if a user is the site owner.
    """
    return "owner" in user.roles


def ensure_not_owner_self(user: models.User, actor: models.User) -> None:
    """
    Ensure the actor is not trying to modify their own owner status.

    Raises 403 Forbidden if trying to modify own owner role.
    """
    if is_owner(user) and user.id == actor.id:
        raise AppError(
            ErrorCode.owner_protected,
            "You cannot modify your own owner status",
            status.HTTP_403_FORBIDDEN,
        )


def ensure_not_owner(user: models.User) -> None:
    """
    Ensure the target user is not the owner.

    Raises 403 Forbidden if trying to modify owner.
    """
    if is_owner(user):
        raise AppError(
            ErrorCode.owner_protected,
            "Cannot modify owner role",
            status.HTTP_403_FORBIDDEN,
        )


def ensure_authenticated_user(user: models.User, db: Session) -> None:
    """
    Ensure the user is authenticated (has at least one auth identity).

    Raises 400 Bad Request if user is not authenticated.
    """
    from .services.auth_identities import get_user_identities

    identities = get_user_identities(db, user.id)
    if not identities:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only authenticated users can be promoted to moderator",
        )


def check_ownership(resource_owner_id: int, current_user: models.User) -> bool:
    """
    Check if the current user owns a resource.

    Returns True if:
    - User owns the resource, OR
    - User is a moderator/owner
    """
    if resource_owner_id == current_user.id:
        return True

    if "moderator" in current_user.roles or "owner" in current_user.roles:
        return True

    return False


def require_ownership(resource_owner_id: int, current_user: models.User) -> None:
    """
    Require that the current user owns a resource or is a moderator.

    Raises 403 Forbidden if not authorized.
    """
    if not check_ownership(resource_owner_id, current_user):
        raise not_owner()


# ============================================================================
# ANONYMOUS USER SUPPORT
# ============================================================================


@dataclass
class AnonymousUser:
    """Represents an anonymous user identified by IP address."""

    ip: str
    guest_name: str

    @property
    def id(self) -> None:
        """Anonymous users have no user ID."""
        return None

    @property
    def is_authenticated(self) -> bool:
        """Anonymous users are not authenticated."""
        return False


# Canonical client-IP extraction lives in utils/client_ip.py (D23b);
# re-exported here because many modules import it from app.auth.
from .utils.client_ip import get_client_ip, get_trusted_client_ip  # noqa: E402,F401


def generate_guest_name(ip: str) -> str:
    """
    Generate a deterministic guest name from an IP address.

    Uses SHA256 hash to create a short, consistent identifier.
    Format: Guest_abc123
    """
    # Hash the IP address
    hash_digest = hashlib.sha256(ip.encode()).hexdigest()

    # Take first 6 characters for a short identifier
    short_hash = hash_digest[:6]

    return f"Guest_{short_hash}"


async def get_current_user_or_anonymous(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> models.User | AnonymousUser:
    """
    Get current authenticated user or create an anonymous user representation.

    Returns:
        - User object if authenticated
        - AnonymousUser object if not authenticated (with IP and generated name)
    """
    # Try to get authenticated user
    if credentials:
        try:
            user = await get_current_user(credentials, db)
            return user
        except HTTPException:
            # Authentication failed, treat as anonymous
            pass

    # Create anonymous user representation
    ip = get_client_ip(request)
    guest_name = generate_guest_name(ip)

    return AnonymousUser(ip=ip, guest_name=guest_name)


# ============================================================================
# COOKIE CONFIGURATION
# ============================================================================


def get_cookie_config(request: Request | None = None) -> dict[str, any]:
    """
    Get cookie configuration from environment variables.

    Environment variables:
    - COOKIE_SECURE: Set to 'true' for HTTPS-only cookies (default: auto-detect from request)
    - COOKIE_DOMAIN: Cookie domain (default: '.makapix.club' for subdomain support)
    - COOKIE_SAMESITE: SameSite attribute (default: 'lax')

    Returns dict with cookie settings for use with response.set_cookie()
    """
    # Determine if we're in production (HTTPS)
    secure_env = os.getenv("COOKIE_SECURE", "").lower()
    if secure_env == "true":
        secure = True
    elif secure_env == "false":
        secure = False
    else:
        # Auto-detect from request if available
        if request:
            # Check if request is HTTPS (production)
            secure = (
                request.url.scheme == "https"
                or request.headers.get("x-forwarded-proto") == "https"
            )
        else:
            # Default to True for production safety
            secure = True

    # Get domain from environment, or auto-detect from request
    domain_env = os.getenv("COOKIE_DOMAIN", "")

    if domain_env:
        # Use explicitly configured domain
        # Empty string means omit domain (useful for localhost)
        domain = domain_env if domain_env.strip() else None
    elif request:
        # Auto-detect domain from request
        host = request.headers.get("host", "")
        # Remove port if present (e.g., "localhost:3000" -> "localhost")
        hostname = host.split(":")[0] if ":" in host else host

        # For localhost/127.0.0.1, don't set domain attribute (browsers reject domain on localhost)
        if hostname in ("localhost", "127.0.0.1") or hostname.startswith("localhost"):
            domain = None  # Omit domain attribute for localhost
        elif "." in hostname:
            # For production domains, use dot prefix for subdomain support
            # Extract base domain (e.g., "www.makapix.club" -> ".makapix.club")
            parts = hostname.split(".")
            if len(parts) >= 2:
                domain = "." + ".".join(
                    parts[-2:]
                )  # Last two parts (e.g., "makapix.club")
            else:
                domain = None
        else:
            # Single-word hostname without dots - likely localhost variant
            domain = None
    else:
        # Default to env var or None (when no request available)
        # Each environment should set COOKIE_DOMAIN appropriately
        domain = os.getenv("COOKIE_DOMAIN")

    # Get SameSite setting (default to 'lax' for CSRF protection)
    samesite = os.getenv("COOKIE_SAMESITE", "lax").lower()
    if samesite not in ["strict", "lax", "none"]:
        samesite = "lax"

    cookie_config = {
        "httponly": True,
        "secure": secure,
        "samesite": samesite,
        "path": "/",
        "max_age": JWT_REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60,  # 30 days in seconds
    }

    # Only set domain if it's not None (None means omit the attribute, which works for localhost)
    if domain is not None:
        cookie_config["domain"] = domain

    return cookie_config


def set_refresh_token_cookie(
    response: Response, refresh_token: str, request: Request | None = None
) -> None:
    """
    Set refresh token as HttpOnly cookie.

    Args:
        response: FastAPI Response object
        refresh_token: The refresh token string to store
        request: Optional Request object for auto-detecting HTTPS
    """
    cookie_config = get_cookie_config(request)
    response.set_cookie(key="refresh_token", value=refresh_token, **cookie_config)


def clear_refresh_token_cookie(
    response: Response, request: Request | None = None
) -> None:
    """
    Clear refresh token cookie.

    Args:
        response: FastAPI Response object
        request: Optional Request object for auto-detecting domain
    """
    cookie_config = get_cookie_config(request)
    delete_kwargs = {
        "key": "refresh_token",
        "path": cookie_config["path"],
    }
    # Only include domain if it was set (None means omit, which works for localhost)
    if "domain" in cookie_config:
        delete_kwargs["domain"] = cookie_config["domain"]

    response.delete_cookie(**delete_kwargs)
