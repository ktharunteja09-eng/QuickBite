import { apiRequest } from "./client";
import type {
  AuthResponse,
  DeliveryAddress,
  GeoLocation,
  MenuItem,
  Order,
  OrderStatus,
  PaginatedResponse,
  PresignedUploadResponse,
  Restaurant,
  RiderLocation,
  SearchResponse,
  SelfRegisterRole,
  User,
} from "../types";

export const authApi = {
  register(payload: {
    full_name: string;
    email: string;
    phone?: string;
    password: string;
    role: SelfRegisterRole;
  }): Promise<AuthResponse> {
    return apiRequest<AuthResponse>("/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuth: true,
    });
  },

  login(payload: { email: string; password: string }): Promise<AuthResponse> {
    return apiRequest<AuthResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuth: true,
    });
  },

  logout(refreshToken?: string | null): Promise<{ status: string }> {
    return apiRequest<{ status: string }>("/auth/logout", {
      method: "POST",
      body: JSON.stringify(refreshToken ? { refresh_token: refreshToken } : {}),
      retryOn401: false,
    });
  },

  me(): Promise<{ user: User }> {
    return apiRequest<{ user: User }>("/auth/me");
  },
};

export const restaurantApi = {
  list(params: { limit?: number; cursor?: string | null; is_open?: "OPEN" | "CLOSED" } = {}) {
    const query = new URLSearchParams();
    if (params.limit) query.set("limit", String(params.limit));
    if (params.cursor) query.set("cursor", params.cursor);
    if (params.is_open) query.set("is_open", params.is_open);
    const qs = query.toString();
    return apiRequest<PaginatedResponse<Restaurant>>(`/restaurants${qs ? `?${qs}` : ""}`, {
      skipAuth: true,
    });
  },

  listMine(params: { limit?: number; cursor?: string | null } = {}) {
    const query = new URLSearchParams();
    if (params.limit) query.set("limit", String(params.limit));
    if (params.cursor) query.set("cursor", params.cursor);
    const qs = query.toString();
    return apiRequest<PaginatedResponse<Restaurant>>(`/restaurants/mine${qs ? `?${qs}` : ""}`);
  },

  detail(restaurantId: string) {
    return apiRequest<{ restaurant: Restaurant; menu: MenuItem[] }>(
      `/restaurants/${encodeURIComponent(restaurantId)}`,
      { skipAuth: true },
    );
  },

  menu(restaurantId: string) {
    return apiRequest<{ restaurant_id: string; items: MenuItem[]; total: number }>(
      `/restaurants/${encodeURIComponent(restaurantId)}/menu`,
      { skipAuth: true },
    );
  },

  create(payload: {
    name: string;
    cuisine: string;
    avg_prep_mins: number;
    location: GeoLocation;
    is_open?: "OPEN" | "CLOSED";
  }) {
    return apiRequest<{ restaurant: Restaurant }>("/restaurants", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  update(
    restaurantId: string,
    payload: Partial<{
      name: string;
      cuisine: string;
      avg_prep_mins: number;
      location: GeoLocation;
      is_open: "OPEN" | "CLOSED";
      cover_image_key: string | null;
    }>,
  ) {
    return apiRequest<{ restaurant: Restaurant }>(
      `/restaurants/${encodeURIComponent(restaurantId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
  },

  addMenuItem(
    restaurantId: string,
    payload: {
      name: string;
      description: string;
      price: number;
      category: string;
      is_veg: boolean;
      is_available: boolean;
      image_key?: string | null;
    },
  ) {
    return apiRequest<{ item: MenuItem }>(
      `/restaurants/${encodeURIComponent(restaurantId)}/menu`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  updateMenuItem(
    restaurantId: string,
    itemId: string,
    payload: Partial<{
      name: string;
      description: string;
      price: number;
      category: string;
      is_veg: boolean;
      is_available: boolean;
      image_key: string | null;
    }>,
  ) {
    return apiRequest<{ item: MenuItem }>(
      `/restaurants/${encodeURIComponent(restaurantId)}/menu/${encodeURIComponent(itemId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
  },

  deleteMenuItem(restaurantId: string, itemId: string) {
    return apiRequest<{ deleted: boolean; item_id: string }>(
      `/restaurants/${encodeURIComponent(restaurantId)}/menu/${encodeURIComponent(itemId)}`,
      { method: "DELETE" },
    );
  },

  requestUploadUrl(restaurantId: string, payload: { content_type: string; file_size?: number }) {
    return apiRequest<PresignedUploadResponse>(
      `/restaurants/${encodeURIComponent(restaurantId)}/upload-url`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },
};

export const searchApi = {
  query(q: string, limit = 20): Promise<SearchResponse> {
    const params = new URLSearchParams({ q, limit: String(limit) });
    return apiRequest<SearchResponse>(`/search?${params.toString()}`, { skipAuth: true });
  },
};

export async function uploadFileToPresignedPost(
  presigned: PresignedUploadResponse,
  file: File,
): Promise<string> {
  const formData = new FormData();
  for (const [key, value] of Object.entries(presigned.fields)) {
    formData.append(key, value);
  }
  formData.append("file", file);

  const response = await fetch(presigned.url, {
    method: "POST",
    body: formData,
  });
  if (!response.ok) {
    throw new Error(`Upload to object storage failed (HTTP ${response.status}).`);
  }
  return presigned.object_key;
}

export const orderApi = {
  create(
    payload: {
      restaurant_id: string;
      payment_method: "COD";
      delivery_address: DeliveryAddress;
      items: Array<{ item_id: string; quantity: number }>;
    },
    idempotencyKey: string,
  ) {
    return apiRequest<{ order: Order }>("/orders", {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(payload),
    });
  },

  listMine(params: { limit?: number; cursor?: string | null } = {}) {
    const query = new URLSearchParams();
    if (params.limit) query.set("limit", String(params.limit));
    if (params.cursor) query.set("cursor", params.cursor);
    const qs = query.toString();
    return apiRequest<PaginatedResponse<Order>>(`/orders/my${qs ? `?${qs}` : ""}`);
  },

  listByRestaurant(
    restaurantId: string,
    params: { status?: OrderStatus; limit?: number; cursor?: string | null } = {},
  ) {
    const query = new URLSearchParams();
    if (params.status) query.set("status", params.status);
    if (params.limit) query.set("limit", String(params.limit));
    if (params.cursor) query.set("cursor", params.cursor);
    const qs = query.toString();
    return apiRequest<PaginatedResponse<Order>>(
      `/orders/restaurant/${encodeURIComponent(restaurantId)}${qs ? `?${qs}` : ""}`,
    );
  },

  listAvailable(params: { limit?: number; cursor?: string | null } = {}) {
    const query = new URLSearchParams();
    if (params.limit) query.set("limit", String(params.limit));
    if (params.cursor) query.set("cursor", params.cursor);
    const qs = query.toString();
    return apiRequest<PaginatedResponse<Order>>(`/orders/available${qs ? `?${qs}` : ""}`);
  },

  listRiderMine(params: { limit?: number; cursor?: string | null } = {}) {
    const query = new URLSearchParams();
    if (params.limit) query.set("limit", String(params.limit));
    if (params.cursor) query.set("cursor", params.cursor);
    const qs = query.toString();
    return apiRequest<PaginatedResponse<Order>>(`/orders/rider/my${qs ? `?${qs}` : ""}`);
  },

  detail(orderId: string) {
    return apiRequest<{ order: Order }>(`/orders/${encodeURIComponent(orderId)}`);
  },

  location(orderId: string) {
    return apiRequest<{ order_id: string; location: RiderLocation | null }>(
      `/orders/${encodeURIComponent(orderId)}/location`,
    );
  },

  updateStatus(orderId: string, status: OrderStatus) {
    return apiRequest<{ order: Order }>(`/orders/${encodeURIComponent(orderId)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
  },

  cancel(orderId: string) {
    return apiRequest<{ order: Order }>(`/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: "POST",
    });
  },

  claim(orderId: string) {
    return apiRequest<{ order: Order }>(`/orders/${encodeURIComponent(orderId)}/claim`, {
      method: "POST",
    });
  },

  pickup(orderId: string) {
    return apiRequest<{ order: Order }>(`/orders/${encodeURIComponent(orderId)}/pickup`, {
      method: "POST",
    });
  },

  complete(orderId: string) {
    return apiRequest<{ order: Order }>(`/orders/${encodeURIComponent(orderId)}/complete`, {
      method: "POST",
    });
  },

  review(orderId: string, payload: { rating: number; comment?: string }) {
    return apiRequest<{
      order: Order;
      restaurant_rating: { rating: number; rating_count: number };
    }>(`/orders/${encodeURIComponent(orderId)}/review`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  postRiderLocation(
    orderId: string,
    payload: { lat: number; lng: number; heading?: number; speed_kmh?: number },
  ) {
    return apiRequest<{ location: RiderLocation }>(
      `/delivery/${encodeURIComponent(orderId)}/location`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },
};
