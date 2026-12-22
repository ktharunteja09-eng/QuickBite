import { useEffect, useState } from "react";
import { Snowflake, UtensilsCrossed } from "lucide-react";
import { APP_NAME } from "../config";
import { useTheme } from "../context/ThemeContext";

interface AuthPhotoPanelProps {
  headline: string;
  alt: string;
}

export function AuthPhotoPanel({ headline, alt }: AuthPhotoPanelProps) {
  const { isChristmas } = useTheme();
  const src = isChristmas ? "/images/ui/auth-christmas.webp" : "/images/ui/auth-feast.webp";
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <div className="brand-hero-gradient relative hidden overflow-hidden md:col-span-5 md:block">
      {!failed && (
        <img
          src={src}
          alt={alt}
          width={900}
          height={1200}
          loading="eager"
          decoding="async"
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-300"
        />
      )}

      {/* Top and bottom dark gradient scrim for crisp white typography */}
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink/95 via-ink/35 to-ink/50"
        aria-hidden="true"
      />

      <div className="relative z-10 flex h-full flex-col justify-between p-7 text-white">
        <span className="inline-flex w-fit items-center gap-2 font-display text-lg font-bold">
          <span className="flex h-9 w-9 items-center justify-center rounded-md bg-brand-600 text-white shadow-card">
            <UtensilsCrossed className="h-4 w-4" aria-hidden="true" />
          </span>
          <span>{APP_NAME}</span>
          {isChristmas && (
            <Snowflake className="h-4 w-4 text-gold" aria-hidden="true" />
          )}
        </span>

        <div>
          <p className="font-display text-xl font-bold leading-snug">{headline}</p>
          <p className="mt-3 text-xs font-medium text-white/85">
            12 Local Kitchens &middot; Live Order Tracking &middot; Cash on Delivery
          </p>
        </div>
      </div>
    </div>
  );
}
