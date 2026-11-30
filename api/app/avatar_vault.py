"""Avatar image storage utility.

Avatars are stored in a sub-vault inside the regular vault under avatar/
using a hash-based folder structure derived from the avatar UUID.

We intentionally store the raw bytes as-uploaded (no re-encoding) so that
animated GIF/WEBP avatars remain animated.

Unlike artwork, avatars have no stored shard column — the stored
``users.avatar_url`` is the reference, and filesystem paths are derived from
the UUID at call time (``vault.compute_storage_shard``).
"""

from __future__ import annotations

import hashlib
import logging
import os
from pathlib import Path
from uuid import UUID

from fastapi import status

from .errors import AppError, ErrorCode
from .settings import vault_public_base_url
from .vault import compute_storage_shard, write_file_atomic

logger = logging.getLogger(__name__)

# Maximum avatar file size: 5 MB
MAX_AVATAR_SIZE_BYTES = 5 * 1024 * 1024

# Allowed image MIME types (avatars)
ALLOWED_MIME_TYPES: dict[str, str] = {
    "image/png": ".png",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
}

# details.allowed for image_format_unsupported
ALLOWED_FORMATS = ["png", "jpeg", "gif", "webp"]


class AvatarRejected(AppError, ValueError):
    """An AppError that stays a ValueError for non-HTTP callers."""


def get_vault_location() -> Path:
    """Get the vault location from environment variable."""
    vault_path = os.environ.get("VAULT_LOCATION")
    if not vault_path:
        raise ValueError("VAULT_LOCATION environment variable is not set")
    return Path(vault_path)


def get_avatar_vault_location() -> Path:
    """Get the avatar sub-vault location."""
    return get_vault_location() / "avatar"


def hash_avatar_id(avatar_id: UUID) -> str:
    """Hash the avatar UUID using SHA256 for folder structure derivation."""
    return hashlib.sha256(str(avatar_id).encode()).hexdigest()


def get_avatar_folder_path(avatar_id: UUID) -> Path:
    """
    Get the folder path for an avatar.
    """
    return get_avatar_vault_location() / compute_storage_shard(avatar_id)


def _avatar_file_path(avatar_id: UUID, extension: str) -> Path:
    """The avatar's file path in the vault."""
    ext = extension.lower() if extension.startswith(".") else f".{extension.lower()}"
    return get_avatar_folder_path(avatar_id) / f"{avatar_id}{ext}"


def save_avatar_image(avatar_id: UUID, file_content: bytes, mime_type: str) -> Path:
    """
    Save an avatar image to the vault.

    Args:
        avatar_id: The UUID of the avatar image
        file_content: Raw bytes (stored as-is, preserving animation)
        mime_type: Content type (image/png, image/jpeg, image/gif, image/webp)
    """
    mime_type_lower = (mime_type or "").lower()
    if mime_type_lower == "image/jpg":
        mime_type_lower = "image/jpeg"

    if mime_type_lower not in ALLOWED_MIME_TYPES:
        raise AvatarRejected(
            ErrorCode.image_format_unsupported,
            "Invalid image format. Allowed formats: PNG, JPEG, GIF, WebP",
            status.HTTP_400_BAD_REQUEST,
            details={"allowed": ALLOWED_FORMATS},
        )

    if len(file_content) > MAX_AVATAR_SIZE_BYTES:
        max_mb = MAX_AVATAR_SIZE_BYTES / (1024 * 1024)
        actual_mb = len(file_content) / (1024 * 1024)
        raise AvatarRejected(
            ErrorCode.file_too_large,
            f"File size ({actual_mb:.2f} MB) exceeds maximum of {max_mb} MB",
            413,
            details={"max_bytes": MAX_AVATAR_SIZE_BYTES},
        )

    extension = ALLOWED_MIME_TYPES[mime_type_lower]
    file_path = _avatar_file_path(avatar_id, extension)

    write_file_atomic(file_path, file_content)
    logger.info(f"Saved avatar {avatar_id} to {file_path}")

    return file_path


def get_avatar_url(avatar_id: UUID, extension: str) -> str:
    """
    Get the public URL for an avatar image.

    Returns an absolute URL on the Caddy vault subdomain
    (e.g. https://vault.makapix.club/avatar/<...>); VAULT_PUBLIC_BASE_URL
    is required.
    """
    ext = extension.lower() if extension.startswith(".") else f".{extension.lower()}"
    prefix = vault_public_base_url()
    shard = compute_storage_shard(avatar_id)
    return f"{prefix}/avatar/{shard}/{avatar_id}{ext}"


def try_delete_avatar_by_public_url(avatar_url: str | None) -> bool:
    """
    Best-effort delete of an avatar file referenced by its public URL.

    Accepts vault-subdomain URLs (stored avatar_url values are always
    absolute). The file path is derived from the UUID in the URL, never
    taken from the URL's own directory components.

    Returns True if the file was deleted.
    """
    if not avatar_url:
        return False

    try:
        from urllib.parse import urlparse

        # Normalize an absolute URL to just its path.
        path = urlparse(avatar_url).path if "://" in avatar_url else avatar_url
        if not path.startswith("/avatar/"):
            return False

        # Path parts: ["avatar", <shard a>, <shard b>, filename]
        parts = [p for p in path.split("/") if p]
        if len(parts) != 4:
            return False

        filename = parts[-1]
        if "." not in filename:
            return False

        uuid_str, ext = filename.rsplit(".", 1)
        avatar_id = UUID(uuid_str)

        try:
            _avatar_file_path(avatar_id, f".{ext}").unlink()
            return True
        except FileNotFoundError:
            return False
    except Exception as e:
        logger.warning(f"Failed to delete avatar for url={avatar_url}: {e}")
        return False
