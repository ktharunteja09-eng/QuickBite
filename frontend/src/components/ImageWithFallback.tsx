import { useState } from "react";
import { UtensilsCrossed } from "lucide-react";

interface ImageWithFallbackProps {
  src?: string | null;
  alt: string;
  className?: string;
}

export function ImageWithFallback({ src, alt, className = "" }: ImageWithFallbackProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-brand-50 via-amber-50 to-stone-100 text-brand-600/70 ${className}`}
        aria-label={alt}
      >
        <UtensilsCrossed className="h-7 w-7" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
}
