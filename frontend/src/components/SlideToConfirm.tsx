import { useRef, useState } from "react";
import { ChevronRight } from "lucide-react";

export interface SlideToConfirmProps {
  label?: string;
  fallbackLabel?: string;
  variant?: "brand" | "veg" | "ink";
  disabled?: boolean;
  onConfirm: () => void;
}

const VARIANT_STYLES = {
  brand: {
    track: "border-brand-200 bg-brand-50",
    fill: "bg-brand-600/20",
    text: "text-brand-700",
    knob: "bg-brand-600 hover:bg-brand-700",
    link: "text-brand-600",
  },
  veg: {
    track: "border-veg/35 bg-brand-50",
    fill: "bg-veg/20",
    text: "text-veg",
    knob: "bg-veg hover:opacity-90",
    link: "text-veg",
  },
  ink: {
    track: "border-subtle bg-hero",
    fill: "bg-ink/15",
    text: "text-ink",
    knob: "bg-ink hover:opacity-90",
    link: "text-ink",
  },
} as const;

/** Reusable pointer-draggable slide-to-confirm control with accessible fallback. */
export function SlideToConfirm({
  label = "Slide to confirm",
  fallbackLabel = "Or click to confirm",
  variant = "brand",
  disabled = false,
  onConfirm,
}: SlideToConfirmProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [progress, setProgress] = useState(0);
  const styles = VARIANT_STYLES[variant];

  const updateFromClientX = (clientX: number) => {
    const track = trackRef.current;
    if (!track) return 0;
    const rect = track.getBoundingClientRect();
    const usable = Math.max(rect.width - 44, 1);
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left - 22) / usable));
    setProgress(ratio);
    return ratio;
  };

  const triggerConfirm = () => {
    setProgress(0);
    onConfirm();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!draggingRef.current || disabled) return;
    updateFromClientX(e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!draggingRef.current || disabled) return;
    draggingRef.current = false;
    const ratio = updateFromClientX(e.clientX);
    if (ratio >= 0.8) {
      triggerConfirm();
    } else {
      setProgress(0);
    }
  };

  return (
    <div className="space-y-1.5">
      <div
        ref={trackRef}
        className={`relative flex h-12 w-full select-none items-center overflow-hidden rounded-pill border px-1 ${styles.track}`}
      >
        <div
          className={`absolute inset-y-0 left-0 rounded-pill transition-all duration-75 ${styles.fill}`}
          style={{ width: `${Math.max(progress * 100, 0)}%` }}
        />
        <span className={`pointer-events-none w-full px-12 text-center text-xs font-extrabold ${styles.text}`}>
          {label}
        </span>
        <button
          type="button"
          disabled={disabled}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => {
            draggingRef.current = false;
            setProgress(0);
          }}
          onKeyDown={(e) => {
            if (!disabled && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              triggerConfirm();
            }
          }}
          aria-label={label}
          style={{ left: `calc(${progress} * (100% - 46px) + 4px)` }}
          className={`absolute top-1 flex h-10 w-10 cursor-grab touch-none items-center justify-center rounded-pill text-white shadow-card transition-colors active:cursor-grabbing disabled:opacity-50 ${styles.knob}`}
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="flex justify-end">
        <button
          type="button"
          disabled={disabled}
          onClick={triggerConfirm}
          className={`text-[11px] font-semibold hover:underline disabled:opacity-50 ${styles.link}`}
        >
          {fallbackLabel}
        </button>
      </div>
    </div>
  );
}
