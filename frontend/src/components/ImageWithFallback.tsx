import { useState } from "react";
import { UtensilsCrossed } from "lucide-react";

interface ImageWithFallbackProps {
  src?: string | null;
  alt: string;
  className?: string;
  width?: number;
  height?: number;
  fetchPriority?: "high" | "low" | "auto";
  loading?: "lazy" | "eager";
}

export function ImageWithFallback({
  src,
  alt,
  className = "",
  width,
  height,
  fetchPriority,
  loading = "lazy",
}: ImageWithFallbackProps) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-hero text-muted ${className}`}
        role="img"
        aria-label={alt}
      >
        <UtensilsCrossed className="h-7 w-7 opacity-60" aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading={fetchPriority === "high" ? "eager" : loading}
      decoding="async"
      fetchPriority={fetchPriority}
      onLoad={() => setLoaded(true)}
      onError={() => setFailed(true)}
      className={`object-cover transition-opacity duration-300 ${
        loaded ? "opacity-100" : "opacity-0"
      } ${className}`}
    />
  );
}
