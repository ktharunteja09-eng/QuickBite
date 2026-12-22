export type UserRole = "CUSTOMER" | "RESTAURANT" | "RIDER" | "ADMIN";
export type SelfRegisterRole = "CUSTOMER" | "RESTAURANT" | "RIDER";

export interface User {
  user_id: string;
  email: string;
  full_name: string;
  phone?: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
}

export interface AuthResponse {
  user: User;
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}

export interface GeoLocation {
  address: string;
  lat: number;
  lng: number;
}

export interface DeliveryAddress {
  street: string;
  lat: number;
  lng: number;
}

export interface Restaurant {
  restaurant_id: string;
  owner_id?: string;
  name: string;
  cuisine: string;
  is_open: "OPEN" | "CLOSED";
  rating?: number;
  avg_prep_mins?: number;
  location?: GeoLocation;
  cover_image_key?: string | null;
  cover_image_url?: string | null;
  created_at?: string;
}

export interface MenuItem {
  restaurant_id: string;
  item_id: string;
  name: string;
  description: string;
  price: number;
  category: string;
  is_veg: boolean;
  is_available: boolean;
  image_key?: string | null;
  image_url?: string | null;
}

export type OrderStatus =
  | "PLACED"
  | "CONFIRMED"
  | "REJECTED"
  | "CANCELLED"
  | "PREPARING"
  | "READY_FOR_PICKUP"
  | "RIDER_ASSIGNED"
  | "PICKED_UP"
  | "DELIVERED";

export interface OrderItem {
  item_id: string;
  name: string;
  quantity: number;
  unit_price: number;
}

export interface RiderLocation {
  order_id: string;
  lat: number;
  lng: number;
  updated_at: string;
  heading?: number;
  speed_kmh?: number;
  eta_minutes?: number;
}

export interface Order {
  order_id: string;
  customer_id?: string;
  customer_name?: string;
  customer_phone?: string;
  restaurant_id: string;
  owner_id?: string;
  restaurant_name?: string;
  restaurant_location?: GeoLocation;
  rider_id?: string;
  rider_name?: string;
  status: OrderStatus;
  status_created_at?: string;
  payment_method?: "COD";
  items?: OrderItem[];
  subtotal?: number;
  delivery_fee?: number;
  total_amount?: number;
  delivery_address?: DeliveryAddress;
  eta_minutes?: number;
  rider_location?: RiderLocation;
  created_at: string;
  updated_at?: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  next_cursor: string | null;
}

export interface PresignedUploadResponse {
  url: string;
  fields: Record<string, string>;
  object_key: string;
  content_type: string;
  max_bytes: number;
  expires_in: number;
}

export interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
    request_id?: string;
  };
}
