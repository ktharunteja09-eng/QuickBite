# Image Assets & Credits

## Policy
- **Restaurant & dish photos** are NEVER bundled as stock or placeholder assets in this directory. They are uploaded exclusively by authenticated restaurant owners to Amazon S3 via `infra/import_restaurant.py` (or the owner dashboard presigned POST flow).
- In local development (`APP_ENV=development`), `infra/import_restaurant.py --local-images` may reference owner-supplied files under `/images/<filename>`. Production strictly enforces `menu/<restaurant_id>/` S3 keys.
- Only neutral brand assets (if added: logo marks, hero illustrations, neutral fallbacks) belong in `frontend/public/images/` in WebP format (`< 400 KB` each).

## Bundled Assets
_No stock food photographs are bundled._ All current UI illustrations and neutral image fallbacks are inline semantic SVGs styled directly from `frontend/src/styles/theme.css`.
