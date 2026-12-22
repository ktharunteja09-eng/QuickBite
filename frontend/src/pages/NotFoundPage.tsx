import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { BrandArt } from "../components/BrandArt";
import { APP_NAME } from "../config";

export function NotFoundPage() {
  return (
    <div className="mx-auto flex min-h-[70vh] max-w-lg items-center justify-center px-4 py-12 text-center">
      <div className="w-full rounded-xl border border-subtle bg-surface p-8 shadow-card sm:p-10">
        <BrandArt
          slot="404"
          alt={`Page not found on ${APP_NAME}`}
          className="mx-auto h-24 w-24 rounded-pill"
          width={192}
          height={192}
        />
        <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-ink">
          Page not found
        </h1>
        <p className="mt-2 text-sm text-muted">
          The page you are looking for does not exist on {APP_NAME}. Let&apos;s get you back to
          open kitchens.
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex min-h-[44px] items-center gap-2 rounded-pill bg-brand-600 px-6 py-2.5 text-sm font-bold text-white shadow-card transition hover:bg-brand-700"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to kitchens
        </Link>
      </div>
    </div>
  );
}
