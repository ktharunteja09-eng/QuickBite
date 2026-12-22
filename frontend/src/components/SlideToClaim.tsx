import { SlideToConfirm } from "./SlideToConfirm";

interface SlideToClaimProps {
  label?: string;
  disabled?: boolean;
  onClaim: () => void;
}

/** Backwards-compatible wrapper around SlideToConfirm for pickup claiming. */
export function SlideToClaim({
  label = "Slide to claim pickup",
  disabled = false,
  onClaim,
}: SlideToClaimProps) {
  return (
    <SlideToConfirm
      label={label}
      fallbackLabel="Or click to claim"
      variant="brand"
      disabled={disabled}
      onConfirm={onClaim}
    />
  );
}
