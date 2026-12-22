# QuickBite Image Asset Guide

All brand and UX illustrations live under `frontend/public/images/brand/` in **WebP** format and **must be <= 400 KB** each. Run `npm --prefix frontend run check:images` to list missing or oversized assets.

Every slot has a built-in semantic-token SVG/gradient fallback in `frontend/src/components/BrandArt.tsx` so missing assets never appear broken while real artwork is being produced.

---

## Brand & UX Slots (`frontend/public/images/brand/`)

| Filename | Size (px) | Aspect | Where it appears | Image-Generation Prompt |
| :--- | :--- | :--- | :--- | :--- |
| `hero.webp` | `1600x600` | `8:3` | Home page hero banner (default theme) | Warm editorial wide banner photography of freshly served South Indian biryani, saffron rice, brass bowls, and toasted flatbread arranged on dark walnut table, soft directional golden-hour light, deep espresso shadow space on the left side for headline overlay, minimal clutter, appetizing magazine lighting, no text or logos |
| `holiday-banner.webp` | `1600x600` | `8:3` | Home page hero banner when Christmas theme is enabled | Cozy festive wide banner with dark evergreen pine branches, warm brass fairy lights, subtle cranberry ornament accents, and a rustic wooden table holding steaming artisanal meal bowls, deep shadowed left half for crisp white text overlay, elegant commercial food editorial style, no text or logos |
| `cuisine-biryani.webp` | `400x400` | `1:1` | Home cuisine strip (`Biryani`) | Centered studio overhead photo of fragrant Hyderabadi biryani in a matte ceramic bowl garnished with saffron strands and crispy onions, warm sand background, soft shadow, clean commercial icon-tile framing, no text |
| `cuisine-mandi.webp` | `400x400` | `1:1` | Home cuisine strip (`Mandi`) | Centered studio overhead photo of spiced Arabic-style mandi platter with slow-roasted chicken over long-grain yellow rice and roasted almonds on a warm sand backdrop, clean lighting, icon-tile composition, no text |
| `cuisine-indian.webp` | `400x400` | `1:1` | Home cuisine strip (`Indian`) | Centered studio overhead photo of rich Indian curry in a small hammered copper katori beside buttery garlic naan on a warm sand background, soft daylight, crisp commercial food styling, no text |
| `cuisine-chinese.webp` | `400x400` | `1:1` | Home cuisine strip (`Chinese`) | Centered studio overhead photo of glossy wok-tossed Indo-Chinese hakka noodles with scallions and crisp veggies in a matte bowl, warm sand background, soft daylight, no text |
| `empty-cart.webp` | `400x400` | `1:1` | Empty Cart drawer / sheet | Minimal flat-editorial vector-style illustration of an open warm kraft food-delivery bag with soft steam wisps, terracotta orange and deep espresso palette on clean off-white background, rounded shapes, friendly commercial product illustration, no text |
| `empty-orders.webp` | `400x400` | `1:1` | Empty My Orders screen | Minimal flat-editorial illustration of a crisp folded delivery receipt beside a covered cloche plate, terracotta orange, cream, and espresso palette on clean off-white background, modern SaaS spot illustration, no text |
| `order-placed.webp` | `400x400` | `1:1` | Order-placed confirmation screen | Minimal celebratory flat-editorial illustration of a steaming meal box tied with ribbon and a crisp green checkmark badge, warm cream background, terracotta and forest green accents, modern commercial UI art, no text |
| `rider.webp` | `400x400` | `1:1` | Live order tracker & Rider Portal empty state | Minimal flat-editorial illustration of a modern delivery rider on a compact scooter carrying an insulated unbranded box along a clean curved path pin, warm terracotta, cream, and espresso palette, no text or logos |
| `kitchen.webp` | `400x400` | `1:1` | Kitchen Dashboard empty state | Minimal flat-editorial illustration of a chef hat above a glowing cast-iron skillet and herb sprig on a clean off-white background, warm terracotta and espresso palette, friendly modern spot art, no text |
| `auth-side.webp` | `900x1200` | `3:4` | Login & Sign-Up split side panel (desktop) | Tall vertical warm editorial food scene looking down at steaming regional Indian dishes, copper cookware, and linen napkins over a rich dark wood table, subtle top-to-bottom atmospheric vignette for crisp white brand tagline overlay, no text or logos |
| `404.webp` | `400x300` | `4:3` | 404 Not Found page | Minimal whimsical flat-editorial illustration of an empty lifted silver serving cloche with a small compass pin floating above it, warm cream, terracotta, and espresso palette on off-white background, no text |

*(Additional `cuisine-<slug>.webp` tiles can be added at `400x400` whenever new cuisines appear in imported restaurants; `BrandArt` detects them automatically by slugified cuisine name and falls back cleanly otherwise.)*

---

## Restaurant Covers & Dish Photos

- **Policy: Use real photos only** supplied directly by each restaurant owner and uploaded to S3 via `infra/import_restaurant.py` (or the Kitchen Dashboard presigned POST upload flow).
- Production strictly enforces the `menu/<restaurant_id>/` S3 key prefix.
- In local development (`APP_ENV=development`), `infra/import_restaurant.py --local-images` matches `cover.webp` and `<dish-slug>.webp` into `frontend/public/images/`.
- Unmatched dishes render as clean **text-only rows** (never stock or placeholder food photos).
- Restaurants without a cover photo display a deterministic **monogram card** (`RestaurantMonogram.tsx`) styled with semantic CSS tokens.
- **Disclosure rule:** If AI-generated imagery is *ever* temporarily used for a dish photo, display the clear caption **"Image for representation only"** beside that photo.
