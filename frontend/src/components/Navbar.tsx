import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Bike,
  Check,
  ChevronDown,
  LogOut,
  MapPin,
  Navigation,
  Package,
  Search,
  Shield,
  ShoppingBag,
  Snowflake,
  Sparkles,
  Store,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { APP_NAME, CITY_PRESETS } from "../config";
import { useAuth } from "../context/AuthContext";
import { useSocket } from "../context/SocketContext";
import { useStorefront } from "../context/StorefrontContext";
import { useTheme } from "../context/ThemeContext";
import { useCart } from "../stores/cartStore";
import { LiveSearchDropdown } from "./LiveSearchDropdown";

function getInitials(name?: string | null): string {
  if (!name) return "U";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function Navbar() {
  const { user, logout } = useAuth();
  const { totalItems, subtotal, setOpen } = useCart();
  const { connected } = useSocket();
  const { isChristmas, toggleTheme } = useTheme();
  const { selectedCity, setSelectedCity, searchQuery, setSearchQuery, activeOrder } =
    useStorefront();
  const navigate = useNavigate();
  const location = useLocation();

  const [scrolled, setScrolled] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [badgePulse, setBadgePulse] = useState(false);
  const prevItemsRef = useRef(totalItems);

  useEffect(() => {
    if (totalItems > prevItemsRef.current) {
      setBadgePulse(true);
      const timer = window.setTimeout(() => setBadgePulse(false), 360);
      prevItemsRef.current = totalItems;
      return () => window.clearTimeout(timer);
    }
    prevItemsRef.current = totalItems;
  }, [totalItems]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setSearchOpen(value.trim().length >= 2);
  };

  const formattedSubtotal = subtotal.toFixed(2).replace(/\.00$/, "");

  const roleRoute =
    user?.role === "RESTAURANT"
      ? { to: "/restaurant", label: "Dashboard", icon: Store }
      : user?.role === "RIDER"
        ? { to: "/rider", label: "Deliveries", icon: Bike }
        : user?.role === "ADMIN"
          ? { to: "/admin", label: "Admin", icon: Shield }
          : { to: "/orders", label: "Orders", icon: Package };
  const RoleIcon = roleRoute.icon;

  return (
    <>
      <header
        className={`mobile-app-header sticky top-0 z-30 border-b backdrop-blur-md transition-shadow ${
          scrolled
            ? "md:border-subtle md:bg-surface/95 md:shadow-card"
            : "md:border-subtle/60 md:bg-surface/85"
        } ${isChristmas ? "christmas-nav-frost" : ""}`}
      >
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-3 sm:h-16 sm:gap-3 sm:px-6 lg:px-8">
          {/* Left: Brand mark + name + Radix location selector */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <Link
              to="/"
              className="-ml-1 flex shrink-0 items-center gap-2 rounded-lg px-1 py-1 font-display font-bold tracking-tight text-inherit no-underline outline-none transition hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 focus-visible:ring-offset-surface md:text-ink"
            >
              <span className="relative flex h-8 w-8 items-center justify-center rounded-md bg-brand-600 text-white shadow-card md:h-9 md:w-9">
                <UtensilsCrossed className="h-4 w-4 md:h-4.5 md:w-4.5" aria-hidden="true" />
                {isChristmas && (
                  <Sparkles
                    className="absolute -right-1.5 -top-1.5 h-3.5 w-3.5 fill-gold text-gold"
                    aria-hidden="true"
                  />
                )}
              </span>
              <span className="text-base no-underline md:text-lg">{APP_NAME}</span>
            </Link>

            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  aria-label={`Delivery location: ${selectedCity.label}`}
                  className="mobile-header-pill inline-flex min-w-0 max-w-[125px] items-center gap-1 rounded-pill border px-2.5 py-1 text-xs font-semibold transition md:max-w-none md:border-subtle md:bg-canvas md:py-1.5 md:text-ink md:hover:border-brand-200 md:hover:bg-brand-50"
                >
                  <MapPin
                    className={`h-3.5 w-3.5 shrink-0 ${isChristmas ? "text-gold md:text-brand-600" : "text-brand-600"}`}
                    aria-hidden="true"
                  />
                  <span className="truncate sm:max-w-[120px]">
                    {selectedCity.label}
                  </span>
                  <ChevronDown className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
                </button>
              </DropdownMenu.Trigger>

              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="start"
                  sideOffset={8}
                  className="z-50 w-48 overflow-hidden rounded-lg border border-subtle bg-surface p-1 shadow-float"
                >
                  <DropdownMenu.Label className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted">
                    Select city
                  </DropdownMenu.Label>
                  {CITY_PRESETS.map((city) => {
                    const active = city.label === selectedCity.label;
                    return (
                      <DropdownMenu.Item
                        key={city.label}
                        onSelect={() => setSelectedCity(city)}
                        className={`flex cursor-pointer items-center justify-between rounded-md px-2.5 py-2 text-xs font-medium outline-none transition ${
                          active
                            ? "bg-brand-50 font-semibold text-brand-700"
                            : "text-ink data-[highlighted]:bg-hero"
                        }`}
                      >
                        <span>{city.label}</span>
                        {active && <Check className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />}
                      </DropdownMenu.Item>
                    );
                  })}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>

          {/* Center: Dish-first live search input */}
          <div className="relative hidden max-w-md flex-1 md:block">
            <label htmlFor="navbar-search" className="sr-only">
              Search dishes, restaurants, or cuisines
            </label>
            <div className="flex items-center gap-2 rounded-pill border border-subtle bg-canvas px-3.5 py-2 transition focus-within:border-brand-600 focus-within:bg-surface focus-within:ring-2 focus-within:ring-brand-50">
              <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
              <input
                id="navbar-search"
                type="search"
                value={searchQuery}
                onFocus={() => setSearchOpen(searchQuery.trim().length >= 2)}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Search dishes, kitchens or cuisines"
                className="w-full bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setSearchOpen(false);
                  }}
                  aria-label="Clear search"
                  className="rounded-pill p-0.5 text-muted hover:bg-hero hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            <LiveSearchDropdown
              query={searchQuery}
              open={searchOpen}
              onClose={() => setSearchOpen(false)}
              className="absolute left-0 right-0 top-full mt-2"
            />
          </div>

          {/* Right: Snowflake toggle, Desktop role link & Cart pill, Avatar menu / Sign in */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-pressed={isChristmas}
              aria-label="Festive Snow Mode"
              title="Festive Snow Mode"
              className={`mobile-header-pill inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-pill border transition md:min-h-[44px] md:min-w-[44px] ${
                isChristmas
                  ? "border-gold bg-brand-600 text-gold shadow-card ring-2 ring-gold/45 md:bg-brand-50 md:text-brand-700"
                  : "md:border-transparent md:text-muted md:hover:bg-hero md:hover:text-ink"
              }`}
            >
              <Snowflake className="h-4 w-4" aria-hidden="true" />
            </button>

            {user && (
              <Link
                to={roleRoute.to}
                className="hidden items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted transition hover:bg-hero hover:text-ink md:inline-flex"
              >
                <RoleIcon className="h-4 w-4 text-brand-600" aria-hidden="true" />
                <span>{roleRoute.label}</span>
              </Link>
            )}

            {(!user || user.role === "CUSTOMER") && (
              <button
                type="button"
                onClick={() => setOpen(true)}
                aria-label={`Open cart, ${totalItems} items, rupees ${formattedSubtotal}`}
                className={`hidden min-h-[44px] items-center gap-1.5 rounded-pill border border-brand-200 bg-brand-50 px-3 py-1.5 text-sm font-bold text-brand-700 transition hover:bg-brand-600 hover:text-white md:inline-flex ${
                  badgePulse ? "animate-badge-pulse" : ""
                }`}
              >
                <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                <span className="tabular-nums">{totalItems}</span>
                {totalItems > 0 && (
                  <span className="border-l border-current/25 pl-1.5 tabular-nums">
                    &#8377;{formattedSubtotal}
                  </span>
                )}
              </button>
            )}

            {user ? (
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <button
                    type="button"
                    aria-label={`Account menu for ${user.full_name}`}
                    className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-pill bg-ink text-xs font-bold text-white shadow-card ring-1 ring-white/20 transition hover:opacity-90"
                  >
                    {getInitials(user.full_name)}
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-pill border-2 border-surface ${
                        connected ? "bg-veg" : "bg-star"
                      }`}
                      title={connected ? "Live updates connected" : "Connecting..."}
                    />
                  </button>
                </DropdownMenu.Trigger>

                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    align="end"
                    sideOffset={8}
                    className="z-50 w-60 overflow-hidden rounded-lg border border-subtle bg-surface p-2 shadow-float"
                  >
                    <div className="border-b border-subtle px-2.5 pb-2.5 pt-1">
                      <p className="truncate text-sm font-bold text-ink">{user.full_name}</p>
                      <p className="truncate text-xs text-muted">{user.email}</p>
                      <div className="mt-2 flex items-center justify-between">
                        <span className="rounded-pill bg-brand-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand-700">
                          {user.role}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted">
                          <span
                            className={`h-2 w-2 rounded-pill ${connected ? "bg-veg" : "bg-star"}`}
                          />
                          {connected ? "Live" : "Connecting"}
                        </span>
                      </div>
                    </div>

                    <div className="mt-1.5 space-y-0.5">
                      <DropdownMenu.Item asChild>
                        <Link
                          to={roleRoute.to}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-sm font-medium text-ink outline-none data-[highlighted]:bg-hero"
                        >
                          <RoleIcon className="h-4 w-4 text-brand-600" aria-hidden="true" />
                          {roleRoute.label}
                        </Link>
                      </DropdownMenu.Item>
                      {user.role === "ADMIN" && (
                        <DropdownMenu.Item asChild>
                          <Link
                            to="/restaurant"
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-sm font-medium text-ink outline-none data-[highlighted]:bg-hero"
                          >
                            <Store className="h-4 w-4 text-brand-600" aria-hidden="true" />
                            Kitchen View
                          </Link>
                        </DropdownMenu.Item>
                      )}
                      <DropdownMenu.Separator className="my-1 h-px bg-subtle" />
                      <DropdownMenu.Item
                        onSelect={() => void handleLogout()}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-sm font-medium text-nonveg outline-none data-[highlighted]:bg-hero"
                      >
                        <LogOut className="h-4 w-4" aria-hidden="true" />
                        Sign out
                      </DropdownMenu.Item>
                    </div>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            ) : (
              <>
                <Link
                  to="/login"
                  className="mobile-header-pill inline-flex h-9 shrink-0 items-center rounded-pill border px-3 text-xs font-bold no-underline md:hidden"
                >
                  Sign in
                </Link>
                <div className="hidden items-center gap-1.5 md:flex">
                  <Link
                    to="/login"
                    className="rounded-pill px-3 py-1.5 text-sm font-semibold text-ink hover:bg-hero"
                  >
                    Sign in
                  </Link>
                  <Link
                    to="/register"
                    className="rounded-pill bg-brand-600 px-3.5 py-1.5 text-sm font-semibold text-white shadow-card transition hover:bg-brand-700"
                  >
                    Sign up
                  </Link>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Mobile persistent active-order pill */}
      {user?.role === "CUSTOMER" && activeOrder && location.pathname !== "/orders" && (
        <Link
          to={`/orders?selected=${encodeURIComponent(activeOrder.order_id)}`}
          className="fixed bottom-20 left-4 right-4 z-40 flex items-center justify-between gap-3 rounded-pill bg-ink px-4 py-2.5 text-white shadow-float md:hidden"
          aria-live="polite"
        >
          <span className="flex min-w-0 items-center gap-2 text-xs font-semibold">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-pill bg-brand-600">
              <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <span className="truncate">
              {activeOrder.restaurant_name || "Live Order"} &middot; {activeOrder.status}
            </span>
          </span>
          <span className="shrink-0 text-xs font-bold text-brand-200">Track</span>
        </Link>
      )}
    </>
  );
}
