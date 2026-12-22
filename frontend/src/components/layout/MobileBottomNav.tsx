import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Drawer } from "vaul";
import {
  Bike,
  LogOut,
  Package,
  Search,
  Shield,
  ShoppingBag,
  Store,
  User as UserIcon,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useSocket } from "../../context/SocketContext";
import { useStorefront } from "../../context/StorefrontContext";
import { useCart } from "../../stores/cartStore";

function isOperationalPath(pathname: string): boolean {
  return (
    pathname === "/restaurant" ||
    pathname.startsWith("/restaurant/") ||
    pathname === "/rider" ||
    pathname.startsWith("/rider/") ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/")
  );
}

export function MobileBottomNav() {
  const { user, logout } = useAuth();
  const { totalItems, setOpen: setCartOpen } = useCart();
  const { connected } = useSocket();
  const { requestMobileSearchFocus } = useStorefront();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const [accountOpen, setAccountOpen] = useState(false);

  if (isOperationalPath(pathname)) {
    return null;
  }

  const isFoodActive = pathname === "/" || pathname.startsWith("/restaurants/");
  const isOrdersActive = pathname === "/orders" || pathname.startsWith("/orders/");
  const isAccountActive =
    accountOpen || pathname === "/login" || pathname === "/register";

  const handleSearchTap = () => {
    if (pathname !== "/") {
      navigate("/");
    }
    requestMobileSearchFocus();
  };

  const handleLogout = async () => {
    setAccountOpen(false);
    await logout();
    navigate("/login");
  };

  return (
    <>
      <nav
        aria-label="Mobile bottom navigation"
        className="mobile-bottom-nav fixed inset-x-0 bottom-0 z-40 pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <div className="mx-auto grid h-16 max-w-md grid-cols-5 items-center px-1">
          {/* 1. Food */}
          <Link
            to="/"
            data-active={isFoodActive ? "true" : "false"}
            className="mobile-bottom-tab flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-bold no-underline"
          >
            <span
              data-active={isFoodActive ? "true" : "false"}
              className="mobile-bottom-tab-pill flex h-7 w-11 items-center justify-center rounded-pill transition-colors"
            >
              <UtensilsCrossed className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <span>Food</span>
          </Link>

          {/* 2. Search */}
          <button
            type="button"
            onClick={handleSearchTap}
            className="mobile-bottom-tab flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-bold"
          >
            <span className="flex h-7 w-11 items-center justify-center rounded-pill">
              <Search className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <span>Search</span>
          </button>

          {/* 3. Cart */}
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            aria-label={totalItems > 0 ? `Open cart (${totalItems} items)` : "Open cart"}
            className="mobile-bottom-tab relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-bold"
          >
            <span className="relative flex h-7 w-11 items-center justify-center rounded-pill">
              <ShoppingBag className="h-4.5 w-4.5" aria-hidden="true" />
              {totalItems > 0 && (
                <span
                  data-testid="mobile-nav-cart-badge"
                  className="absolute right-1.5 top-0 flex h-4 min-w-[16px] items-center justify-center rounded-pill bg-brand-600 px-1 text-[10px] font-extrabold tabular-nums text-white shadow-card"
                >
                  {totalItems}
                </span>
              )}
            </span>
            <span>Cart</span>
          </button>

          {/* 4. Orders */}
          <Link
            to="/orders"
            data-active={isOrdersActive ? "true" : "false"}
            className="mobile-bottom-tab flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-bold no-underline"
          >
            <span
              data-active={isOrdersActive ? "true" : "false"}
              className="mobile-bottom-tab-pill flex h-7 w-11 items-center justify-center rounded-pill transition-colors"
            >
              <Package className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <span>Orders</span>
          </Link>

          {/* 5. Account */}
          {user ? (
            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              data-active={isAccountActive ? "true" : "false"}
              className="mobile-bottom-tab flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-bold"
            >
              <span
                data-active={isAccountActive ? "true" : "false"}
                className="mobile-bottom-tab-pill flex h-7 w-11 items-center justify-center rounded-pill transition-colors"
              >
                <UserIcon className="h-4.5 w-4.5" aria-hidden="true" />
              </span>
              <span>Account</span>
            </button>
          ) : (
            <Link
              to="/login"
              data-active={isAccountActive ? "true" : "false"}
              className="mobile-bottom-tab flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-bold no-underline"
            >
              <span
                data-active={isAccountActive ? "true" : "false"}
                className="mobile-bottom-tab-pill flex h-7 w-11 items-center justify-center rounded-pill transition-colors"
              >
                <UserIcon className="h-4.5 w-4.5" aria-hidden="true" />
              </span>
              <span>Account</span>
            </Link>
          )}
        </div>
      </nav>

      {/* Mobile Account Action Sheet (Vaul bottom drawer) */}
      {user && (
        <Drawer.Root open={accountOpen} onOpenChange={setAccountOpen}>
          <Drawer.Portal>
            <Drawer.Overlay className="fixed inset-0 z-50 bg-ink/45 backdrop-blur-[2px] md:hidden" />
            <Drawer.Content
              aria-label="Mobile account menu"
              className="fixed bottom-0 left-0 right-0 z-50 rounded-t-2xl border-t border-subtle bg-surface p-5 shadow-float outline-none md:hidden"
            >
              <div className="mx-auto mb-4 h-1.5 w-12 rounded-pill bg-subtle" />
              <div className="flex items-start justify-between gap-3 border-b border-subtle pb-4">
                <div className="min-w-0">
                  <p className="truncate font-display text-lg font-extrabold text-ink">
                    {user.full_name}
                  </p>
                  <p className="truncate text-xs text-muted">{user.email}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <span className="rounded-pill bg-brand-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand-700">
                      {user.role}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted">
                      <span
                        className={`h-2 w-2 rounded-pill ${connected ? "bg-veg" : "bg-star"}`}
                      />
                      {connected ? "Live updates" : "Connecting"}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAccountOpen(false)}
                  aria-label="Close account sheet"
                  className="rounded-pill p-1.5 text-muted hover:bg-hero hover:text-ink"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="mt-3 space-y-1">
                {(user.role === "CUSTOMER" || user.role === "ADMIN") && (
                  <Link
                    to="/orders"
                    onClick={() => setAccountOpen(false)}
                    className="flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold text-ink hover:bg-hero"
                  >
                    <Package className="h-4 w-4 text-brand-600" aria-hidden="true" />
                    My Orders
                  </Link>
                )}

                {(user.role === "RESTAURANT" || user.role === "ADMIN") && (
                  <Link
                    to="/restaurant"
                    onClick={() => setAccountOpen(false)}
                    className="flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold text-ink hover:bg-hero"
                  >
                    <Store className="h-4 w-4 text-brand-600" aria-hidden="true" />
                    Partner Kitchen Portal
                  </Link>
                )}

                {(user.role === "RIDER" || user.role === "ADMIN") && (
                  <Link
                    to="/rider"
                    onClick={() => setAccountOpen(false)}
                    className="flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold text-ink hover:bg-hero"
                  >
                    <Bike className="h-4 w-4 text-brand-600" aria-hidden="true" />
                    Rider Delivery Portal
                  </Link>
                )}

                {user.role === "ADMIN" && (
                  <Link
                    to="/admin"
                    onClick={() => setAccountOpen(false)}
                    className="flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold text-ink hover:bg-hero"
                  >
                    <Shield className="h-4 w-4 text-brand-600" aria-hidden="true" />
                    Admin Overview
                  </Link>
                )}

                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-semibold text-nonveg hover:bg-hero"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Sign out
                </button>
              </div>
            </Drawer.Content>
          </Drawer.Portal>
        </Drawer.Root>
      )}
    </>
  );
}
