import { Link, useNavigate } from "react-router-dom";
import {
  Bike,
  LogOut,
  MapPin,
  Shield,
  ShoppingBag,
  Store,
  UtensilsCrossed,
} from "lucide-react";
import { APP_NAME, CITY_PRESETS } from "../config";
import { useAuth } from "../context/AuthContext";
import { useSocket } from "../context/SocketContext";
import { useCart } from "../stores/cartStore";

export function Navbar() {
  const { user, logout } = useAuth();
  const { totalItems, setOpen } = useCart();
  const { connected } = useSocket();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <header className="sticky top-0 z-30 border-b border-subtle bg-surface/95 backdrop-blur">
      {/* Slim brand top utility strip */}
      <div className="bg-brand-600 text-white">
        <div className="mx-auto flex h-7 max-w-7xl items-center justify-between px-4 text-[11px] font-medium sm:px-6 lg:px-8">
          <span className="inline-flex items-center gap-1.5">
            <MapPin className="h-3 w-3 opacity-90" />
            Delivering across {CITY_PRESETS.map((c) => c.label).join(" · ")}
          </span>
          <div className="flex items-center gap-3">
            {user && (
              <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide">
                {user.role}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  connected ? "bg-emerald-300" : user ? "bg-amber-200" : "bg-white/50"
                }`}
              />
              {connected ? "Live" : user ? "Connecting" : "Guest"}
            </span>
          </div>
        </div>
      </div>

      {/* Main sticky navbar */}
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link to="/" className="flex items-center gap-2.5 font-bold tracking-tight text-ink">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
            <UtensilsCrossed className="h-5 w-5" />
          </span>
          <span className="text-lg">{APP_NAME}</span>
        </Link>

        <nav className="flex items-center gap-2 sm:gap-4">
          <Link
            to="/"
            className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted hover:bg-hero hover:text-ink"
          >
            Restaurants
          </Link>

          {user?.role === "CUSTOMER" && (
            <Link
              to="/orders"
              className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted hover:bg-hero hover:text-ink"
            >
              My Orders
            </Link>
          )}

          {user?.role === "RESTAURANT" && (
            <Link
              to="/restaurant"
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted hover:bg-hero hover:text-ink"
            >
              <Store className="h-4 w-4 text-brand-600" />
              Dashboard
            </Link>
          )}

          {user?.role === "RIDER" && (
            <Link
              to="/rider"
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted hover:bg-hero hover:text-ink"
            >
              <Bike className="h-4 w-4 text-brand-600" />
              Deliveries
            </Link>
          )}

          {user?.role === "ADMIN" && (
            <>
              <Link
                to="/admin"
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted hover:bg-hero hover:text-ink"
              >
                <Shield className="h-4 w-4 text-brand-600" />
                Admin
              </Link>
              <Link
                to="/restaurant"
                className="hidden rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted hover:bg-hero hover:text-ink sm:inline-flex"
              >
                Kitchen
              </Link>
            </>
          )}

          {(!user || user.role === "CUSTOMER") && (
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="relative flex items-center gap-1.5 rounded-xl bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-700 transition hover:bg-brand-100"
            >
              <ShoppingBag className="h-4 w-4" />
              <span className="hidden sm:inline">Cart</span>
              {totalItems > 0 && (
                <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-brand-600 px-1 text-xs font-bold text-white">
                  {totalItems}
                </span>
              )}
            </button>
          )}

          {user ? (
            <div className="flex items-center gap-2 border-l border-subtle pl-3">
              <div className="hidden text-right sm:block">
                <div className="text-xs font-semibold text-ink">{user.full_name}</div>
                <div className="text-[11px] text-muted">{user.email}</div>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                title="Sign out"
                className="rounded-lg p-2 text-muted transition hover:bg-hero hover:text-ink"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                to="/login"
                className="rounded-xl px-3 py-2 text-sm font-semibold text-ink hover:bg-hero"
              >
                Sign in
              </Link>
              <Link
                to="/register"
                className="rounded-xl bg-brand-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700"
              >
                Sign up
              </Link>
            </div>
          )}
        </nav>
      </div>
    </header>
  );
}
