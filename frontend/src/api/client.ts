import { API_BASE_URL, STORAGE_KEYS } from "../config";
import type { ApiErrorBody, AuthResponse } from "../types";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

type TokenListener = (tokens: AuthResponse | null) => void;

let tokenListener: TokenListener | null = null;
let refreshInFlight: Promise<string | null> | null = null;

export function setTokenListener(listener: TokenListener | null): void {
  tokenListener = listener;
}

export function getStoredAccessToken(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN);
  } catch {
    return null;
  }
}

export function getStoredRefreshToken(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN);
  } catch {
    return null;
  }
}

export function storeAuthSession(auth: AuthResponse): void {
  try {
    sessionStorage.setItem(STORAGE_KEYS.ACCESS_TOKEN, auth.access_token);
    sessionStorage.setItem(STORAGE_KEYS.REFRESH_TOKEN, auth.refresh_token);
    sessionStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(auth.user));
  } catch {
    // Ignore storage quota errors in restricted browsing contexts.
  }
  tokenListener?.(auth);
}

export function clearAuthSession(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEYS.ACCESS_TOKEN);
    sessionStorage.removeItem(STORAGE_KEYS.REFRESH_TOKEN);
    sessionStorage.removeItem(STORAGE_KEYS.USER);
  } catch {
    // Ignore storage errors.
  }
  tokenListener?.(null);
}

async function parseError(response: Response): Promise<ApiError> {
  let code = "HTTP_ERROR";
  let message = `Request failed (${response.status})`;
  let requestId: string | undefined;

  try {
    const body = (await response.json()) as ApiErrorBody;
    if (body?.error) {
      code = body.error.code || code;
      message = body.error.message || message;
      requestId = body.error.request_id;
    }
  } catch {
    // Keep fallback status message when response isn't JSON.
  }

  return new ApiError(response.status, code, message, requestId);
}

async function refreshAccessTokenSingleFlight(): Promise<string | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  const refreshToken = getStoredRefreshToken();
  if (!refreshToken) {
    clearAuthSession();
    return null;
  }

  refreshInFlight = (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
      if (!response.ok) {
        clearAuthSession();
        return null;
      }
      const data = (await response.json()) as AuthResponse;
      storeAuthSession(data);
      return data.access_token;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

const NO_REFRESH_PATHS = new Set(["/auth/login", "/auth/register", "/auth/refresh"]);

export interface RequestOptions extends Omit<RequestInit, "headers"> {
  headers?: Record<string, string>;
  skipAuth?: boolean;
  retryOn401?: boolean;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { skipAuth = false, retryOn401 = true, headers: extraHeaders = {}, ...rest } = options;
  const headers: Record<string, string> = { ...extraHeaders };

  if (rest.body && !headers["Content-Type"] && !(rest.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }

  if (!skipAuth) {
    const token = getStoredAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const url = path.startsWith("http") ? path : `${API_BASE_URL}${path}`;
  const response = await fetch(url, { ...rest, headers });

  if (response.status === 401 && !skipAuth && retryOn401 && !NO_REFRESH_PATHS.has(path)) {
    const newToken = await refreshAccessTokenSingleFlight();
    if (newToken) {
      return apiRequest<T>(path, {
        ...options,
        retryOn401: false,
        headers: { ...extraHeaders, Authorization: `Bearer ${newToken}` },
      });
    }
  }

  if (!response.ok) {
    throw await parseError(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export function resetRefreshStateForTests(): void {
  refreshInFlight = null;
}
