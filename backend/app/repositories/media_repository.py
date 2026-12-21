"""S3 presigned POST/GET media repository.

Object keys are strictly server-generated under `menu/<restaurant_id>/<uuid>.<ext>`
to match docs/API_CONTRACTS.md, infra/iam-policy.json (`.../menu/*`), and seed data.
Zero hardcoded credentials; delegates to lazy regional SigV4 S3 client in extensions.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from botocore.exceptions import BotoCoreError, ClientError
from flask import current_app

from app.exceptions import ServiceUnavailableError, ValidationAppError
from app.extensions import get_s3_client

MEDIA_KEY_PREFIX = "menu/"

ALLOWED_IMAGE_CONTENT_TYPES: dict[str, str] = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}


def _get_configured_bucket() -> str | None:
    raw = current_app.config.get("S3_MEDIA_BUCKET")
    bucket = raw.strip() if isinstance(raw, str) else ""
    return bucket or None


def _is_safe_media_key(object_key: str) -> bool:
    return (
        object_key.startswith(MEDIA_KEY_PREFIX)
        and ".." not in object_key
        and "\\" not in object_key
    )


class MediaRepository:
    """Generates least-privilege presigned S3 upload/download payloads."""

    def create_presigned_post(
        self,
        *,
        restaurant_id: str,
        content_type: str,
        file_size: int | None = None,
    ) -> dict[str, Any]:
        bucket = _get_configured_bucket()
        if not bucket:
            raise ServiceUnavailableError("S3 media storage is not configured.")

        normalized_mime = content_type.strip().lower()
        ext = ALLOWED_IMAGE_CONTENT_TYPES.get(normalized_mime)
        if not ext:
            raise ValidationAppError(
                "Unsupported image content_type. Allowed: image/jpeg, image/png, image/webp."
            )

        max_bytes = int(current_app.config.get("S3_MAX_UPLOAD_BYTES", 5 * 1024 * 1024))
        if file_size is not None and (file_size < 1 or file_size > max_bytes):
            raise ValidationAppError(
                f"file_size must be between 1 and {max_bytes} bytes."
            )

        expires_in = int(current_app.config.get("S3_PRESIGN_EXPIRES_SECONDS", 300))
        object_key = f"{MEDIA_KEY_PREFIX}{restaurant_id}/{uuid4().hex}.{ext}"

        try:
            presigned = get_s3_client().generate_presigned_post(
                Bucket=bucket,
                Key=object_key,
                Fields={"Content-Type": normalized_mime},
                Conditions=[
                    {"Content-Type": normalized_mime},
                    ["content-length-range", 1, max_bytes],
                ],
                ExpiresIn=expires_in,
            )
        except (BotoCoreError, ClientError) as exc:
            current_app.logger.error("S3 generate_presigned_post failed: %s", type(exc).__name__)
            raise ServiceUnavailableError("Media upload service temporarily unavailable.") from exc

        return {
            "url": presigned["url"],
            "fields": presigned["fields"],
            "object_key": object_key,
            "content_type": normalized_mime,
            "max_bytes": max_bytes,
            "expires_in": expires_in,
        }

    def create_presigned_get_url(self, object_key: str | None) -> str | None:
        if not object_key or not _is_safe_media_key(object_key):
            return None

        bucket = _get_configured_bucket()
        if not bucket:
            return None

        expires_in = int(current_app.config.get("S3_PRESIGN_GET_EXPIRES_SECONDS", 900))
        try:
            return get_s3_client().generate_presigned_url(
                "get_object",
                Params={"Bucket": bucket, "Key": object_key},
                ExpiresIn=expires_in,
            )
        except (BotoCoreError, ClientError) as exc:
            current_app.logger.warning("S3 generate_presigned_url failed: %s", type(exc).__name__)
            return None


media_repository = MediaRepository()
