import { Link, useLocation } from "react-router-dom";
import { Snowflake, UtensilsCrossed } from "lucide-react";
import { APP_NAME } from "../../config";
import { useStorefront } from "../../context/StorefrontContext";
import { useTheme } from "../../context/ThemeContext";

const SERVICE_AREAS = [
  "Renigunta",
  "KT Road",
  "Tata Nagar",
  "Korlagunta",
  "Tiruchanoor Rd",
  "Mangalam",
] as const;

export function Footer() {
  const { setSearchQuery } = useStorefront();
  const { isChristmas } = useTheme();
  const { pathname } = useLocation();
  const year = new Date().getFullYear();

  // Keep operational Kitchen and Rider workspaces uncluttered.
  const isOperationalWorkspace =
    pathname === "/restaurant" ||
    pathname.startsWith("/restaurant/") ||
    pathname === "/rider" ||
    pathname.startsWith("/rider/");

  if (isOperationalWorkspace) {
    return null;
  }

  return (
    <footer className="mt-16 border-t border-footer-border bg-footer-bg text-footer-text">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-12">
          {/* Column 1: Brand & Local Story */}
          <div className="space-y-3 lg:col-span-4">
            <Link to="/" className="inline-flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-md bg-brand-600 text-white shadow-card">
                <UtensilsCrossed className="h-4.5 w-4.5" aria-hidden="true" />
              </span>
              <span className="font-display text-xl font-extrabold tracking-tight text-footer-text">
                {APP_NAME}
              </span>
            </Link>
            <p className="max-w-xs text-xs leading-relaxed text-footer-muted">
              Fresh from Tirupati &amp; Renigunta&apos;s favorite local kitchens to your doorstep.
            </p>
            <p className="inline-flex items-center gap-2 rounded-pill border border-footer-border px-3 py-1 text-[11px] font-semibold text-footer-text">
              {isChristmas ? (
                <>
                  <Snowflake className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                  Season&apos;s Greetings from {APP_NAME}
                </>
              ) : (
                <>
                  <span className="h-2 w-2 rounded-pill bg-veg" aria-hidden="true" />
                  12 Local Kitchens &middot; Real-Time Tracking
                </>
              )}
            </p>
          </div>

          {/* Column 2: Explore */}
          <div className="space-y-3 lg:col-span-3">
            <h2 className="font-display text-xs font-extrabold uppercase tracking-wider text-footer-text">
              Explore
            </h2>
            <ul className="space-y-2 text-xs text-footer-muted">
              <li>
                <Link
                  to="/"
                  onClick={() => setSearchQuery("")}
                  className="transition hover:text-footer-text"
                >
                  All Kitchens
                </Link>
              </li>
              <li>
                <Link to="/orders" className="transition hover:text-footer-text">
                  Track Orders
                </Link>
              </li>
              <li>
                <Link to="/?collection=biryani" className="transition hover:text-footer-text">
                  Biryani &amp; Mandi
                </Link>
              </li>
              <li>
                <Link to="/?collection=tiffins" className="transition hover:text-footer-text">
                  Pure Veg Tiffins
                </Link>
              </li>
              <li>
                <Link to="/?collection=desserts" className="transition hover:text-footer-text">
                  Pizza &amp; Desserts
                </Link>
              </li>
            </ul>
          </div>

          {/* Column 3: Work With Us */}
          <div className="space-y-3 lg:col-span-2">
            <h2 className="font-display text-xs font-extrabold uppercase tracking-wider text-footer-text">
              Work With Us
            </h2>
            <ul className="space-y-2 text-xs text-footer-muted">
              <li>
                <Link to="/restaurant" className="transition hover:text-footer-text">
                  Restaurant Partner Portal
                </Link>
              </li>
              <li>
                <Link to="/rider" className="transition hover:text-footer-text">
                  Rider Delivery Portal
                </Link>
              </li>
              <li>
                <Link to="/login" className="transition hover:text-footer-text">
                  Sign In / Account
                </Link>
              </li>
            </ul>
          </div>

          {/* Column 4: Areas We Deliver To */}
          <div className="space-y-3 lg:col-span-3">
            <h2 className="font-display text-xs font-extrabold uppercase tracking-wider text-footer-text">
              Areas We Deliver To
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {SERVICE_AREAS.map((area) => (
                <Link
                  key={area}
                  to={`/?area=${encodeURIComponent(area)}`}
                  className="rounded-pill border border-footer-border px-2.5 py-1 text-[11px] font-medium text-footer-muted transition hover:border-brand-600 hover:text-footer-text"
                >
                  {area}
                </Link>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Legal & Trust Bar */}
        <div className="mt-10 flex flex-col items-start justify-between gap-2 border-t border-footer-border pt-6 text-[11px] text-footer-muted sm:flex-row sm:items-center">
          <p>
            &copy; {year} {APP_NAME}. Built for Tirupati &amp; Renigunta.
          </p>
          <p>Prices match kitchen menus &middot; Cash on Delivery supported</p>
        </div>
      </div>
    </footer>
  );
}
