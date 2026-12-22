export const APP_NAME: string = import.meta.env.VITE_APP_NAME?.trim() || "QuickBite";
export const API_BASE_URL: string = (import.meta.env.VITE_API_BASE_URL?.trim() || "/api/v1").replace(
  /\/+$/,
  "",
);
export const SOCKET_URL: string = import.meta.env.VITE_SOCKET_URL?.trim() || "";

export const DEFAULT_DELIVERY_FEE = 40;

export interface CityPreset {
  readonly label: string;
  readonly street: string;
  readonly lat: number;
  readonly lng: number;
}

export const CITY_PRESETS: readonly CityPreset[] = [
  { label: "Tirupati", street: "12 MG Road, Sector 4, Tirupati", lat: 13.6288, lng: 79.4192 },
  { label: "Hyderabad", street: "Plot 42, Jubilee Hills, Hyderabad", lat: 17.4319, lng: 78.4073 },
];

export const DEFAULT_CITY: CityPreset = CITY_PRESETS[0];

export interface CuisineCategory {
  readonly key: string;
  readonly label: string;
  readonly keywords: readonly string[];
  readonly icon: "all" | "biryani" | "south-indian" | "seafood" | "pizza" | "pan-asian";
}

export const CUISINE_CATEGORIES: readonly CuisineCategory[] = [
  { key: "ALL", label: "All", keywords: [], icon: "all" },
  {
    key: "Biryani",
    label: "Biryani",
    keywords: ["biryani", "hyderabadi", "north indian"],
    icon: "biryani",
  },
  {
    key: "South Indian",
    label: "South Indian",
    keywords: ["south indian", "dosa", "tiffin", "breakfast"],
    icon: "south-indian",
  },
  {
    key: "Seafood",
    label: "Seafood",
    keywords: ["seafood", "coastal", "andhra"],
    icon: "seafood",
  },
  {
    key: "Pizza",
    label: "Pizza",
    keywords: ["pizza", "italian", "wood-fired"],
    icon: "pizza",
  },
  {
    key: "Pan-Asian",
    label: "Pan-Asian",
    keywords: ["pan-asian", "indo-chinese", "chinese", "wok"],
    icon: "pan-asian",
  },
];

export const STORAGE_KEYS = {
  ACCESS_TOKEN: "quickbite_access_token",
  REFRESH_TOKEN: "quickbite_refresh_token",
  USER: "quickbite_user",
  CART: "quickbite_cart",
  CITY: "quickbite_selected_city",
  THEME: "qb_christmas_theme",
} as const;
