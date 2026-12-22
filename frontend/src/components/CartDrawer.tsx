import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Banknote, MapPin, Minus, Plus, Trash2, X } from "lucide-react";
import { ApiError } from "../api/client";
import { orderApi } from "../api/endpoints";
import { CITY_PRESETS, DEFAULT_DELIVERY_FEE } from "../config";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../stores/cartStore";
import { LiveMap } from "./LiveMap";

function generateUuid(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function CartDrawer() {
  const { cart, isOpen, setOpen, subtotal, updateQuantity, clearCart } = useCart();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [street, setStreet] = useState<string>(CITY_PRESETS[0].street);
  const [lat, setLat] = useState<number>(CITY_PRESETS[0].lat);
  const [lng, setLng] = useState<number>(CITY_PRESETS[0].lng);
  const [showMap, setShowMap] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateUuid());

  if (!isOpen) return null;

  const total = subtotal + (cart.items.length > 0 ? DEFAULT_DELIVERY_FEE : 0);

  const handleCheckout = async () => {
    setError(null);
    if (!user) {
      setOpen(false);
      navigate("/login", { state: { from: "/" } });
      return;
    }
    if (user.role !== "CUSTOMER") {
      setError("Only CUSTOMER accounts can place orders.");
      return;
    }
    if (!cart.restaurant || cart.items.length === 0) return;

    setSubmitting(true);
    try {
      const result = await orderApi.create(
        {
          restaurant_id: cart.restaurant.restaurant_id,
          payment_method: "COD",
          delivery_address: { street: street.trim(), lat, lng },
          items: cart.items.map((entry) => ({
            item_id: entry.item.item_id,
            quantity: entry.quantity,
          })),
        },
        idempotencyKey,
      );
      clearCart();
      setIdempotencyKey(generateUuid());
      setOpen(false);
      navigate(`/orders?selected=${encodeURIComponent(result.order.order_id)}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to place order.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-stone-900/40 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4">
          <div>
            <h2 className="text-lg font-bold text-ink">Your Cart</h2>
            {cart.restaurant && (
              <p className="text-xs text-stone-500">From {cart.restaurant.name}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {cart.items.length === 0 ? (
            <div className="flex h-60 flex-col items-center justify-center text-center text-stone-500">
              <p className="text-sm font-medium">Your cart is empty.</p>
              <p className="mt-1 text-xs">Add dishes from any open restaurant to check out.</p>
            </div>
          ) : (
            <div className="space-y-4">
              <ul className="divide-y divide-stone-100">
                {cart.items.map(({ item, quantity }) => (
                  <li key={item.item_id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{item.name}</p>
                      <p className="text-xs text-stone-500">
                        &#8377;{item.price} x {quantity} = &#8377;
                        {(Number(item.price) * quantity).toFixed(2).replace(/\.00$/, "")}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50 p-1">
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.item_id, quantity - 1)}
                        className="rounded p-1 text-stone-600 hover:bg-white"
                      >
                        {quantity === 1 ? (
                          <Trash2 className="h-3.5 w-3.5 text-red-500" />
                        ) : (
                          <Minus className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <span className="w-6 text-center text-xs font-bold">{quantity}</span>
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.item_id, quantity + 1)}
                        className="rounded p-1 text-stone-600 hover:bg-white"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="space-y-3 rounded-xl border border-stone-200 bg-canvas p-3.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-stone-600">
                    <MapPin className="h-3.5 w-3.5 text-brand-600" />
                    Delivery Address
                  </span>
                  <div className="flex gap-1">
                    {CITY_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setStreet(preset.street);
                          setLat(preset.lat);
                          setLng(preset.lng);
                        }}
                        className="rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-stone-600 ring-1 ring-stone-200 hover:bg-brand-50 hover:text-brand-700"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <input
                  type="text"
                  value={street}
                  onChange={(e) => setStreet(e.target.value)}
                  placeholder="Street address"
                  className="w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
                />

                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="0.0001"
                    value={lat}
                    onChange={(e) => setLat(Number(e.target.value))}
                    className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs"
                    aria-label="Latitude"
                  />
                  <input
                    type="number"
                    step="0.0001"
                    value={lng}
                    onChange={(e) => setLng(Number(e.target.value))}
                    className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs"
                    aria-label="Longitude"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setShowMap((v) => !v)}
                  className="text-xs font-semibold text-brand-700 hover:underline"
                >
                  {showMap ? "Hide map picker" : "Pick pin on map"}
                </button>
                {showMap && (
                  <LiveMap
                    restaurant={
                      cart.restaurant?.location
                        ? {
                            lat: cart.restaurant.location.lat,
                            lng: cart.restaurant.location.lng,
                            label: cart.restaurant.name,
                          }
                        : null
                    }
                    destination={{ lat, lng, label: "Drop-off" }}
                    onSelectLocation={(newLat, newLng) => {
                      setLat(newLat);
                      setLng(newLng);
                    }}
                    className="h-44 w-full"
                  />
                )}
              </div>

              <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
                <span className="flex items-center gap-1.5">
                  <Banknote className="h-4 w-4" />
                  Payment Method
                </span>
                <span>Cash on Delivery (COD)</span>
              </div>
            </div>
          )}
        </div>

        {cart.items.length > 0 && (
          <div className="space-y-3 border-t border-stone-200 bg-white px-5 py-4">
            <div className="space-y-1 text-sm">
              <div className="flex justify-between text-stone-600">
                <span>Subtotal</span>
                <span>&#8377;{subtotal.toFixed(2).replace(/\.00$/, "")}</span>
              </div>
              <div className="flex justify-between text-stone-600">
                <span>Delivery fee</span>
                <span>&#8377;{DEFAULT_DELIVERY_FEE}</span>
              </div>
              <div className="flex justify-between border-t border-stone-100 pt-2 text-base font-bold text-ink">
                <span>Total (server-verified)</span>
                <span>&#8377;{total.toFixed(2).replace(/\.00$/, "")}</span>
              </div>
            </div>

            {error && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {error}
              </p>
            )}

            <button
              type="button"
              disabled={submitting}
              onClick={handleCheckout}
              className="w-full rounded-xl bg-brand-600 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-60"
            >
              {submitting ? "Placing Order..." : user ? "Place COD Order" : "Sign in to Checkout"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
