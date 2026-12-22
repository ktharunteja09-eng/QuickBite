import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { orderApi } from "../api/endpoints";
import { CITY_PRESETS, DEFAULT_CITY, STORAGE_KEYS, type CityPreset } from "../config";
import type { Order, OrderStatus } from "../types";
import { useAuth } from "./AuthContext";
import { useSocket } from "./SocketContext";

export const TERMINAL_ORDER_STATUSES = new Set<OrderStatus>([
  "DELIVERED",
  "CANCELLED",
  "REJECTED",
]);

interface StorefrontContextValue {
  selectedCity: CityPreset;
  setSelectedCity: (city: CityPreset) => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  searchFocusTick: number;
  requestMobileSearchFocus: () => void;
  recentOrders: Order[];
  activeOrder: Order | null;
  ordersLoaded: boolean;
  refreshOrders: () => Promise<void>;
}

const StorefrontContext = createContext<StorefrontContextValue | null>(null);

function loadInitialCity(): CityPreset {
  try {
    const saved = sessionStorage.getItem(STORAGE_KEYS.CITY);
    if (!saved) return DEFAULT_CITY;
    const match = CITY_PRESETS.find((c) => c.label === saved);
    return match || DEFAULT_CITY;
  } catch {
    return DEFAULT_CITY;
  }
}

export function StorefrontProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { socket } = useSocket();

  const [selectedCity, setSelectedCityState] = useState<CityPreset>(loadInitialCity);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocusTick, setSearchFocusTick] = useState(0);
  const [recentOrders, setRecentOrders] = useState<Order[]>([]);
  const [ordersLoaded, setOrdersLoaded] = useState(false);

  const requestMobileSearchFocus = useCallback(() => {
    setSearchFocusTick((t) => t + 1);
  }, []);

  const setSelectedCity = useCallback((city: CityPreset) => {
    setSelectedCityState(city);
    try {
      sessionStorage.setItem(STORAGE_KEYS.CITY, city.label);
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const refreshOrders = useCallback(async () => {
    if (!user || user.role !== "CUSTOMER") {
      setRecentOrders([]);
      setOrdersLoaded(true);
      return;
    }
    try {
      const res = await orderApi.listMine({ limit: 15 });
      setRecentOrders(res.items);
    } catch {
      // Keep previous list on transient failures.
    } finally {
      setOrdersLoaded(true);
    }
  }, [user]);

  useEffect(() => {
    void refreshOrders();
  }, [refreshOrders]);

  useEffect(() => {
    if (!socket || !user || user.role !== "CUSTOMER") return;
    const handleUpdated = (payload: { order_id: string; status: OrderStatus }) => {
      setRecentOrders((prev) =>
        prev.map((order) =>
          order.order_id === payload.order_id ? { ...order, status: payload.status } : order,
        ),
      );
    };
    socket.on("order:updated", handleUpdated);
    socket.on("order:cancelled", handleUpdated);
    return () => {
      socket.off("order:updated", handleUpdated);
      socket.off("order:cancelled", handleUpdated);
    };
  }, [socket, user]);

  const activeOrder = useMemo(
    () => recentOrders.find((order) => !TERMINAL_ORDER_STATUSES.has(order.status)) || null,
    [recentOrders],
  );

  const value = useMemo(
    () => ({
      selectedCity,
      setSelectedCity,
      searchQuery,
      setSearchQuery,
      searchFocusTick,
      requestMobileSearchFocus,
      recentOrders,
      activeOrder,
      ordersLoaded,
      refreshOrders,
    }),
    [
      selectedCity,
      setSelectedCity,
      searchQuery,
      searchFocusTick,
      requestMobileSearchFocus,
      recentOrders,
      activeOrder,
      ordersLoaded,
      refreshOrders,
    ],
  );

  return <StorefrontContext.Provider value={value}>{children}</StorefrontContext.Provider>;
}

export function useStorefront(): StorefrontContextValue {
  const ctx = useContext(StorefrontContext);
  if (!ctx) throw new Error("useStorefront must be used within StorefrontProvider");
  return ctx;
}
