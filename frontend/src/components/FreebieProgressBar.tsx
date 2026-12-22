import { CheckCircle2, Gift } from "lucide-react";

interface FreebieProgressBarProps {
  subtotal: number;
  threshold?: number | null;
  freeItemName?: string | null;
  className?: string;
}

export function FreebieProgressBar({
  subtotal,
  threshold,
  freeItemName,
  className = "",
}: FreebieProgressBarProps) {
  const name = freeItemName?.trim() || "";
  if (!name || typeof threshold !== "number" || threshold <= 0) {
    return null;
  }

  const remaining = Math.max(0, threshold - subtotal);
  const unlocked = remaining <= 0;
  const pct = Math.min(100, Math.max(0, Math.round((subtotal / threshold) * 100)));

  return (
    <div
      className={`rounded-lg border px-3.5 py-2.5 ${
        unlocked
          ? "border-veg/35 bg-brand-50 text-veg"
          : "border-brand-200 bg-brand-50/70 text-ink"
      } ${className}`}
      aria-live="polite"
    >
      <div className="flex items-center gap-2 text-xs font-bold">
        {unlocked ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-veg" aria-hidden="true" />
        ) : (
          <Gift className="h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />
        )}
        <span className="tabular-nums">
          {unlocked
            ? `Unlocked! FREE ${name} added with your order`
            : `Add ₹${Math.ceil(remaining)} more for a FREE ${name}!`}
        </span>
      </div>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-pill bg-surface/90">
        <div
          className={`h-full rounded-pill transition-all duration-500 ${
            unlocked ? "bg-veg" : "bg-brand-600"
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
