"""Standardized error envelope and stable error codes for the v1 API.

Every non-2xx response from the **app-facing v1 API** is serialized as:

    { "error": { "code": "<stable_code>", "message": "...", "details": {...}? } }

`AppError` is the preferred way to raise a client-handled error with a stable,
machine-readable code. Plain `HTTPException`s still work: the global handler maps
them to a generic code derived from the HTTP status, so existing routers keep
functioning while we migrate the enumerated client-handled sites to `AppError`.

Scope: the envelope is applied only to `/v1/*` paths. Non-versioned surfaces
(hardware players, relay, pmd/umd, legacy redirects) keep FastAPI's default
`{"detail": ...}` shape, with the same stable `code` (and `details`, when
present) added beside `detail` (docs/localized-text/ D2) so app clients can
branch on it without the envelope. The player RPC
router emits its own `{request_id, success, error, error_code}` envelope directly
and is unaffected.
"""

from __future__ import annotations

from enum import StrEnum
from typing import Any

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


class ErrorCode(StrEnum):
    """Stable, machine-readable error codes. Documented in the OpenAPI schema.

    Add new codes here (never reuse a removed name) so clients can branch on them
    without parsing human-readable messages.
    """

    # --- Generic ---
    validation_error = "validation_error"
    bad_request = "bad_request"
    unauthorized = "unauthorized"
    forbidden = "forbidden"
    not_found = "not_found"
    conflict = "conflict"
    rate_limited = "rate_limited"
    internal_error = "internal_error"

    # --- Auth / account ---
    email_not_verified = "email_not_verified"
    weak_password = "weak_password"
    token_expired = "token_expired"
    token_invalid = "token_invalid"
    account_banned = "account_banned"
    account_deactivated = "account_deactivated"
    # Password grant: wrong email or password (docs/localized-text/)
    invalid_credentials = "invalid_credentials"
    email_taken = "email_taken"
    # Registration retried for an email whose account awaits verification
    pending_verification = "pending_verification"
    apple_email_missing = "apple_email_missing"
    password_login_unsupported = "password_login_unsupported"
    current_password_incorrect = "current_password_incorrect"
    # Cannot unlink the user's only remaining sign-in method
    last_auth_method = "last_auth_method"
    # GitHub OAuth (native redirect `error_code=`; see routers/auth.py)
    oauth_state_invalid = "oauth_state_invalid"
    github_failed = "github_failed"
    # details.reason: empty|too_short|too_long|bad_edge|bad_char|no_alnum|
    # too_many_marks
    handle_invalid = "handle_invalid"
    # Sign in with Apple: identity-token verification failed
    # (docs/apple-signin/API-CONTRACT.md)
    apple_token_invalid = "apple_token_invalid"
    # Restore credential / WebAuthn (docs/zero-tap-signin/): assertion or
    # registration failed verification
    restore_credential_invalid = "restore_credential_invalid"
    # No stored credential matches the assertion — the app treats this as an
    # ordinary signed-out start, not an error
    restore_credential_unknown = "restore_credential_unknown"
    forbidden_role = "forbidden_role"
    not_owner = "not_owner"
    handle_taken = "handle_taken"

    # --- Content / upload ---
    artwork_duplicate = "artwork_duplicate"
    dimensions_invalid = "dimensions_invalid"
    file_too_large = "file_too_large"
    quota_exceeded = "quota_exceeded"
    image_empty = "image_empty"
    image_format_unsupported = "image_format_unsupported"
    image_invalid = "image_invalid"
    # Vault disk full (507) / temporarily unreachable (503)
    storage_full = "storage_full"
    storage_unavailable = "storage_unavailable"
    artwork_unchanged = "artwork_unchanged"
    post_has_no_artwork = "post_has_no_artwork"
    # The artwork may not be used as a profile banner (docs/profile-banner/)
    banner_post_not_eligible = "banner_post_not_eligible"
    mkpx_not_attached = "mkpx_not_attached"
    format_not_available = "format_not_available"
    post_deleted = "post_deleted"
    post_not_visible = "post_not_visible"
    mod_hashtags_limit = "mod_hashtags_limit"
    hashtag_too_long = "hashtag_too_long"

    # --- Not found (specific) ---
    post_not_found = "post_not_found"
    post_already_public = "post_already_public"  # decline of an approved post
    report_already_resolved = "report_already_resolved"
    user_not_found = "user_not_found"
    comment_not_found = "comment_not_found"
    player_not_found = "player_not_found"

    # --- Comments ---
    comment_profanity = "comment_profanity"
    comment_cap_reached = "comment_cap_reached"
    parent_comment_not_found = "parent_comment_not_found"
    comment_not_deleted = "comment_not_deleted"
    reaction_cap_reached = "reaction_cap_reached"
    comment_too_deep = "comment_too_deep"
    # .mkpx layers-file attachments (docs/mkpx-upload/API-CONTRACT.md §3)
    mkpx_invalid = "mkpx_invalid"
    mkpx_too_large = "mkpx_too_large"

    # --- Provenance & lineage (docs/artwork-provenance/PLAN.md §5) ---
    invalid_creation_method = "invalid_creation_method"
    invalid_source_details = "invalid_source_details"
    # Declared parent sqid doesn't resolve to an existing artwork post
    parent_not_found = "parent_not_found"
    # Declared parent exists but is not Remixable (details name the sqid)
    remix_not_allowed = "remix_not_allowed"
    too_many_parents = "too_many_parents"
    # Declared parent is the child itself or one of its descendants
    lineage_cycle = "lineage_cycle"
    # remixable=true requested on a NoDerivatives-licensed post (L5)
    remixable_conflicts_with_license = "remixable_conflicts_with_license"
    # .mkpx download refused: post is not Remixable and requester isn't owner/mod
    not_remixable = "not_remixable"

    # --- UGC safety (docs/ugc-safety/API-CONTRACT.md) ---
    # Interaction refused because a block exists between the two users (D11/D20)
    blocked = "blocked"
    # Per-user block cap exceeded (D19)
    block_cap_reached = "block_cap_reached"

    # --- Players (unversioned /player surfaces; code rides beside `detail`) ---
    player_limit_reached = "player_limit_reached"
    registration_code_invalid = "registration_code_invalid"
    player_already_registered = "player_already_registered"
    # Player lacks the capability for an optional command (details.feature)
    unsupported_command = "unsupported_command"
    # Command value outside the player's advertised range/values
    invalid_value = "invalid_value"

    # --- Moderation (pmd/umd) ---
    owner_protected = "owner_protected"
    posts_not_owned = "posts_not_owned"
    bdr_daily_limit = "bdr_daily_limit"
    bdr_not_ready = "bdr_not_ready"
    bdr_expired = "bdr_expired"
    bdr_not_found = "bdr_not_found"


# Fallback: HTTP status -> generic ErrorCode for plain HTTPExceptions raised
# without a structured detail. Anything unmapped becomes internal_error.
_STATUS_TO_CODE: dict[int, ErrorCode] = {
    status.HTTP_400_BAD_REQUEST: ErrorCode.bad_request,
    status.HTTP_401_UNAUTHORIZED: ErrorCode.unauthorized,
    status.HTTP_403_FORBIDDEN: ErrorCode.forbidden,
    status.HTTP_404_NOT_FOUND: ErrorCode.not_found,
    status.HTTP_405_METHOD_NOT_ALLOWED: ErrorCode.bad_request,
    status.HTTP_409_CONFLICT: ErrorCode.conflict,
    413: ErrorCode.file_too_large,  # Payload Too Large (constant renamed upstream)
    422: ErrorCode.validation_error,  # Unprocessable (constant renamed upstream)
    status.HTTP_429_TOO_MANY_REQUESTS: ErrorCode.rate_limited,
}
_DEFAULT_CODE = ErrorCode.internal_error


class AppError(HTTPException):
    """Raise to return a stable, machine-readable error envelope.

    Example::

        raise AppError(
            ErrorCode.handle_taken,
            "That handle is already taken.",
            status.HTTP_409_CONFLICT,
            details={"handle": handle},
        )
    """

    def __init__(
        self,
        code: ErrorCode,
        message: str,
        http_status: int = status.HTTP_400_BAD_REQUEST,
        details: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        # An HTTPException subclass, so code that catches HTTPException (optional
        # auth, the OAuth callback) treats an AppError exactly like before.
        super().__init__(status_code=http_status, detail=message, headers=headers)
        self.code = code
        self.message = message
        self.http_status = http_status
        self.details = details
        self.headers = headers


def _envelope(
    code: ErrorCode | str, message: str, details: dict[str, Any] | None
) -> dict[str, Any]:
    err: dict[str, Any] = {"code": str(code), "message": message}
    if details:
        err["details"] = details
    return {"error": err}


def error_response(
    code: ErrorCode | str,
    message: str,
    http_status: int,
    details: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    """Build the standard `{ "error": { ... } }` JSON response."""
    return JSONResponse(
        status_code=http_status,
        content=_envelope(code, message, details),
        headers=headers,
    )


def _legacy(
    detail: Any, code: ErrorCode | str, details: dict[str, Any] | None
) -> dict[str, Any]:
    """Non-v1 shape: FastAPI's `detail`, plus the stable `code` beside it."""
    body: dict[str, Any] = {"detail": detail, "code": str(code)}
    if details:
        body["details"] = details
    return body


def _is_v1(request: Request) -> bool:
    """True for app-facing v1 paths. Non-v1 surfaces keep the legacy shape."""
    path = request.url.path
    return path.startswith("/v1/") or path == "/v1"


def register_exception_handlers(app: FastAPI) -> None:
    """Install the v1 error-envelope handlers on the FastAPI app.

    For non-v1 paths the handlers reproduce FastAPI's default behavior so the
    hardware/player and legacy contracts are unchanged.
    """

    @app.exception_handler(AppError)
    async def _handle_app_error(request: Request, exc: AppError) -> JSONResponse:
        if not _is_v1(request):
            # During the transition, legacy root callers (web) keep the default
            # shape so raising AppError in shared code is safe before web moves.
            return JSONResponse(
                status_code=exc.http_status,
                content=_legacy(exc.message, exc.code, exc.details),
                headers=exc.headers,
            )
        return error_response(
            exc.code, exc.message, exc.http_status, exc.details, exc.headers
        )

    @app.exception_handler(StarletteHTTPException)
    async def _handle_http_exception(
        request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        headers = getattr(exc, "headers", None)
        detail = exc.detail
        if not _is_v1(request):
            # Preserve FastAPI's default shape for non-versioned surfaces.
            if isinstance(detail, dict) and "code" in detail:
                return JSONResponse(
                    status_code=exc.status_code,
                    content=_legacy(
                        detail.get("message") or "",
                        detail["code"],
                        detail.get("details"),
                    ),
                    headers=headers,
                )
            return JSONResponse(
                status_code=exc.status_code,
                content=_legacy(detail, _code_for_status(exc.status_code), None),
                headers=headers,
            )
        if isinstance(detail, dict) and "code" in detail:
            code = detail.get("code", _code_for_status(exc.status_code))
            message = detail.get("message") or ""
            details = detail.get("details")
        else:
            code = _code_for_status(exc.status_code)
            message = detail if isinstance(detail, str) else str(detail)
            details = None
        return error_response(code, message, exc.status_code, details, headers)

    @app.exception_handler(RequestValidationError)
    async def _handle_validation_error(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        # Count contract rejections on the view-registration door
        # (docs/artwork-views/ D15): the mobile app's channel:'artwork' 422
        # went unnoticed from launch until the 2026-08 audit precisely for
        # lack of this signal. check_view_ingestion_health alerts on > 0.
        route = request.scope.get("route")
        route_path = getattr(route, "path_format", "") or ""
        if route_path.endswith("/post/{id}/view"):
            from .services.view_metrics import incr_view_counter

            incr_view_counter("contract_rejected")

        errors = jsonable_encoder(exc.errors())
        if not _is_v1(request):
            return JSONResponse(
                status_code=422,
                content=_legacy(errors, ErrorCode.validation_error, None),
            )
        return error_response(
            ErrorCode.validation_error,
            "Request validation failed.",
            422,
            {"errors": errors},
        )


def _code_for_status(status_code: int) -> ErrorCode:
    return _STATUS_TO_CODE.get(status_code, _DEFAULT_CODE)
