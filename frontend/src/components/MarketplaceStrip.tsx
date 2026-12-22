import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Bike, Store } from "lucide-react";
import { APP_NAME } from "../config";

function MarketplaceCard({
  imageSrc,
  imageAlt,
  eyebrow,
  title,
  description,
  ctaLabel,
  to,
  icon: Icon,
}: {
  imageSrc: string;
  imageAlt: string;
  eyebrow: string;
  title: string;
  description: string;
  ctaLabel: string;
  to: string;
  icon: typeof Store;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <Link
      to={to}
      className="group grid grid-cols-1 overflow-hidden rounded-2xl border border-subtle bg-surface shadow-card transition-all duration-200 hover:-translate-y-1 hover:shadow-card-hover sm:grid-cols-12"
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-hero sm:col-span-5 sm:aspect-auto sm:min-h-[190px]">
        {!imgFailed ? (
          <img
            src={imageSrc}
            alt={imageAlt}
            loading="lazy"
            decoding="async"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="brand-hero-gradient flex h-full w-full items-center justify-center text-white/80">
            <Icon className="h-10 w-10" aria-hidden="true" />
          </div>
        )}
      </div>

      <div className="flex flex-col justify-between p-6 sm:col-span-7">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-brand-600">
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {eyebrow}
          </span>
          <h3 className="mt-2 font-display text-lg font-extrabold tracking-tight text-ink sm:text-xl">
            {title}
          </h3>
          <p className="mt-1.5 text-xs leading-relaxed text-muted sm:text-sm">{description}</p>
        </div>

        <span className="mt-4 inline-flex items-center gap-1.5 text-xs font-extrabold text-brand-600 group-hover:underline">
          {ctaLabel}
          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
        </span>
      </div>
    </Link>
  );
}

export function MarketplaceStrip() {
  return (
    <section aria-label="Partner with us" className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <MarketplaceCard
        imageSrc="/images/ui/cta-partner.webp"
        imageAlt="Kitchen pass with freshly plated Indian dishes"
        eyebrow="For Restaurants"
        title={`Grow Your Kitchen with ${APP_NAME}`}
        description="Serve Tirupati & Renigunta diners with live KOT dispatch and instant menu control."
        ctaLabel="Open Partner Portal"
        to="/restaurant"
        icon={Store}
      />

      <MarketplaceCard
        imageSrc="/images/ui/cta-rider.webp"
        imageAlt="Delivery rider checking pickup navigation"
        eyebrow="For Riders"
        title="Deliver on Your Schedule"
        description="Claim nearby pickups with live map guidance and clear drop checklists."
        ctaLabel="Open Rider Portal"
        to="/rider"
        icon={Bike}
      />
    </section>
  );
}
