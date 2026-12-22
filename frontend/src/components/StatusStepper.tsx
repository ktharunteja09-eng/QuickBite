import { Check, XCircle } from "lucide-react";
import type { OrderStatus } from "../types";

export const ORDER_FLOW_STEPS: Array<{ status: OrderStatus; label: string }> = [
  { status: "PLACED", label: "Placed" },
  { status: "CONFIRMED", label: "Confirmed" },
  { status: "PREPARING", label: "Preparing" },
  { status: "READY_FOR_PICKUP", label: "Ready" },
  { status: "RIDER_ASSIGNED", label: "Rider Assigned" },
  { status: "PICKED_UP", label: "Picked Up" },
  { status: "DELIVERED", label: "Delivered" },
];

export function statusBadgeClasses(status: OrderStatus): string {
  switch (status) {
    case "DELIVERED":
      return "bg-emerald-50 text-emerald-700 ring-emerald-200";
    case "CANCELLED":
    case "REJECTED":
      return "bg-red-50 text-red-700 ring-red-200";
    case "READY_FOR_PICKUP":
    case "RIDER_ASSIGNED":
    case "PICKED_UP":
      return "bg-blue-50 text-blue-700 ring-blue-200";
    default:
      return "bg-amber-50 text-amber-800 ring-amber-200";
  }
}

export function StatusStepper({ status }: { status: OrderStatus }) {
  if (status === "CANCELLED" || status === "REJECTED") {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-700">
        <XCircle className="h-5 w-5 shrink-0" />
        Order was {status === "CANCELLED" ? "cancelled" : "rejected"}.
      </div>
    );
  }

  const currentIdx = ORDER_FLOW_STEPS.findIndex((step) => step.status === status);

  return (
    <div className="overflow-x-auto pb-2">
      <ol className="flex min-w-[540px] items-center justify-between gap-2">
        {ORDER_FLOW_STEPS.map((step, idx) => {
          const isCompleted = idx < currentIdx || status === "DELIVERED";
          const isCurrent = idx === currentIdx && status !== "DELIVERED";
          return (
            <li key={step.status} className="flex flex-1 flex-col items-center text-center">
              <div className="flex w-full items-center">
                <div
                  className={`h-0.5 flex-1 ${
                    idx === 0
                      ? "bg-transparent"
                      : idx <= currentIdx
                        ? "bg-brand-600"
                        : "bg-stone-200"
                  }`}
                />
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold transition ${
                    isCompleted
                      ? "border-brand-600 bg-brand-600 text-white"
                      : isCurrent
                        ? "border-brand-600 bg-brand-50 text-brand-700 ring-4 ring-brand-100"
                        : "border-stone-300 bg-white text-stone-400"
                  }`}
                >
                  {isCompleted ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                </span>
                <div
                  className={`h-0.5 flex-1 ${
                    idx === ORDER_FLOW_STEPS.length - 1
                      ? "bg-transparent"
                      : idx < currentIdx
                        ? "bg-brand-600"
                        : "bg-stone-200"
                  }`}
                />
              </div>
              <span
                className={`mt-1.5 text-[11px] font-medium ${
                  isCompleted || isCurrent ? "text-ink" : "text-stone-400"
                }`}
              >
                {step.label}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
