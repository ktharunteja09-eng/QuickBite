export const APP_NAME: string = import.meta.env.VITE_APP_NAME?.trim() || "FoodApp";
export const API_BASE_URL: string = (import.meta.env.VITE_API_BASE_URL?.trim() || "/api/v1").replace(
  /\/+$/,
  "",
);
export const SOCKET_URL: string = import.meta.env.VITE_SOCKET_URL?.trim() || "";

export const DEFAULT_DELIVERY_FEE = 40;

export const CITY_PRESETS = [
  { label: "Tirupati", street: "12 MG Road, Sector 4, Tirupati", lat: 13.6288, lng: 79.4192 },
  { label: "Hyderabad", street: "Plot 42, Jubilee Hills, Hyderabad", lat: 17.4319, lng: 78.4073 },
] as const;

export const STORAGE_KEYS = {
  ACCESS_TOKEN: "foodapp_access_token",
  REFRESH_TOKEN: "foodapp_refresh_token",
  USER: "foodapp_user",
  CART: "foodapp_cart",
} as const;
