import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { STORAGE_KEYS } from "../config";
import type { MenuItem, Restaurant } from "../types";

export interface CartEntry {
  item: MenuItem;
  quantity: number;
}

interface CartState {
  restaurant: Pick<Restaurant, "restaurant_id" | "name" | "avg_prep_mins" | "location"> | null;
  items: CartEntry[];
}

interface CartContextValue {
  cart: CartState;
  isOpen: boolean;
  setOpen: (open: boolean) => void;
  totalItems: number;
  subtotal: number;
  addItem: (
    restaurant: Pick<Restaurant, "restaurant_id" | "name" | "avg_prep_mins" | "location">,
    item: MenuItem,
  ) => void;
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

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.CART, JSON.stringify(cart));
    } catch {
      // Ignore storage errors.
    }
  }, [cart]);

  const addItem = useCallback(
    (
      restaurant: Pick<Restaurant, "restaurant_id" | "name" | "avg_prep_mins" | "location">,
      item: MenuItem,
    ) => {
      setCart((prev) => {
        if (prev.restaurant && prev.restaurant.restaurant_id !== restaurant.restaurant_id) {
          const confirmed = window.confirm(
            `Your cart contains items from ${prev.restaurant.name}. Replace it with items from ${restaurant.name}?`,
          );
          if (!confirmed) return prev;
          return { restaurant, items: [{ item, quantity: 1 }] };
        }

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
    },
    [],
  );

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

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
