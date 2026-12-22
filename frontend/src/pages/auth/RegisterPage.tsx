import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bike, ShoppingBag, Store, UserPlus } from "lucide-react";
import { ApiError } from "../../api/client";
import { AuthPhotoPanel } from "../../components/AuthPhotoPanel";
import { APP_NAME } from "../../config";
import { useAuth } from "../../context/AuthContext";
import type { SelfRegisterRole } from "../../types";

const ROLE_OPTIONS: Array<{
  role: SelfRegisterRole;
  title: string;
  desc: string;
  icon: typeof ShoppingBag;
}> = [
  { role: "CUSTOMER", title: "Customer", desc: "Browse & order", icon: ShoppingBag },
  { role: "RESTAURANT", title: "Restaurant", desc: "Manage kitchen", icon: Store },
  { role: "RIDER", title: "Rider", desc: "Deliver orders", icon: Bike },
];

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<SelfRegisterRole>("CUSTOMER");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await register({
        full_name: fullName.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
        password,
        role,
      });
      if (user.role === "RESTAURANT") navigate("/restaurant", { replace: true });
      else if (user.role === "RIDER") navigate("/rider", { replace: true });
      else navigate("/", { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) setError("An account with this email already exists.");
        else if (err.status === 429) setError("Too many requests. Please try again shortly.");
        else setError(err.message);
      } else {
        setError("Unable to create account. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-[75vh] max-w-5xl items-center px-4 py-10">
      <div className="grid w-full grid-cols-1 overflow-hidden rounded-xl border border-subtle bg-surface shadow-float md:grid-cols-12">
        <AuthPhotoPanel
          headline="Join as a diner, kitchen partner, or delivery rider."
          alt={`${APP_NAME} onboarding`}
        />

        {/* Form column */}
        <div className="p-8 md:col-span-7">
          <h1 className="text-2xl font-extrabold tracking-tight text-ink">
            Create your {APP_NAME} account
          </h1>
          <p className="mt-1 text-sm text-muted">Choose your role to get started</p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div className="grid grid-cols-3 gap-2">
              {ROLE_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = role === opt.role;
                return (
                  <button
                    key={opt.role}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setRole(opt.role)}
                    className={`flex min-h-[76px] flex-col items-center justify-center rounded-lg border p-3 text-center transition ${
                      active
                        ? "border-brand-600 bg-brand-50 text-brand-700 ring-2 ring-brand-50"
                        : "border-subtle bg-canvas text-muted hover:bg-hero hover:text-ink"
                    }`}
                  >
                    <Icon className="mb-1 h-5 w-5" aria-hidden="true" />
                    <span className="text-xs font-bold">{opt.title}</span>
                    <span className="text-[10px] opacity-80">{opt.desc}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Full Name</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Your full name"
                  className="w-full rounded-md border border-subtle bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand-600 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-brand-50"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Phone</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91..."
                  className="w-full rounded-md border border-subtle bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand-600 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-brand-50"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-ink">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-md border border-subtle bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand-600 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-brand-50"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-ink">Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters with letters & numbers"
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
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              {submitting ? "Creating account..." : "Create account"}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-muted">
            Already have an account?{" "}
            <Link to="/login" className="font-semibold text-brand-600 hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
