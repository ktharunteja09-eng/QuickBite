import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { LogIn, UtensilsCrossed } from "lucide-react";
import { ApiError } from "../../api/client";
import { AuthPhotoPanel } from "../../components/AuthPhotoPanel";
import { APP_NAME } from "../../config";
import { useAuth } from "../../context/AuthContext";
import type { UserRole } from "../../types";

function homePathForRole(role: UserRole): string {
  if (role === "RESTAURANT") return "/restaurant";
  if (role === "RIDER") return "/rider";
  if (role === "ADMIN") return "/admin";
  return "/";
}

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await login(email.trim(), password);
      navigate(from || homePathForRole(user.role), { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          setError("Too many sign-in attempts. Please wait a moment and try again.");
        } else {
          setError(err.message);
        }
      } else {
        setError("Unable to sign in. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-[75vh] max-w-4xl items-center px-4 py-10">
      <div className="grid w-full grid-cols-1 overflow-hidden rounded-xl border border-subtle bg-surface shadow-float md:grid-cols-12">
        <AuthPhotoPanel
          headline="Fresh food from local kitchens, tracked live to your door."
          alt={`${APP_NAME} local dining`}
        />

        {/* Form column */}
        <div className="p-8 md:col-span-7">
          <div className="mb-6 flex flex-col items-start">
            <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-lg bg-brand-600 text-white shadow-card md:hidden">
              <UtensilsCrossed className="h-5 w-5" aria-hidden="true" />
            </span>
            <h1 className="text-2xl font-extrabold tracking-tight text-ink">
              Welcome to {APP_NAME}
            </h1>
            <p className="mt-1 text-sm text-muted">Sign in to continue to your account</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="login-email" className="mb-1 block text-xs font-semibold text-ink">
                Email
              </label>
              <input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-md border border-subtle bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand-600 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-brand-50"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="mb-1 block text-xs font-semibold text-ink">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full rounded-md border border-subtle bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand-600 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-brand-50"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-nonveg/30 bg-hero px-3.5 py-2.5 text-xs font-semibold text-nonveg"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-pill bg-brand-600 py-2.5 text-sm font-bold text-white shadow-card transition hover:bg-brand-700 disabled:opacity-60"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              {submitting ? "Signing in..." : "Sign in"}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-muted">
            New here?{" "}
            <Link to="/register" className="font-semibold text-brand-600 hover:underline">
              Create an account
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
