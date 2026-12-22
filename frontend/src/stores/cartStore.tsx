import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { STORAGE_KEYS } from "../config";
import type { MenuItem, Restaurant } from "../types";

export interface CartEntry {
  item: MenuItem;
  quantity: number;
}

type CartRestaurant = Pick<
  Restaurant,
  | "restaurant_id"
  | "name"
  | "avg_prep_mins"
  | "location"
  | "delivery_radius_km"
  | "packing_fee"
  | "free_delivery_within_km"
  | "free_item_threshold"
  | "free_item_name"
>;

interface CartState {
  restaurant: CartRestaurant | null;
  items: CartEntry[];
}

interface PendingConflict {
  restaurant: CartRestaurant;
  item: MenuItem;
}

interface CartContextValue {
  cart: CartState;
  isOpen: boolean;
  setOpen: (open: boolean) => void;
  totalItems: number;
  subtotal: number;
  addItem: (restaurant: CartRestaurant, item: MenuItem) => void;
  updateQuantity: (itemId: string, quantity: number) => void;
  clearCart: () => void;
}

const EMPTY_CART: CartState = { restaurant: null, items: [] };

const CartContext = createContext<CartContextValue | null>(null);

function loadInitialCart(): CartState {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CART);
    if (!raw) return EMPTY_CART;
    const parsed = JSON.parse(raw) as CartState;
    if (!Array.isArray(parsed.items)) return EMPTY_CART;
    return parsed;
  } catch {
    return EMPTY_CART;
  }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart] = useState<CartState>(loadInitialCart);
  const [isOpen, setOpen] = useState(false);
  const [pendingConflict, setPendingConflict] = useState<PendingConflict | null>(null);
  const cartRef = useRef(cart);
  cartRef.current = cart;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.CART, JSON.stringify(cart));
    } catch {
      // Ignore storage errors.
    }
  }, [cart]);

  const addItem = useCallback((restaurant: CartRestaurant, item: MenuItem) => {
    const current = cartRef.current;
    if (
      current.restaurant &&
      current.items.length > 0 &&
      current.restaurant.restaurant_id !== restaurant.restaurant_id
    ) {
      setPendingConflict({ restaurant, item });
      return;
    }

    setCart((prev) => {
      const existing = prev.items.find((entry) => entry.item.item_id === item.item_id);
      if (existing) {
        return {
          restaurant,
          items: prev.items.map((entry) =>
            entry.item.item_id === item.item_id
              ? { ...entry, quantity: Math.min(entry.quantity + 1, 50) }
              : entry,
          ),
        };
      }
      return { restaurant, items: [...prev.items, { item, quantity: 1 }] };
    });
  }, []);

  const confirmReplaceCart = useCallback(() => {
    if (!pendingConflict) return;
    setCart({
      restaurant: pendingConflict.restaurant,
      items: [{ item: pendingConflict.item, quantity: 1 }],
    });
    setPendingConflict(null);
  }, [pendingConflict]);

  const updateQuantity = useCallback((itemId: string, quantity: number) => {
    setCart((prev) => {
      if (quantity <= 0) {
        const nextItems = prev.items.filter((entry) => entry.item.item_id !== itemId);
        return nextItems.length === 0 ? EMPTY_CART : { ...prev, items: nextItems };
      }
      return {
        ...prev,
        items: prev.items.map((entry) =>
          entry.item.item_id === itemId ? { ...entry, quantity: Math.min(quantity, 50) } : entry,
        ),
      };
    });
  }, []);

  const clearCart = useCallback(() => {
    setCart(EMPTY_CART);
  }, []);

  const totalItems = useMemo(
    () => cart.items.reduce((sum, entry) => sum + entry.quantity, 0),
    [cart.items],
  );
  const subtotal = useMemo(
    () => cart.items.reduce((sum, entry) => sum + Number(entry.item.price) * entry.quantity, 0),
    [cart.items],
  );

  const value = useMemo(
    () => ({ cart, isOpen, setOpen, totalItems, subtotal, addItem, updateQuantity, clearCart }),
    [cart, isOpen, totalItems, subtotal, addItem, updateQuantity, clearCart],
  );

  return (
    <CartContext.Provider value={value}>
      {children}

      {/* Non-blocking multi-restaurant cart conflict prompt (StrictMode-safe) */}
      <Dialog.Root
        open={Boolean(pendingConflict)}
        onOpenChange={(open) => {
          if (!open) setPendingConflict(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-ink/45 backdrop-blur-[2px]" />
          <Dialog.Content
            aria-label="Replace cart items"
            className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-xl border border-subtle bg-surface p-6 shadow-float outline-none"
          >
            <Dialog.Title className="font-display text-lg font-extrabold text-ink">
              Replace cart items?
            </Dialog.Title>
            <Dialog.Description className="mt-2 text-sm text-muted">
              Your cart currently contains dishes from{" "}
              <strong className="text-ink">{cart.restaurant?.name}</strong>. Clear it and add{" "}
              <strong className="text-ink">{pendingConflict?.item.name}</strong> from{" "}
              <strong className="text-ink">{pendingConflict?.restaurant.name}</strong>?
            </Dialog.Description>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingConflict(null)}
                className="min-h-[40px] rounded-pill border border-subtle bg-canvas px-4 py-1.5 text-xs font-bold text-ink hover:bg-hero"
              >
                Keep Current
              </button>
              <button
                type="button"
                onClick={confirmReplaceCart}
                className="min-h-[40px] rounded-pill bg-brand-600 px-4 py-1.5 text-xs font-bold text-white shadow-card hover:bg-brand-700"
              >
                Replace Cart
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </CartContext.Provider>
  );
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
