#!/usr/bin/env python3
"""Owner-authenticated HTTP restaurant & menu importer.

Supports:
- `--dry-run`: local schema, price, uniqueness, and image-matching validation (zero HTTP calls).
- `"dev_only": true` guard: refused unless APP_ENV is 'development' or 'testing'.
- Idempotent upsert: logs in as RESTAURANT/ADMIN, checks GET /restaurants/mine by name,
  updates or creates the restaurant, and upserts menu items by deterministic `item_id`.
- Image matching: matches `cover.<ext>` (preferring `cover.webp`) and slugified dish names
  (`<slug>.<ext>`). Unmatched dishes keep `image_key: null` (text-only rows).
- `--local-images`: dev-only; copies matched image files into `frontend/public/images/<restaurant_id>/`
  and attaches `/images/<restaurant_id>/<filename>` pass-through keys instead of S3 presigned POST.

Zero DynamoDB scans, zero direct AWS SDK calls, zero hardcoded credentials.
"""

from __future__ import annotations

import argparse
import getpass
import json
import mimetypes
import os
import re
import shutil
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any
from uuid import uuid4

ALLOWED_MIME_TYPES = {"image/jpeg", "image/png", "image/webp"}
IMAGE_EXT_PRIORITY = (".webp", ".png", ".jpg", ".jpeg")
ALLOWED_DEV_ENVS = frozenset({"development", "testing"})

_RESTAURANT_API_FIELDS = (
    "name",
    "cuisine",
    "avg_prep_mins",
    "is_open",
    "delivery_radius_km",
    "packing_fee",
    "free_delivery_within_km",
    "free_item_threshold",
    "free_item_name",
    "opens_at",
    "closes_at",
)


def slugify(name: str) -> str:
    """Convert a dish name into a URL/file-safe lowercase hyphenated slug."""
    cleaned = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    return cleaned


def _strip_meta_keys(data: dict[str, Any]) -> dict[str, Any]:
    """Ignore documentation/metadata keys starting with '_' and 'dev_only'."""
    return {k: v for k, v in data.items() if not k.startswith("_") and k != "dev_only"}


def check_dev_only_guard(raw: dict[str, Any], app_env: str | None = None) -> None:
    """Refuse files marked `"dev_only": true` outside development/testing."""
    if raw.get("dev_only") is not True:
        return
    resolved_env = (app_env if app_env is not None else os.getenv("APP_ENV") or "").strip().lower()
    if resolved_env not in ALLOWED_DEV_ENVS:
        raise ValueError(
            f"Refusing to import dev_only menu file with APP_ENV={resolved_env!r}. "
            "Set APP_ENV=development (or testing) to allow dev_only imports."
        )


def _index_images(images_dir: Path | None) -> dict[str, Path]:
    """Index image files in `images_dir` by lowercase stem, preferring .webp."""
    if images_dir is None or not images_dir.is_dir():
        return {}
    indexed: dict[str, Path] = {}
    ext_rank = {ext: idx for idx, ext in enumerate(IMAGE_EXT_PRIORITY)}
    for entry in sorted(images_dir.iterdir()):
        if not entry.is_file():
            continue
        ext = entry.suffix.lower()
        if ext not in ext_rank:
            continue
        stem = entry.stem.lower()
        existing = indexed.get(stem)
        if existing is None or ext_rank[ext] < ext_rank[existing.suffix.lower()]:
            indexed[stem] = entry
    return indexed


def match_images(
    menu_entries: list[dict[str, Any]],
    images_dir: Path | None,
) -> tuple[Path | None, dict[str, Path | None], list[str]]:
    """Match `cover.webp` (or cover.<ext>) and `<slug>.<ext>` files against menu items."""
    index = _index_images(images_dir)
    cover_path = index.get("cover")
    matched: dict[str, Path | None] = {}
    unmatched_names: list[str] = []

    for item in menu_entries:
        item_id = str(item.get("item_id", ""))
        name = str(item.get("name", ""))
        explicit = item.get("image")
        found: Path | None = None
        if isinstance(explicit, str) and explicit.strip() and images_dir is not None:
            candidate = images_dir / explicit.strip()
            if candidate.is_file():
                found = candidate
        if found is None:
            found = index.get(slugify(name))
        matched[item_id] = found
        if found is None:
            unmatched_names.append(name)

    return cover_path, matched, unmatched_names


def _is_valid_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def validate_import_data(
    raw: dict[str, Any],
    images_dir: Path | None = None,
) -> dict[str, Any]:
    """Validate import JSON structure and return a summary dict (raises ValueError on error)."""
    if not isinstance(raw, dict):
        raise ValueError("Import file must contain a top-level JSON object.")

    cleaned = _strip_meta_keys(raw)
    errors: list[str] = []

    restaurant = cleaned.get("restaurant")
    if not isinstance(restaurant, dict):
        raise ValueError("Missing required 'restaurant' object.")

    rest = _strip_meta_keys(restaurant)
    name = rest.get("name")
    if not isinstance(name, str) or not name.strip():
        errors.append("restaurant.name is required.")

    cuisine = rest.get("cuisine")
    if isinstance(cuisine, list):
        if not cuisine or not all(isinstance(c, str) and c.strip() for c in cuisine):
            errors.append("restaurant.cuisine list must contain non-empty strings.")
    elif not isinstance(cuisine, str) or not cuisine.strip():
        errors.append("restaurant.cuisine is required.")

    loc = rest.get("location") if isinstance(rest.get("location"), dict) else {}
    address = rest.get("address", loc.get("address"))
    lat = rest.get("lat", loc.get("lat"))
    lng = rest.get("lng", loc.get("lng"))
    avg_prep_mins = rest.get("avg_prep_mins")

    if not isinstance(address, str) or not address.strip():
        errors.append("restaurant.address is required.")
    if lat is None or not _is_valid_number(lat) or not (-90 <= float(lat) <= 90):
        errors.append("restaurant.lat must be a non-null number between -90 and 90.")
    if lng is None or not _is_valid_number(lng) or not (-180 <= float(lng) <= 180):
        errors.append("restaurant.lng must be a non-null number between -180 and 180.")
    if (
        avg_prep_mins is None
        or not isinstance(avg_prep_mins, int)
        or isinstance(avg_prep_mins, bool)
        or avg_prep_mins < 5
        or avg_prep_mins > 180
    ):
        errors.append("restaurant.avg_prep_mins must be a non-null integer between 5 and 180.")

    menu = cleaned.get("menu")
    if not isinstance(menu, list) or len(menu) == 0:
        errors.append("menu must be a non-empty list.")
        menu = []

    seen_ids: set[str] = set()
    categories_seen: list[str] = []
    veg_count = 0
    non_veg_count = 0

    for idx, entry in enumerate(menu):
        if not isinstance(entry, dict):
            errors.append(f"menu[{idx}] must be an object.")
            continue
        item = _strip_meta_keys(entry)
        item_id = item.get("item_id")
        if not isinstance(item_id, str) or not item_id.strip():
            errors.append(f"menu[{idx}].item_id is required.")
        elif item_id in seen_ids:
            errors.append(f"Duplicate item_id '{item_id}' at menu[{idx}].")
        else:
            seen_ids.add(item_id)

        item_name = item.get("name")
        if not isinstance(item_name, str) or not item_name.strip():
            errors.append(f"menu[{idx}].name is required.")

        cat = item.get("category")
        if not isinstance(cat, str) or not cat.strip():
            errors.append(f"menu[{idx}].category is required.")
        elif cat not in categories_seen:
            categories_seen.append(cat)

        price = item.get("price")
        if not isinstance(price, int) or isinstance(price, bool) or price <= 0:
            errors.append(f"menu[{idx}].price must be an integer > 0 (got {price!r}).")

        is_veg = item.get("is_veg")
        if not isinstance(is_veg, bool):
            errors.append(f"menu[{idx}].is_veg must be a boolean.")
        elif is_veg:
            veg_count += 1
        else:
            non_veg_count += 1

    if errors:
        raise ValueError("Validation failed:\n- " + "\n- ".join(errors))

    cover_path, matched_map, unmatched_names = match_images(menu, images_dir)
    matched_count = sum(1 for p in matched_map.values() if p is not None)

    return {
        "restaurant_name": str(name).strip(),
        "item_count": len(menu),
        "category_count": len(categories_seen),
        "categories": categories_seen,
        "veg_count": veg_count,
        "non_veg_count": non_veg_count,
        "cover_matched": cover_path is not None,
        "cover_file": cover_path.name if cover_path else None,
        "images_matched": matched_count,
        "images_unmatched": len(unmatched_names),
    }


def _build_restaurant_payload(raw_restaurant: dict[str, Any]) -> dict[str, Any]:
    rest = _strip_meta_keys(raw_restaurant)
    loc = rest.get("location") if isinstance(rest.get("location"), dict) else {}
    address = str(rest.get("address", loc.get("address", ""))).strip()
    lat = float(rest.get("lat", loc.get("lat")))
    lng = float(rest.get("lng", loc.get("lng")))

    cuisine = rest["cuisine"]
    if isinstance(cuisine, list):
        cuisine_str = ", ".join(str(c).strip() for c in cuisine if str(c).strip())
    else:
        cuisine_str = str(cuisine).strip()

    payload: dict[str, Any] = {
        "name": str(rest["name"]).strip(),
        "cuisine": cuisine_str,
        "location": {"address": address, "lat": lat, "lng": lng},
    }
    for field in _RESTAURANT_API_FIELDS:
        if field in {"name", "cuisine"}:
            continue
        if field in rest and rest[field] is not None:
            payload[field] = rest[field]
    return payload


def _http_json(
    method: str,
    url: str,
    *,
    payload: dict[str, Any] | None = None,
    token: str | None = None,
    timeout: int = 30,
) -> dict[str, Any]:
    headers: dict[str, str] = {"Accept": "application/json"}
    data: bytes | None = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode("utf-8")
    if token:
        headers["Authorization"] = f"Bearer {token}"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code} {method} {url}: {body}") from exc


def _build_multipart(
    fields: dict[str, str], file_field: str, filename: str, content_type: str, content: bytes
) -> tuple[bytes, str]:
    boundary = f"----boundary{uuid4().hex}"
    chunks: list[bytes] = []
    for key, value in fields.items():
        chunks.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{key}"\r\n\r\n'
                f"{value}\r\n"
            ).encode("utf-8")
        )
    chunks.append(
        (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\n'
            f"Content-Type: {content_type}\r\n\r\n"
        ).encode("utf-8")
    )
    chunks.append(content)
    chunks.append(f"\r\n--{boundary}--\r\n".encode("utf-8"))
    return b"".join(chunks), boundary


def _upload_image_via_presigned_post(
    base_url: str,
    token: str,
    restaurant_id: str,
    image_path: Path,
    http_fn: Any = _http_json,
) -> str:
    guessed, _ = mimetypes.guess_type(str(image_path))
    content_type = (guessed or "").lower()
    if content_type not in ALLOWED_MIME_TYPES:
        raise ValueError(
            f"Unsupported image type '{content_type}' for '{image_path.name}'. "
            "Allowed: image/jpeg, image/png, image/webp."
        )

    content = image_path.read_bytes()
    presigned = http_fn(
        "POST",
        f"{base_url}/restaurants/{restaurant_id}/upload-url",
        payload={"content_type": content_type, "file_size": len(content)},
        token=token,
    )

    body, boundary = _build_multipart(
        presigned["fields"],
        file_field="file",
        filename=image_path.name,
        content_type=content_type,
        content=content,
    )
    req = urllib.request.Request(
        presigned["url"],
        data=body,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            if resp.status not in (200, 201, 204):
                raise RuntimeError(f"S3 upload returned HTTP {resp.status} for {image_path.name}")
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"S3 upload failed ({exc.code}) for {image_path.name}: {err_body}") from exc

    return str(presigned["object_key"])


def _copy_local_image(image_path: Path, local_target_dir: Path, restaurant_id: str) -> str:
    dest_dir = local_target_dir / restaurant_id
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / image_path.name
    if dest.resolve() != image_path.resolve():
        shutil.copy2(image_path, dest)
    return f"/images/{restaurant_id}/{image_path.name}"


def run_import(
    *,
    raw: dict[str, Any],
    base_url: str,
    email: str,
    password: str,
    images_dir: Path | None = None,
    local_images: bool = False,
    local_target_dir: Path | None = None,
    http_fn: Any = _http_json,
    app_env: str | None = None,
) -> dict[str, Any]:
    """Execute idempotent owner-authenticated HTTP import (injectable `http_fn` for tests)."""
    check_dev_only_guard(raw, app_env=app_env)
    summary = validate_import_data(raw, images_dir=images_dir)

    base = base_url.rstrip("/")
    auth = http_fn(
        "POST",
        f"{base}/auth/login",
        payload={"email": email, "password": password},
    )
    token = auth["access_token"]
    role = auth.get("user", {}).get("role", "")
    if role not in {"RESTAURANT", "ADMIN"}:
        raise PermissionError(f"Account role '{role}' cannot import restaurants.")

    rest_payload = _build_restaurant_payload(raw["restaurant"])
    target_name = rest_payload["name"].strip().lower()

    mine = http_fn("GET", f"{base}/restaurants/mine?limit=100", token=token)
    existing_rst = next(
        (
            r
            for r in (mine.get("items") or [])
            if str(r.get("name", "")).strip().lower() == target_name
        ),
        None,
    )

    if existing_rst is not None:
        restaurant_id = str(existing_rst["restaurant_id"])
        http_fn(
            "PATCH",
            f"{base}/restaurants/{restaurant_id}",
            payload=rest_payload,
            token=token,
        )
        restaurant_action = "updated"
    else:
        created_rst = http_fn(
            "POST",
            f"{base}/restaurants",
            payload=rest_payload,
            token=token,
        )["restaurant"]
        restaurant_id = str(created_rst["restaurant_id"])
        restaurant_action = "created"

    # Fetch existing menu items keyed by item_id for idempotent upsert.
    detail = http_fn("GET", f"{base}/restaurants/{restaurant_id}", token=token)
    existing_items = {
        str(item["item_id"]): item for item in (detail.get("menu") or []) if "item_id" in item
    }

    target_dir = local_target_dir or (
        Path(__file__).resolve().parent.parent / "frontend" / "public" / "images"
    )
    menu_entries = [_strip_meta_keys(entry) for entry in raw.get("menu") or []]
    cover_path, matched_map, _ = match_images(menu_entries, images_dir)

    if cover_path is not None:
        if local_images:
            cover_key = _copy_local_image(cover_path, target_dir, restaurant_id)
        else:
            cover_key = _upload_image_via_presigned_post(
                base, token, restaurant_id, cover_path, http_fn=http_fn
            )
        http_fn(
            "PATCH",
            f"{base}/restaurants/{restaurant_id}",
            payload={"cover_image_key": cover_key},
            token=token,
        )

    created_count = 0
    updated_count = 0
    for item in menu_entries:
        item_id = str(item["item_id"])
        img_path = matched_map.get(item_id)
        image_key = item.get("image_key")
        if img_path is not None:
            if local_images:
                image_key = _copy_local_image(img_path, target_dir, restaurant_id)
            else:
                image_key = _upload_image_via_presigned_post(
                    base, token, restaurant_id, img_path, http_fn=http_fn
                )

        body: dict[str, Any] = {
            "name": str(item["name"]).strip(),
            "category": str(item["category"]).strip(),
            "price": int(item["price"]),
            "is_veg": bool(item["is_veg"]),
            "is_available": bool(item.get("is_available", True)),
            "description": str(item.get("description") or "").strip(),
            "tags": list(item.get("tags") or []),
            "image_key": image_key if image_key else None,
        }

        if item_id in existing_items:
            http_fn(
                "PATCH",
                f"{base}/restaurants/{restaurant_id}/menu/{item_id}",
                payload=body,
                token=token,
            )
            updated_count += 1
        else:
            http_fn(
                "POST",
                f"{base}/restaurants/{restaurant_id}/menu",
                payload={"item_id": item_id, **body},
                token=token,
            )
            created_count += 1

    return {
        "restaurant_id": restaurant_id,
        "restaurant_action": restaurant_action,
        "items_created": created_count,
        "items_updated": updated_count,
        **summary,
    }


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Import a restaurant, menu items, and images via owner-authenticated HTTP API."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate JSON and image matches locally without making any API calls.",
    )
    parser.add_argument(
        "--input",
        required=True,
        type=Path,
        help="Path to JSON file with {'restaurant': {...}, 'menu': [...]} structure.",
    )
    parser.add_argument(
        "--base-url",
        default=os.getenv("API_BASE_URL", "http://localhost/api/v1"),
        help="API base URL including /api/v1 (default: env API_BASE_URL or http://localhost/api/v1).",
    )
    parser.add_argument(
        "--email",
        default=None,
        help="Owner account email (required unless --dry-run).",
    )
    parser.add_argument(
        "--password-env",
        default="OWNER_PASSWORD",
        help="Environment variable holding owner password (prompts interactively if unset).",
    )
    parser.add_argument(
        "--images-dir",
        type=Path,
        default=None,
        help="Optional directory containing local images (cover.webp and <dish-slug>.webp).",
    )
    parser.add_argument(
        "--local-images",
        action="store_true",
        help="Dev-only: copy matched images into frontend/public/images/<restaurant_id>/ and attach /images/<restaurant_id>/<file>.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if not args.input.is_file():
        print(f"Error: Input file not found: {args.input}", file=sys.stderr)
        return 1

    raw = json.loads(args.input.read_text(encoding="utf-8"))

    try:
        if args.dry_run:
            summary = validate_import_data(raw, images_dir=args.images_dir)
            print(f"[dry-run] OK: {summary['restaurant_name']}")
            print(
                f"[dry-run] items={summary['item_count']} "
                f"categories={summary['category_count']} "
                f"veg={summary['veg_count']} non_veg={summary['non_veg_count']}"
            )
            print(
                f"[dry-run] cover={'matched (' + str(summary['cover_file']) + ')' if summary['cover_matched'] else 'none'} "
                f"images_matched={summary['images_matched']} "
                f"images_unmatched={summary['images_unmatched']}"
            )
            return 0

        check_dev_only_guard(raw)
        if not args.email:
            print("Error: --email is required unless --dry-run is set.", file=sys.stderr)
            return 1

        password = os.getenv(args.password_env) or getpass.getpass(f"Password for {args.email}: ")
        if not password:
            print("Error: Owner password is required.", file=sys.stderr)
            return 1

        result = run_import(
            raw=raw,
            base_url=args.base_url,
            email=args.email,
            password=password,
            images_dir=args.images_dir,
            local_images=args.local_images,
        )
    except (ValueError, PermissionError, RuntimeError, FileNotFoundError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    print(
        f"[{result['restaurant_action']}] Restaurant '{result['restaurant_id']}' "
        f"({result['restaurant_name']})"
    )
    print(
        f"[items] created={result['items_created']} updated={result['items_updated']} "
        f"total={result['item_count']}"
    )
    print(
        f"[images] cover={'yes' if result['cover_matched'] else 'no'} "
        f"matched={result['images_matched']} unmatched={result['images_unmatched']}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
