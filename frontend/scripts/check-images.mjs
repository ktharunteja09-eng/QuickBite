import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BYTES = 400 * 1024; // 400 KB
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");
const imagesRoot = path.join(frontendRoot, "public", "images");
const brandDir = path.join(imagesRoot, "brand");

const REQUIRED_BRAND_SLOTS = [
  "hero.webp",
  "cuisine-biryani.webp",
  "cuisine-mandi.webp",
  "cuisine-indian.webp",
  "cuisine-chinese.webp",
  "empty-cart.webp",
  "empty-orders.webp",
  "order-placed.webp",
  "rider.webp",
  "kitchen.webp",
  "auth-side.webp",
  "holiday-banner.webp",
  "404.webp",
];

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (/\.(webp|png|jpe?g|avif)$/i.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

const missing = REQUIRED_BRAND_SLOTS.filter(
  (file) => !fs.existsSync(path.join(brandDir, file)),
);

const oversized = [];
for (const full of walkFiles(imagesRoot)) {
  const size = fs.statSync(full).size;
  if (size > MAX_BYTES) {
    oversized.push({
      file: path.relative(frontendRoot, full),
      kb: (size / 1024).toFixed(1),
    });
  }
}

console.log(`Brand assets directory: ${path.relative(frontendRoot, brandDir)}`);
console.log(
  `Required brand slots: ${REQUIRED_BRAND_SLOTS.length - missing.length}/${REQUIRED_BRAND_SLOTS.length} present`,
);

if (missing.length > 0) {
  console.log("\nMissing brand assets (UI will use designed SVG/gradient fallbacks):");
  for (const file of missing) {
    console.log(`  - public/images/brand/${file}`);
  }
}

if (oversized.length > 0) {
  console.log("\nOversized image assets (> 400 KB):");
  for (const entry of oversized) {
    console.log(`  - ${entry.file} (${entry.kb} KB)`);
  }
  process.exitCode = 1;
} else {
  console.log("\nOversized image assets (> 400 KB): none");
}
